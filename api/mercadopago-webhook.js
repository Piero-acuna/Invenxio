// ─────────────────────────────────────────────────────────────────────────────
// api/mercadopago-webhook.js
// Función serverless de Vercel: POST /api/mercadopago-webhook
//
// ESTE es el único lugar que marca como "pagada" a una empresa que paga con
// Mercado Pago (el equivalente exacto de api/culqi-charge.js, pero para
// pagos que se confirman por webhook en vez de en la misma llamada).
//
// Mercado Pago llama a esta URL solo (nunca el navegador del usuario), pero
// AUN ASÍ no confiamos en el contenido de la notificación tal cual llega:
// cualquiera podría mandar un POST falso a esta URL fingiendo que un pago
// fue aprobado. Por eso, apenas llega la notificación, usamos el ID de pago
// que trae para volver a preguntarle a la propia API de Mercado Pago (con
// nuestra llave secreta) cuál es el estado REAL de ese pago — solo si esa
// respuesta dice "approved" se marca la empresa como pagada.
//
// NOTA DE MIGRACIÓN: igual que los otros 2 endpoints de pago, este usaba
// Firebase Admin + Firestore. Se actualizó a api/_supabaseAdmin.js — escribe
// en public.subscriptions con el cliente service_role, que bypasea RLS
// (0002_rls.sql no deja escribir esa tabla a ningún usuario normal).
//
// VARIABLES DE ENTORNO QUE NECESITA (Vercel → Settings → Environment
// Variables — nunca en un archivo del repo):
//   MP_ACCESS_TOKEN                          → mismo Access Token que mercadopago-preference.js
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY → las mismas que usa api/_supabaseAdmin.js
//
// Configuración en Mercado Pago: Tus integraciones → tu app → Webhooks →
// URL de producción → https://TU-DOMINIO.vercel.app/api/mercadopago-webhook
// → eventos "Pagos".
// ─────────────────────────────────────────────────────────────────────────────
import { createHmac } from "crypto";
import { supabaseAdmin } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { applyPayment } from "./_billing.js";
import { log, notifyCritical } from "./_log.js";

import { PLAN_DAYS } from "../src/config/pricing.js";

function verifyWebhookSignature(req) {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) return; // no secret configured, skip verification
  const xSignature = req.headers["x-signature"] || "";
  const xRequestId = req.headers["x-request-id"] || "";
  const dataId = req.query?.["data.id"] || req.body?.data?.id || "";
  const parts = Object.fromEntries(xSignature.split(",").map(p => p.split("=")));
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1) throw Object.assign(new Error("Firma inválida."), { status: 401 });
  const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
  const computed = createHmac("sha256", secret).update(manifest).digest("hex");
  if (computed !== v1) throw Object.assign(new Error("Firma inválida."), { status: 401 });
}

export default async function handler(req, res) {
  // Mercado Pago también manda pings GET al configurar el webhook —
  // respondemos 200 sin hacer nada para que la validación de la URL pase.
  if (req.method !== "POST") {
    return res.status(200).json({ ok: true });
  }

  // failOpen (por defecto): si el contador compartido falla NO se rechazan notificaciones de pago
  // legítimas — Mercado Pago reintentaría, y el apply es idempotente de todas formas.
  if (await rateLimited(req, res, { maxHits: 60, windowMs: 60_000, keyPrefix: "mp-webhook" })) return;

  try {
    verifyWebhookSignature(req);
    // Mercado Pago manda el ID del pago de varias formas según el tipo de
    // notificación (IPN clásico vs. Webhooks nuevos) — cubrimos ambas.
    const body = req.body || {};
    const query = req.query || {};
    const topic = query.topic || query.type || body.type;
    const paymentId =
      query["data.id"] ||
      body?.data?.id ||
      (topic === "payment" ? query.id : null);

    if (topic !== "payment" || !paymentId) {
      // No es una notificación de pago (puede ser de otro tipo de evento
      // que no usamos, ej. "merchant_order") — la reconocemos igual con 200
      // para que Mercado Pago no la siga reintentando, pero no hacemos nada.
      return res.status(200).json({ ok: true });
    }

    if (!process.env.MP_ACCESS_TOKEN) {
      log.error("mercadopago-webhook: MP_ACCESS_TOKEN no está configurada");
      await notifyCritical("mercadopago.misconfigured", { missing: "MP_ACCESS_TOKEN" });
      return res.status(500).json({ ok: false });
    }

    // 1. Volver a preguntarle a Mercado Pago el estado REAL de este pago
    //    (nunca confiamos en el body de la notificación).
    const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}` },
    });
    const payment = await mpRes.json();

    if (!mpRes.ok) {
      log.error("mercadopago-webhook: no se pudo leer el pago", { paymentId, payment });   // redactado: el objeto trae datos del pagador
      return res.status(200).json({ ok: false }); // 200 igual, para no generar reintentos infinitos de un pago inválido
    }

    if (payment.status !== "approved") {
      // Pago pendiente/rechazado/en revisión — no hacemos nada todavía. Si
      // luego se aprueba, Mercado Pago vuelve a notificar.
      return res.status(200).json({ ok: true });
    }

    const companyId = payment.external_reference || payment.metadata?.company_id || payment.metadata?.companyId;
    if (!companyId) {
      log.error("mercadopago-webhook: pago aprobado sin companyId en external_reference", { paymentId });
      return res.status(200).json({ ok: false });
    }

    // 2. Pago confirmado de verdad → se aplica con apply_subscription_payment()
    //    (migración 0030): IDEMPOTENTE por payment.id —Mercado Pago repite las
    //    notificaciones y un duplicado no puede extender dos veces— y SUMA los
    //    30 días al tiempo que reste en vez de reiniciar el contador.
    const admin = supabaseAdmin();
    try {
      await applyPayment(admin, {
        companyId,
        gateway: "mercadopago",
        chargeId: payment.id,
        amountCents: Number.isFinite(Number(payment.transaction_amount)) ? Math.round(Number(payment.transaction_amount) * 100) : null,
        currency: "USD",
        days: PLAN_DAYS,
      });
    } catch (applyErr) {
      log.error("mercadopago-webhook: error aplicando el pago", { paymentId, companyId, code: applyErr?.code, err: applyErr?.message });
      // Datos que nunca van a funcionar (companyId inválido / inexistente): 200 para no
      // generar reintentos infinitos. Cualquier otro fallo (base caída…): 500 para que
      // Mercado Pago REINTENTE — es seguro porque apply es idempotente.
      const permanent = ["22P02", "P0002", "22023", "42501"].includes(applyErr?.code);
      // Un pago aprobado que NO se pudo activar es un incidente: se avisa (Mercado Pago reintentará).
      if (!permanent) await notifyCritical("mercadopago.apply_failed", { paymentId, companyId, code: applyErr?.code, err: applyErr?.message });
      return res.status(permanent ? 200 : 500).json({ ok: false });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    log.error("mercadopago-webhook error:", { err });
    // 200 igual: si devolvemos error, Mercado Pago reintenta indefinidamente
    // notificaciones que probablemente van a seguir fallando por lo mismo.
    return res.status(200).json({ ok: false });
  }
}
