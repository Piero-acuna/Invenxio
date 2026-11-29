// ─────────────────────────────────────────────────────────────────────────────
// src/utils/logger.js
//
// HALLAZGO QUE ESTO CORRIGE: 21 llamadas sueltas a console.error/console.warn
// repartidas por todo el código del cliente (componentes, hooks, servicios
// de Supabase, utils). Problemas concretos de tenerlas sueltas así:
//  - En PRODUCCIÓN siguen imprimiéndose tal cual en la consola del navegador
//    de cualquier usuario — cualquiera que abra DevTools ve mensajes internos
//    (nombres de tabla, contexto de qué función falló, a veces el error
//    crudo de Postgres/Supabase) que no están pensados para un usuario final.
//  - Si mañana se agrega un servicio de monitoreo real (Sentry, LogRocket,
//    etc.), hay que salir a buscar y tocar 21 sitios distintos en vez de uno.
//
// Esto centraliza TODO el logging del cliente en dos funciones. En
// desarrollo (`npm run dev`) se comportan exactamente igual que antes
// (console.error/console.warn normales, con el mismo `context` + error que
// ya se pasaba) — no se pierde nada para depurar. En producción no imprimen
// nada en la consola del navegador del usuario.
//
// Para agregar un servicio de monitoreo más adelante, este es el ÚNICO lugar
// que hay que tocar (ej. agregar `Sentry.captureException(err)` dentro de
// logError, incluso en producción).
// ─────────────────────────────────────────────────────────────────────────────
import { reportClientError } from "./telemetry";

const isDev = Boolean(import.meta.env?.DEV);

/**
 * Reemplazo de console.error para errores ya atrapados (catch) que no son
 * una emergencia de "la app entera se cayó" (para eso está ErrorBoundary,
 * que a propósito sigue usando console.error directo — ver su comentario).
 * @param {string} context - de qué parte del código viene (mismo primer
 *   argumento que ya se le pasaba a console.error en cada sitio).
 * @param {unknown} [err] - el error u objeto de contexto adicional.
 */
export function logError(context, err) {
  if (isDev) console.error(context, err);
  // En producción no se imprime nada en la consola del usuario, pero SÍ se informa al servidor
  // (src/utils/telemetry.js → /api/client-error → app_errors). Los errores esperados del usuario o
  // del negocio (credenciales, P0001, permisos de cámara…) se filtran allí. Nunca lanza.
  reportClientError(err ?? context, { level: "error", context: String(context) });
}

/** Igual que logError, pero para console.warn (casos recuperables / degradación). */
export function logWarn(context, err) {
  if (isDev) console.warn(context, err);
}
