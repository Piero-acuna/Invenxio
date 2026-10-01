// ─────────────────────────────────────────────────────────────────────────────
// src/config/pricing.js
//
// Fuente única de verdad para los precios del plan de suscripción de Invenxio.
// Antes, estos valores estaban hardcodeados en 3 archivos distintos
// (PaywallScreen.jsx, api/culqi-charge.js, api/mercadopago-preference.js)
// — si se cambiaba el precio había que acordarse de cambiarlo en los 3.
//
// ⚠️ IMPORTANTE: este archivo se importa tanto desde el FRONTEND (src/) como
// desde los ENDPOINTS SERVERLESS (api/). En el frontend se usa para mostrar
// el precio en la UI; en el backend se usa para cobrar la cantidad correcta.
// La fuente de verdad del cobro siempre es el backend — la UI solo muestra.
//
// Si necesitas que los precios sean configurables sin redesplegar, muévelos a
// variables de entorno (VITE_PLAN_PRICE_PEN / PLAN_PRICE_PEN para el server).
// ─────────────────────────────────────────────────────────────────────────────

/** Precio mensual en Soles (para empresas de Perú, cobradas con Culqi). */
export const PLAN_AMOUNT_SOLES = 62.99;

/** Mismo monto en céntimos — Culqi cobra en la menor unidad de la moneda. */
export const PLAN_AMOUNT_CENTS = Math.round(PLAN_AMOUNT_SOLES * 100);

/** Precio mensual en USD (para empresas fuera de Perú, cobradas con MercadoPago). */
export const PLAN_AMOUNT_USD = 39.99;

/** Duración del plan pagado, en días. */
export const PLAN_DAYS = 30;
