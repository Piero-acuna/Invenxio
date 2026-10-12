// ─────────────────────────────────────────────────────────────────────────────
// api/mercadopago-preference.js
// Función serverless de Vercel: POST /api/mercadopago-preference
//
// Crea una "preferencia" de pago de Mercado Pago Checkout Pro y devuelve la
// URL (`init_point`) a la que el navegador debe redirigir al Dueño para que
// pague. Se usa para las empresas registradas fuera de Perú (ver
// src/config/countryConfig.js) — el equivalente de api/culqi-charge.js pero
// para Mercado Pago.
//
// IMPORTANTE: este endpoint NO marca ninguna empresa como pagada. Solo abre
// el checkout. La confirmación real del pago (y la única escritura a
// public.subscriptions) ocurre en api/mercadopago-webhook.js, cuando
// Mercado Pago avisa que el pago fue aprobado — nunca antes, y nunca
// confiando en lo que vuelva del navegador del usuario.
//
// NOTA DE MIGRACIÓN: igual que culqi-charge.js, este endpoint usaba Firebase
// Admin (firebase-admin, que no está instalado en package.json) solo para
// verificar el token de sesión. Se actualizó a api/_supabaseAdmin.js, que
// verifica el JWT de Supabase Auth del usuario.
//
// VARIABLES DE ENTORNO QUE NECESITA (Vercel → Settings → Environment
// Variables — nunca en un archivo del repo):
//   MP_ACCESS_TOKEN                          → Access Token de producción de tu cuenta
//                                               Mercado Pago (Tus integraciones → Credenciales)
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY → las mismas que usa api/_supabaseAdmin.js,
//                                               solo para verificar el token de sesión del
//                                               usuario (no se escribe nada en la base acá).
// ─────────────────────────────────────────────────────────────────────────────
import { verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { log } from "./_log.js";

import { PLAN_AMOUNT_USD } from "../src/config/pricing.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Método no permitido" });
  }

  if (await rateLimited(req, res, { maxHits: 20, windowMs: 60_000, keyPrefix: "mp-preference:ip" })) return;

  try {
    // 1. Verificar identidad, igual que en culqi-charge.js: nunca confiamos
    //    en companyId solo porque vino en el body.
    const caller = await verifyBearerToken(req);
    if (await rateLimited(req, res, { maxHits: 5, windowMs: 60_000, keyPrefix: "mp-preference:user", identity: caller.id })) return;
    const { companyId, returnUrl } = req.body || {};

    if (!companyId) {
      return res.status(400).json({ ok: false, error: "Falta companyId." });
    }
    if (caller.id !== companyId) {
      return res.status(403).json({ ok: false, error: "No puedes pagar la suscripción de otra empresa." });
    }
    if (!process.env.MP_ACCESS_TOKEN) {
      return res.status(500).json({ ok: false, error: "MP_ACCESS_TOKEN no está configurada en el servidor." });
    }

    // La URL de vuelta la manda el navegador (la propia pantalla de pago);
    // solo la usamos si es una URL http(s) válida, para no reenviar a nada
    // raro si llegara algo mal formado.
    let backUrl;
    try {
      const parsed = new URL(returnUrl);
      // Solo http(s): `new URL()` también acepta javascript:, data:, file:… (el comentario ya lo decía; el código no).
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("esquema no permitido");
      backUrl = parsed.toString();
    } catch {
      backUrl = `${req.headers.origin || ""}/`;
    }

    // 2. Crear la preferencia con la llave SECRETA (server-side). El monto
    //    y la moneda los define el servidor, nunca el cliente.
    const mpRes = await fetch("https://api.mercadopago.com/checkout/preferences", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({
        items: [{
          title: "Suscripción mensual Invenxio",
          quantity: 1,
          currency_id: "USD",
          unit_price: PLAN_AMOUNT_USD,
        }],
        payer: { email: caller.email || undefined },
        external_reference: companyId,
        back_urls: {
          success: backUrl,
          failure: backUrl,
          pending: backUrl,
        },
        auto_return: "approved",
        notification_url: `${process.env.APP_URL || req.headers.origin || ""}/api/mercadopago-webhook`,
        metadata: { companyId },
      }),
    });
    const preference = await mpRes.json();

    if (!mpRes.ok) {
      return res.status(502).json({ ok: false, error: preference.message || "No se pudo crear la preferencia de pago." });
    }

    return res.status(200).json({ ok: true, initPoint: preference.init_point });
  } catch (err) {
    const status = err.status || 500;
    log.error("mercadopago-preference error", { err });
    return res.status(status).json({ ok: false, error: "Error interno al iniciar el pago." });
  }
}
