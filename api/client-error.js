// ─────────────────────────────────────────────────────────────────────────────
// api/client-error.js        →  POST /api/client-error
//
// Recibe los errores que ocurren en el NAVEGADOR de los usuarios (excepciones de
// JavaScript no atrapadas, rechazos de promesas, caídas de React y los errores ya
// atrapados que la app registra con logError) y los guarda agrupados en
// public.app_errors (migración 0032).
//
// HALLAZGO MEDIO #5 (auditoría): sin observabilidad — no había forma de enterarse de
// un fallo de RLS, de un error de pago del lado del cliente ni de una pantalla rota.
//
// ES UN ENDPOINT PÚBLICO DE ESCRITURA, así que está blindado contra abuso:
//   • límite por IP (30/min) + tope GLOBAL por hora, SEPARADO para anónimos (600) y para sesiones verificadas
//     (3 000): quien inunde con IPs rotadas sin sesión no desplaza los reportes de usuarios reales. Pasado el
//     tope se descarta en silencio;
//   • cuerpo ≤ 8 KB, campos truncados, y se SANITIZA otra vez aquí (no se confía en el cliente:
//     fuera JWT, "Bearer …", correos, claves);
//   • se agrupa por huella (mismo error = 1 fila con contador) y la base limita a 5 000 huellas;
//   • la ruta se guarda SIN query ni hash (en el hash viajan los tokens de recuperación);
//   • la identidad es OPCIONAL y solo cuenta si el token verifica: nunca se acepta un user/empresa
//     que diga el cliente;
//   • responde 204 SIEMPRE que el formato sea válido, aunque la base falle: un error de
//     telemetría jamás debe generar otro error al usuario ni revelar nada.
// ─────────────────────────────────────────────────────────────────────────────
import { createHash } from "node:crypto";
import { supabaseAdmin, verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { log as structuredLog, scrubText } from "./_log.js";

const LEVELS = new Set(["warn", "error", "fatal"]);
const MAX_BODY_CHARS = 8000;
const GLOBAL_PER_HOUR_ANON = 600;
const GLOBAL_PER_HOUR_AUTH = 3000;

/** Normaliza un mensaje para agrupar: sin ids, números ni hashes variables. */
export function normalizeForFingerprint(msg) {
  return String(msg)
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>")
    .replace(/\b[0-9a-f]{10,}\b/g, "<hex>")
    .replace(/\d+/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/** Primera línea útil del stack, sin números de línea/columna ni hashes de archivos. */
export function firstFrame(stack) {
  const line = String(stack || "").split("\n").map((l) => l.trim()).find((l) => /^at\s|@/.test(l)) || "";
  return line.replace(/\?[^\s)]*/g, "").replace(/:\d+(:\d+)?/g, "").replace(/-[A-Za-z0-9_]{6,}\.(js|mjs)/g, "-*.$1").slice(0, 160);
}

export function fingerprint({ level, message, stack }) {
  return createHash("sha256").update(`${level}|${normalizeForFingerprint(message)}|${firstFrame(stack)}`).digest("hex").slice(0, 32);
}

/** Solo la ruta, sin query ni hash. null si no parece una ruta. */
export function safePath(p) {
  if (typeof p !== "string") return null;
  const only = p.split(/[?#]/)[0];
  return /^\/(?!\/)[A-Za-z0-9._~\-/]{0,198}$/.test(only) ? only : null;   // (?!\/) descarta "//host/…" (URL relativa al protocolo)
}

export function createHandler(overrides = {}) {
  const d = { getAdmin: supabaseAdmin, verify: verifyBearerToken, limit: rateLimited, log: structuredLog, ...overrides };

  return async function handler(req, res) {
    if (req.method !== "POST") return res.status(405).json({ ok: false });
    if (await d.limit(req, res, { maxHits: 30, windowMs: 60_000, keyPrefix: "client-error:ip" })) return;

    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { return res.status(400).json({ ok: false }); } }
    if (!body || typeof body !== "object" || Array.isArray(body)) return res.status(400).json({ ok: false });
    if (JSON.stringify(body).length > MAX_BODY_CHARS) return res.status(413).json({ ok: false });

    if (typeof body.message !== "string" || !body.message.trim()) return res.status(400).json({ ok: false });
    const level = LEVELS.has(body.level) ? body.level : "error";
    const message = scrubText(body.message.slice(0, 600)).slice(0, 500);
    const stack = typeof body.stack === "string" ? scrubText(body.stack.slice(0, 6000)).slice(0, 4000) : null;
    const release = typeof body.release === "string" && /^[\w.+-]{1,64}$/.test(body.release) ? body.release : null;
    const context = {};
    if (typeof body.label === "string") context.label = scrubText(body.label).slice(0, 120);
    if (typeof body.code === "string" && /^[A-Za-z0-9_]{1,30}$/.test(body.code)) context.code = body.code;

    try {
      const admin = d.getAdmin();

      // Identidad opcional: solo si el token VERIFICA (nunca lo que diga el cliente).
      let userId = null;
      if (req.headers?.authorization) {
        try { userId = (await d.verify(req))?.id || null; } catch { /* sin sesión válida: se registra anónimo */ }
      }

      // Tope global por hora: si alguien inunda el endpoint, se descarta en silencio.
      const { data: g, error: gErr } = await admin.rpc("rate_limit_hit", {
        p_key: userId ? "client-error:global:auth" : "client-error:global:anon",
        p_max: userId ? GLOBAL_PER_HOUR_AUTH : GLOBAL_PER_HOUR_ANON,
        p_window_seconds: 3600,
      });
      if (!gErr && g?.limited) return res.status(204).end();

      const { error } = await admin.rpc("record_app_error", {
        p_fingerprint: fingerprint({ level, message, stack }),
        p_source: "client",
        p_level: level,
        p_message: message,
        p_stack: stack,
        p_path: safePath(body.path),
        p_release: release,
        p_user: userId,
        p_context: context,
      });
      if (error) throw error;
    } catch (err) {
      d.log.error("client-error: no se pudo registrar", { err: err?.message || err });
    }
    return res.status(204).end();
  };
}

export default createHandler();
