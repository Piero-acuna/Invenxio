// api/_rateLimit.js
// Simple in-memory rate limiter for Vercel serverless functions.
// Each function instance has its own memory, so this protects
// against burst attacks hitting the same instance.
const store = new Map();

/**
 * @param {string} key       Unique key (typically IP or IP+endpoint)
 * @param {number} maxHits   Maximum requests allowed in the window
 * @param {number} windowMs  Window duration in milliseconds
 * @returns {{ limited: boolean, remaining: number }}
 */
export function rateLimit(key, maxHits = 30, windowMs = 60_000) {
  const now = Date.now();
  const entry = store.get(key);
  if (!entry || now - entry.start > windowMs) {
    store.set(key, { start: now, count: 1 });
    return { limited: false, remaining: maxHits - 1 };
  }
  entry.count++;
  if (entry.count > maxHits) return { limited: true, remaining: 0 };
  return { limited: false, remaining: maxHits - entry.count };
}

/**
 * Express/Vercel-style middleware that returns 429 if rate is exceeded.
 * @param {Object} req   Vercel request
 * @param {Object} res   Vercel response
 * @param {Object} opts  { maxHits, windowMs, keyPrefix }
 * @returns {boolean}     true if the request was rate-limited (already responded)
 */
export function checkRateLimit(req, res, { maxHits = 30, windowMs = 60_000, keyPrefix = "" } = {}) {
  const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket?.remoteAddress || "unknown";
  const key = `${keyPrefix}:${ip}`;
  const { limited, remaining } = rateLimit(key, maxHits, windowMs);
  res.setHeader("X-RateLimit-Remaining", remaining);
  if (limited) {
    res.status(429).json({ ok: false, error: "Demasiados intentos. Intenta de nuevo en un minuto." });
    return true;
  }
  return false;
}
