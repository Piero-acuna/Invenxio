// ─────────────────────────────────────────────────────────────────────────────
// src/utils/telemetry.js — informe de errores del navegador al servidor propio.
//
// HALLAZGO MEDIO #5 (auditoría): sin observabilidad. logError() no hacía nada en
// producción, no había Sentry y nadie se enteraba de un fallo de RLS, de pago o de
// una pantalla rota. Esto envía los errores a /api/client-error (→ tabla app_errors,
// agrupados por huella con contador), sin servicios de terceros ni dependencias.
// Si más adelante se quiere Sentry, este es el único sitio que habría que tocar.
//
// QUÉ SE ENVÍA: mensaje y stack (ya sanitizados), nivel, la RUTA sin query ni hash, la
// versión del despliegue y un identificador del contexto. NUNCA: correos, tokens/JWT,
// contraseñas, el hash de la URL (ahí viajan los tokens de recuperación) ni el cuerpo de
// ninguna petición. El servidor vuelve a sanitizar: esta es la primera barrera, no la única.
//
// QUÉ NO SE ENVÍA (errores ESPERADOS, para no inundar de ruido):
//   • fallos de autenticación del usuario (contraseña incorrecta…), permisos de cámara
//     denegados, cancelaciones;
//   • reglas de negocio de la base (P0001 "stock insuficiente", duplicados 23505, etc.);
//   • ruido conocido del navegador (ResizeObserver, "Script error.", extensiones).
// SÍ se envían: errores de JavaScript, fallos de red/servidor, y 42501 (RLS/permisos), que
// indican un bug o un intento de manipulación.
//
// LÍMITES: dedupe 60 s, máx. 30 envíos por sesión de navegador; fire-and-forget (jamás lanza,
// jamás bloquea la UI); solo en producción.
// ─────────────────────────────────────────────────────────────────────────────

const ENDPOINT = "/api/client-error";
const IS_PROD = Boolean(import.meta.env?.PROD);
const RELEASE = String(import.meta.env?.VITE_APP_RELEASE || "").replace(/[^\w.+-]/g, "").slice(0, 64);
const SESSION_CAP = 30;
const DEDUPE_MS = 60_000;

const IGNORED_MESSAGES = [
  /^(?:\w*Error: )?Script error\.?$/i,                  // describe() antepone "Error: " al mensaje de un error de otro origen
  /ResizeObserver loop/i,
  /Non-Error promise rejection/i,
  /Failed to fetch dynamically imported module/i,   // pestaña vieja tras un despliegue: se arregla recargando
  /Importing a module script failed/i,
];
const EXPECTED_NAMES = new Set(["NotAllowedError", "NotFoundError", "NotReadableError", "OverconstrainedError", "AbortError"]);
const EXPECTED_DB_CODES = new Set(["P0001", "23505", "23503", "23514", "22023"]);   // reglas de negocio / validación
const EXPECTED_CONTEXTS = [/Error al leer el Excel/i];

/** Quita de un texto lo que parece JWT, "Bearer …", correo o clave larga. */
export function sanitize(text, max = 500) {
  return String(text ?? "")
    .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, "[jwt]")
    .replace(/Bearer\s+[\w.~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|pk|tkn|APP_USR)[_-](?:live|test)?[_-]?[A-Za-z0-9-]{10,}/g, "[key]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/([?&#](?:access_token|refresh_token|token|code)=)[^&\s]+/gi, "$1[redacted]")
    .slice(0, max);
}

/** ¿Es un error esperado del usuario/negocio (no un fallo de la aplicación)? */
export function isExpected(err, context = "") {
  if (EXPECTED_CONTEXTS.some((re) => re.test(String(context)))) return true;
  if (!err || typeof err !== "object") return false;
  if (/^Auth/.test(err.name || "") && Number(err.status) < 500) return true;      // AuthApiError 4xx: credenciales, correo sin confirmar…
  if (EXPECTED_NAMES.has(err.name)) return true;
  if (EXPECTED_DB_CODES.has(err.code)) return true;
  return false;
}

function describe(err) {
  if (err instanceof Error) return { message: `${err.name}: ${err.message}`, stack: err.stack, code: err.code };
  if (typeof err === "string") return { message: err };
  if (err && typeof err === "object") {
    const message = err.message || err.error_description || err.error || "";
    return { message: message ? String(message) : safeJson(err), stack: err.stack, code: err.code };
  }
  return { message: String(err ?? "") };
}
const safeJson = (o) => { try { return JSON.stringify(o).slice(0, 300); } catch { return "[objeto no serializable]"; } };

const seen = new Map();
let sent = 0;
let currentToken = null;
export function setTelemetryToken(token) { currentToken = token || null; }
export function __resetTelemetry() { seen.clear(); sent = 0; currentToken = null; }

/**
 * @param {unknown} err
 * @param {{ level?: 'warn'|'error'|'fatal', context?: string, stackExtra?: string }} [opts]
 * @param {Object} [deps] inyectables para pruebas: { enabled, fetchFn, now, win }
 * @returns {boolean} true si se envió
 */
export function reportClientError(err, { level = "error", context = "", stackExtra = "" } = {}, deps = {}) {
  const { enabled = IS_PROD, fetchFn = (...a) => fetch(...a), now = Date.now, win = typeof window !== "undefined" ? window : null } = deps;
  try {
    if (!enabled) return false;
    if (isExpected(err, context)) return false;
    const d = describe(err);
    const message = sanitize(d.message || context, 500);
    if (!message || IGNORED_MESSAGES.some((re) => re.test(message))) return false;
    const stack = d.stack || stackExtra ? sanitize(`${d.stack || ""}${stackExtra ? `\n${stackExtra}` : ""}`, 4000) : undefined;

    const key = `${level}|${message}|${(stack || "").split("\n")[1] || ""}`;
    const t = now();
    if (t - (seen.get(key) || 0) < DEDUPE_MS || sent >= SESSION_CAP) return false;
    seen.set(key, t);
    if (seen.size > 200) for (const [k, v] of seen) if (t - v > DEDUPE_MS) seen.delete(k);
    sent++;

    const headers = { "Content-Type": "application/json" };
    if (currentToken) headers.Authorization = `Bearer ${currentToken}`;
    const payload = {
      message, stack, level,
      path: win?.location?.pathname,                       // SOLO la ruta: sin query ni hash
      release: RELEASE || undefined,
      label: context ? sanitize(context, 120) : undefined,
      code: typeof d.code === "string" ? d.code : undefined,
    };
    Promise.resolve(fetchFn(ENDPOINT, { method: "POST", headers, body: JSON.stringify(payload), keepalive: true })).catch(() => {});
    return true;
  } catch {
    return false;                                           // la telemetría jamás debe romper la app
  }
}

/** Errores no atrapados: excepciones de script y promesas rechazadas sin catch. */
export function installGlobalErrorHandlers(win = typeof window !== "undefined" ? window : null, deps = {}) {
  if (!win?.addEventListener) return () => {};
  const onError = (e) => reportClientError(e.error || new Error(e.message || "Error de script"), { level: "error", context: "window.onerror" }, deps);
  const onRejection = (e) => reportClientError(e.reason ?? "Promesa rechazada sin motivo", { level: "error", context: "unhandledrejection" }, deps);
  win.addEventListener("error", onError);
  win.addEventListener("unhandledrejection", onRejection);
  return () => { win.removeEventListener("error", onError); win.removeEventListener("unhandledrejection", onRejection); };
}
