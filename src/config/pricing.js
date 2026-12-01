// ─────────────────────────────────────────────────────────────────────────────
// src/config/pricing.js
//
// Fuente única de verdad para los precios del plan de suscripción de Invenxio.
// Antes, estos valores estaban hardcodeados en 3 archivos distintos
// (PaywallScreen.jsx, api/culqi-charge.js, TermsPage)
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

import { PLANS, DEFAULT_PLAN_ID, planAmountCents } from "./plans.js";

// Desde que hay dos planes (Básico y Completo) los precios viven en plans.js. Estas dos constantes se conservan por
// compatibilidad y valen lo del plan por defecto (Completo): lo que cobraba el plan único anterior.
/** Precio mensual en Soles del plan por defecto (Culqi solo afilia comercios en Perú). */
export const PLAN_AMOUNT_SOLES = PLANS[DEFAULT_PLAN_ID].amountSoles;

/** Mismo monto en céntimos — Culqi cobra en la menor unidad de la moneda. */
export const PLAN_AMOUNT_CENTS = planAmountCents(DEFAULT_PLAN_ID);

/** Duración del plan pagado, en días. */
export const PLAN_DAYS = 30;
