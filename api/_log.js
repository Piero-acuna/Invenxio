// ─────────────────────────────────────────────────────────────────────────────
// api/_log.js — logging estructurado + alertas para las funciones serverless.
//
// HALLAZGO MEDIO #5 (auditoría): sin observabilidad. Los fallos de pago, de RLS o
// del contador de límites pasaban inadvertidos, y los logs eran texto suelto
// (`console.error("culqi-charge: …", a, b)`) imposible de filtrar en Vercel.
//
//   • log.info / log.warn / log.error(msg, ...datos) → UNA línea JSON por evento
//     {ts, level, msg, data}, con los datos sensibles REDACTADOS (tokens, contraseñas,
//     correos, cabeceras de autorización, tarjetas…). Vercel indexa JSON, así que se
//     puede filtrar por level/msg.
//   • notifyCritical(evento, datos) → POST opcional a ALERT_WEBHOOK_URL (compatible con
//     Slack y Discord) para lo que requiere acción humana inmediata: un cobro que no se
//     pudo activar NI reembolsar, un resultado de pago desconocido, un pago desde fuera
//     de Perú, el contador de límites caído… Sin esa variable de entorno no hace nada.
//     Nunca lanza ni bloquea la petición (timeout 3 s) y no repite el mismo evento más
//     de una vez por minuto por instancia.
// ─────────────────────────────────────────────────────────────────────────────
import { createHash } from "node:crypto";

const SENSITIVE_KEY = /(authorization|token|secret|password|passwd|apikey|api_key|cookie|e-?mail|card|cvv|source_id|access_token|refresh_token|signature)/i;
const MAX_STR = 500;
const MAX_ARRAY = 20;
const MAX_DEPTH = 4;

/** Quita de un texto libre lo que parece JWT, "Bearer …", correo o clave larga. */
export function scrubText(s) {
  return String(s)
    .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, "[jwt]")
    .replace(/Bearer\s+[\w.~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|pk|tkn|chr|APP_USR)[_-](?:live|test)?[_-]?[A-Za-z0-9-]{10,}/g, (m) => (/^chr_/i.test(m) ? m : "[key]"))
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .slice(0, MAX_STR);
}

export function redact(value, depth = 0) {
  if (value == null) return value;
  if (typeof value === "string") return scrubText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) return { name: value.name, message: scrubText(value.message), code: value.code };
  if (depth >= MAX_DEPTH) return "[…]";
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY).map((v) => redact(v, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 40)) out[k] = SENSITIVE_KEY.test(k) ? "[redacted]" : redact(v, depth + 1);
    return out;
  }
  return String(value);
}

function emit(level, msg, args) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg: scrubText(msg), data: args.length ? redact(args) : undefined });
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}
export const log = {
  info: (msg, ...args) => emit("info", msg, args),
  warn: (msg, ...args) => emit("warn", msg, args),
  error: (msg, ...args) => emit("error", msg, args),
};

const lastSent = new Map(); // evento+huella -> ms
export function __resetAlertThrottle() { lastSent.clear(); }

/**
 * @returns {Promise<boolean>} true si se envió. Nunca lanza.
 */
export async function notifyCritical(event, fields = {}, deps = {}) {
  const { fetchFn = (...a) => fetch(...a), env = process.env, now = Date.now, logger = log } = deps;
  try {
    const url = env.ALERT_WEBHOOK_URL;
    if (!url) return false;
    const safe = redact(fields);
    const key = `${event}:${createHash("sha256").update(JSON.stringify(safe)).digest("hex").slice(0, 12)}`;
    const t = now();
    if (t - (lastSent.get(key) || 0) < 60_000) return false;       // mismo evento, mismos datos: 1 por minuto
    lastSent.set(key, t);
    if (lastSent.size > 500) for (const [k, v] of lastSent) if (t - v > 60_000) lastSent.delete(k);

    const text = `🚨 Invenxio · ${event}\n${JSON.stringify(safe, null, 2).slice(0, 1500)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const res = await fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, content: text }),            // Slack lee `text`; Discord lee `content`
        signal: ctrl.signal,
      });
      return !!res?.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    try { logger.warn("notifyCritical falló", { event, err: err?.message }); } catch { /* nada */ }
    return false;
  }
}
