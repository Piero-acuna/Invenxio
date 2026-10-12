// ─────────────────────────────────────────────────────────────────────────────
// api/_rateLimit.js
//
// Rate limiting para las funciones serverless de Vercel (auditoría, hallazgo medio).
//
// ANTES: un Map en memoria por instancia → el límite real se multiplicaba por el
// número de instancias, se reiniciaba en cada arranque en frío y las claves nunca
// se purgaban (memoria sin tope).
//
// AHORA, dos capas:
//   1. Memoria por instancia, ACOTADA (máx. 5000 claves, purga de vencidas y
//      desalojo de las más viejas): frena ráfagas sobre la misma instancia sin
//      costar una ida a la base.
//   2. Contador COMPARTIDO en Postgres (public.rate_limit_hit, migración 0031):
//      atómico, cuenta lo mismo sin importar cuántas instancias haya.
//
// Además:
//   • `identity` (p. ej. el uid del usuario ya autenticado): el límite por
//     usuario no se evade rotando de IP. Úsalo DESPUÉS de verificar el token.
//   • La clave se hashea (sha256): no se guardan IPs ni uids en claro.
//   • IP: se prefiere x-vercel-forwarded-for / x-real-ip, que pone la plataforma
//     (el cliente no puede falsificarlos en Vercel); x-forwarded-for solo como
//     último recurso. Si despliegas fuera de Vercel, revisa esto.
//   • `failOpen` (por defecto true): si el contador compartido no responde, la
//     capa de memoria sigue aplicando. Con failOpen:false (dinero, administración)
//     se responde 503 en vez de dejar pasar sin límite.
//
// IMPORTANTE: la función es ASÍNCRONA. Hay que usar `await`:
//     if (await rateLimited(req, res, { ... })) return;
// ─────────────────────────────────────────────────────────────────────────────
import { createHash } from "node:crypto";
import { supabaseAdmin } from "./_supabaseAdmin.js";
import { log as structuredLog, notifyCritical } from "./_log.js";

const MEM_MAX_KEYS = 5000;
const mem = new Map(); // key -> { start, count, windowMs }  (el orden de inserción sirve para desalojar)

/** Para pruebas. */
export function __memoryStats() {
  return { size: mem.size, max: MEM_MAX_KEYS };
}
export function __resetMemory() {
  mem.clear();
}

function evictIfNeeded(now) {
  if (mem.size <= MEM_MAX_KEYS) return;
  for (const [k, e] of mem) if (now - e.start >= e.windowMs) mem.delete(k); // vencidas
  while (mem.size > MEM_MAX_KEYS) mem.delete(mem.keys().next().value);      // las más viejas
}

function memoryHit(key, maxHits, windowMs, now) {
  let e = mem.get(key);
  if (!e || now - e.start >= windowMs) {
    mem.delete(key); // re-insertar al final del orden
    e = { start: now, count: 0, windowMs };
    mem.set(key, e);
    evictIfNeeded(now);
  }
  e.count++;
  return {
    limited: e.count > maxHits,
    remaining: Math.max(maxHits - e.count, 0),
    retryAfter: Math.max(Math.ceil((e.start + windowMs - now) / 1000), 1),
  };
}

/** IP del cliente según lo que la plataforma garantiza. */
export function clientIp(req) {
  const h = req.headers || {};
  const first = (v) => (Array.isArray(v) ? v[0] : v)?.toString().split(",")[0]?.trim();
  return first(h["x-vercel-forwarded-for"]) || first(h["x-real-ip"]) || first(h["x-forwarded-for"]) || req.socket?.remoteAddress || "unknown";
}

const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 32);

/**
 * @param {Object} req
 * @param {Object} res
 * @param {Object} opts  { maxHits, windowMs, keyPrefix, identity, failOpen }
 * @param {Object} [deps] { getAdmin, now, log }  (inyectables para pruebas)
 * @returns {Promise<boolean>} true si la petición se bloqueó (ya se respondió)
 */
export async function rateLimited(
  req,
  res,
  { maxHits = 30, windowMs = 60_000, keyPrefix = "", identity = null, failOpen = true } = {},
  deps = {}
) {
  const { getAdmin = supabaseAdmin, now = Date.now, log = structuredLog, alert = notifyCritical } = deps;
  const subject = identity ? `u:${identity}` : `ip:${clientIp(req)}`;
  const key = `${keyPrefix}:${sha(subject)}`;

  // Capa 1 · memoria de la instancia
  const m = memoryHit(key, maxHits, windowMs, now());
  let limited = m.limited;
  let remaining = m.remaining;
  let retryAfter = m.retryAfter;

  // Capa 2 · contador compartido (solo si la capa 1 no bloqueó ya)
  if (!limited) {
    try {
      const { data, error } = await getAdmin().rpc("rate_limit_hit", {
        p_key: key,
        p_max: maxHits,
        p_window_seconds: Math.max(1, Math.ceil(windowMs / 1000)),
      });
      if (error) throw error;
      limited = !!data.limited;
      remaining = Math.min(remaining, data.remaining);
      retryAfter = data.retry_after;
    } catch (err) {
      log.error("rate-limit: contador compartido no disponible:", err?.message || err);
      if (!failOpen) {
        // Endpoint de dinero/administración rechazando por falta del contador: alguien tiene que enterarse.
        await alert("ratelimit.store_unavailable", { prefix: keyPrefix, err: err?.message });
        res.setHeader("Retry-After", "5");
        res.status(503).json({ ok: false, error: "Servicio temporalmente no disponible. Intenta de nuevo en unos segundos." });
        return true;
      }
    }
  }

  res.setHeader("X-RateLimit-Remaining", String(Math.max(remaining, 0)));
  if (limited) {
    res.setHeader("Retry-After", String(retryAfter));
    res.status(429).json({ ok: false, error: "Demasiados intentos. Intenta de nuevo en un minuto." });
    return true;
  }
  return false;
}
