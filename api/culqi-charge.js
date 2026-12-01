// ─────────────────────────────────────────────────────────────────────────────
// api/culqi-charge.js        →  POST /api/culqi-charge
//
// ÚNICO lugar (vía apply_subscription_payment) que puede marcar una empresa
// como "pagada". Corre en el servidor: necesita CULQI_SECRET_KEY y el cliente
// service_role de Supabase (la tabla subscriptions no es escribible por el
// cliente — ver 0002_rls.sql).
//
// FLUJO (cada paso existe por una razón; ver auditoría #6):
//   1. Identidad: el JWT prueba quién es; solo el Dueño paga SU empresa.
//   2. La empresa debe existir y estar registrada en Perú (Culqi solo afilia
//      comercios en Perú; Invenxio es solo para empresas peruanas).
//   3. Se INSERTA el pago como 'pending' en subscription_payments ANTES de
//      cobrar. Si la base no responde, no se cobra. El token de Culqi es único
//      en esa tabla: doble clic o reintento con el mismo token → 409, nunca un
//      segundo cobro.
//   4. Se cobra con Culqi (con timeout). Rechazo de tarjeta → 402. Sin
//      respuesta / 5xx → resultado DESCONOCIDO: no se activa ni se reembolsa a
//      ciegas; queda en 'unknown' con la referencia para conciliar.
//   5. Cobro confirmado → apply_subscription_payment() (atómica, idempotente,
//      suma días en vez de reiniciar). Se reintenta si falla.
//   6. Si tras reintentar no se pudo activar: se verifica que realmente no se
//      aplicó y se REEMBOLSA automáticamente. Si tampoco se pudo reembolsar,
//      queda 'refund_failed' + log con el charge_id, y el cliente recibe una
//      referencia (nunca "pagó y no pasó nada").
//
// VARIABLES DE ENTORNO: CULQI_SECRET_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// ─────────────────────────────────────────────────────────────────────────────
import { supabaseAdmin, verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { applyPayment } from "./_billing.js";
import { log as structuredLog, notifyCritical } from "./_log.js";
import { PLAN_DAYS } from "../src/config/pricing.js";
import { DEFAULT_PLAN_ID, isPlanId, planFor, planAmountCents } from "../src/config/plans.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CULQI_CHARGES_URL = "https://api.culqi.com/v2/charges";
const CULQI_REFUNDS_URL = "https://api.culqi.com/v2/refunds";
const CULQI_TIMEOUT_MS = 20_000;
const APPLY_RETRY_DELAYS_MS = [300, 900]; // 3 intentos en total

export function createHandler(overrides = {}) {
  const d = {
    getAdmin: supabaseAdmin,
    verify: verifyBearerToken,
    limit: rateLimited,
    fetchFn: (...args) => fetch(...args),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: structuredLog,       // JSON por línea y con datos sensibles redactados (api/_log.js)
    alert: notifyCritical,    // webhook opcional (ALERT_WEBHOOK_URL) para lo que exige acción humana
    ...overrides,
  };

  /** Una alerta que falla NUNCA puede romper la respuesta al cliente (notifyCritical ya no lanza; esto cubre el resto). */
  async function alert(event, fields) {
    try {
      await d.alert(event, fields);     // OJO: d.alert (la dependencia), no esta misma función
    } catch (err) {
      d.log.warn("culqi-charge: no se pudo enviar la alerta", { event, err: err?.message || err });
    }
  }

  /** Actualiza el libro sin que un fallo aquí tape el resultado real del pago. */
  async function mark(admin, paymentId, fields) {
    try {
      const { error } = await admin
        .from("subscription_payments")
        .update({ ...fields, updated_at: new Date().toISOString() })
        .eq("id", paymentId);
      if (error) throw error;
    } catch (err) {
      d.log.error("culqi-charge: no se pudo actualizar el libro de pagos", paymentId, fields.status, err?.message || err);
    }
  }

  async function culqiPost(url, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CULQI_TIMEOUT_MS);
    try {
      const response = await d.fetchFn(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.CULQI_SECRET_KEY}`,
        },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      const json = await response.json().catch(() => ({}));
      return { ok: response.ok, status: response.status, json };
    } finally {
      clearTimeout(timer);
    }
  }

  /** ¿El pago ya quedó aplicado aunque la respuesta del RPC se haya perdido? */
  async function alreadyApplied(admin, paymentId) {
    try {
      const { data, error } = await admin
        .from("subscription_payments")
        .select("status, paid_until_after")
        .eq("id", paymentId)
        .maybeSingle();
      if (error) throw error;
      return data?.status === "applied" ? data : null;
    } catch {
      return null; // si ni siquiera se puede leer, la base está caída: se reembolsa
    }
  }

  return async function handler(req, res) {
    if (req.method !== "POST") {
      return res.status(405).json({ ok: false, error: "Método no permitido" });
    }
    // Límite por IP (protege la verificación del token) y, abajo, por USUARIO (no se evade rotando IP).
    // failOpen:false — es la ruta que mueve dinero: sin contador compartido, mejor 503 que sin límite.
    if (await d.limit(req, res, { maxHits: 20, windowMs: 60_000, keyPrefix: "culqi-charge:ip", failOpen: false })) return;

    // 1. Identidad ------------------------------------------------------------
    let caller;
    let admin;
    try {
      caller = await d.verify(req);
      admin = d.getAdmin();
    } catch (err) {
      const status = err?.status === 401 ? 401 : 500;
      return res.status(status).json({
        ok: false,
        error: status === 401 ? "Tu sesión expiró. Vuelve a iniciar sesión." : "Error interno. No se realizó ningún cobro.",
      });
    }

    if (await d.limit(req, res, { maxHits: 5, windowMs: 60_000, keyPrefix: "culqi-charge:user", identity: caller.id, failOpen: false })) return;

    const { token, companyId, plan: rawPlan } = req.body || {};
    if (typeof token !== "string" || !token.trim() || token.length > 200 || typeof companyId !== "string" || !UUID_RE.test(companyId)) {
      return res.status(400).json({ ok: false, error: "Faltan datos del pago." });
    }
    // Plan elegido: el MONTO sale de aquí (servidor), nunca del cliente. Sin `plan` (clientes antiguos) = plan por defecto.
    if (rawPlan != null && !isPlanId(rawPlan)) {
      return res.status(400).json({ ok: false, error: "El plan elegido no es válido." });
    }
    const planId = rawPlan ?? DEFAULT_PLAN_ID;
    const plan = planFor(planId);
    const amountCents = planAmountCents(planId);
    // companyId == uid del Dueño fundador (create_company): solo el Dueño paga SU empresa.
    if (caller.id !== companyId) {
      return res.status(403).json({ ok: false, error: "No puedes pagar la suscripción de otra empresa." });
    }

    // 2. La empresa existe y es de Perú ----------------------------------------
    const { data: company, error: companyErr } = await admin
      .from("companies")
      .select("id, country")
      .eq("id", companyId)
      .maybeSingle();
    if (companyErr) {
      d.log.error("culqi-charge: no se pudo leer la empresa", companyErr?.message || companyErr);
      return res.status(503).json({ ok: false, error: "No pudimos iniciar el pago. No se realizó ningún cobro. Intenta de nuevo en unos minutos." });
    }
    if (!company) {
      return res.status(404).json({ ok: false, error: "No encontramos tu empresa." });
    }
    if (company.country !== "PE") {
      return res.status(403).json({
        ok: false,
        error: "Invenxio solo está disponible para empresas registradas en Perú.",
      });
    }

    // 2b. Cambio de plan: ¿la empresa cumple los límites del plan elegido? Se comprueba ANTES de cobrar (cobrar y luego
    // reembolsar es lo peor que se le puede hacer a un cliente). Si el plan elegido es el que ya tiene, no se evalúa nada.
    const { data: blockers, error: blockersErr } = await admin.rpc("plan_change_blockers", { p_company: companyId, p_tier: planId });
    if (blockersErr) {
      d.log.error("culqi-charge: no se pudo comprobar el cambio de plan", blockersErr?.message || blockersErr);
      return res.status(503).json({ ok: false, error: "No pudimos iniciar el pago. No se realizó ningún cobro. Intenta de nuevo en unos minutos." });
    }
    if (Array.isArray(blockers) && blockers.length > 0) {
      return res.status(409).json({
        ok: false,
        blockers,
        error: `Todavía no puedes cambiar al plan ${plan.name}: ${blockers.map((b) => b.message).join(" ")} No se realizó ningún cobro.`,
      });
    }

    // 3. Libro de pagos: 'pending' ANTES de cobrar -------------------------------
    const { data: pay, error: payErr } = await admin
      .from("subscription_payments")
      .insert({
        company_id: companyId,
        gateway: "culqi",
        token_id: token,
        amount_cents: amountCents,
        currency_code: "PEN",
        status: "pending",
        tier: planId,
      })
      .select("id")
      .single();
    if (payErr || !pay?.id) {
      if (payErr?.code === "23505") {
        return res.status(409).json({ ok: false, error: "Este pago ya se procesó o está en curso. Actualiza la página antes de reintentar." });
      }
      d.log.error("culqi-charge: no se pudo registrar el pago pendiente", payErr?.message || payErr);
      return res.status(503).json({ ok: false, error: "No pudimos iniciar el pago. No se realizó ningún cobro. Intenta de nuevo en unos minutos." });
    }
    const paymentId = pay.id;
    const reference = String(paymentId).slice(0, 8);

    // 4. Cobro -----------------------------------------------------------------
    let culqi;
    try {
      culqi = await culqiPost(CULQI_CHARGES_URL, {
        amount: amountCents,
        currency_code: "PEN",
        email: caller.email || "sin-email@invenxio.app",
        source_id: token,
        description: `Suscripción mensual Invenxio — plan ${plan.name}`,
        metadata: { companyId, paymentId, plan: planId },
      });
    } catch (err) {
      // Timeout / red: Culqi pudo haber cobrado. No se activa ni se reembolsa a ciegas.
      d.log.error("culqi-charge: sin respuesta de Culqi (resultado desconocido)", paymentId, err?.message || err);
      await mark(admin, paymentId, { status: "unknown", error: `Sin respuesta de Culqi: ${err?.message || err}` });
      await alert("culqi.outcome_unknown", { paymentId, companyId, reason: "sin respuesta (timeout/red)" });
      return res.status(502).json({
        ok: false,
        reference,
        error: `No pudimos confirmar el resultado del cobro con Culqi. No vuelvas a pagar todavía: revisa tu estado de cuenta o contáctanos (ref. ${reference}).`,
      });
    }

    if (!culqi.ok) {
      if (culqi.status >= 500) {
        d.log.error("culqi-charge: error 5xx de Culqi (resultado desconocido)", paymentId, culqi.status);
        await mark(admin, paymentId, { status: "unknown", error: `Culqi respondió ${culqi.status}` });
        await alert("culqi.outcome_unknown", { paymentId, companyId, reason: `Culqi respondió ${culqi.status}` });
        return res.status(502).json({
          ok: false,
          reference,
          error: `Culqi no respondió correctamente. No vuelvas a pagar todavía: revisa tu estado de cuenta o contáctanos (ref. ${reference}).`,
        });
      }
      // Rechazo de la tarjeta (user_message viene en español, seguro de mostrar).
      await mark(admin, paymentId, {
        status: "failed",
        error: String(culqi.json?.merchant_message || culqi.json?.user_message || `HTTP ${culqi.status}`).slice(0, 300),
      });
      return res.status(402).json({ ok: false, error: culqi.json?.user_message || culqi.json?.merchant_message || "El cobro fue rechazado." });
    }

    const charge = culqi.json || {};
    const chargeId = charge.id ? String(charge.id) : null;
    // Se compara monto/moneda solo si Culqi los devuelve (no se asume el esquema).
    const amountMismatch = charge.amount !== undefined && Number(charge.amount) !== amountCents;
    const currencyMismatch = charge.currency_code !== undefined && charge.currency_code !== "PEN";

    // 5. Activar (con reintentos; apply es idempotente) --------------------------
    let applied = null;
    let applyErr = null;
    if (!chargeId) {
      applyErr = new Error("Culqi confirmó el cobro sin devolver un id.");
    } else if (amountMismatch || currencyMismatch) {
      applyErr = new Error(`El cobro no coincide con el plan (amount=${charge.amount}, currency=${charge.currency_code}).`);
    } else {
      for (let attempt = 0; attempt <= APPLY_RETRY_DELAYS_MS.length; attempt++) {
        try {
          applied = await applyPayment(admin, {
            companyId,
            gateway: "culqi",
            chargeId,
            amountCents,
            currency: "PEN",
            days: PLAN_DAYS,
            paymentId,
            tier: planId,
          });
          break;
        } catch (err) {
          applyErr = err;
          if (attempt < APPLY_RETRY_DELAYS_MS.length) await d.sleep(APPLY_RETRY_DELAYS_MS[attempt]);
        }
      }
    }
    if (applied) {
      return res.status(200).json({ ok: true, paidUntil: applied.paid_until });
    }

    // 6. No se pudo activar: compensar -------------------------------------------
    d.log.error("culqi-charge: cobro confirmado pero NO activado", { paymentId, chargeId, err: applyErr?.message || applyErr });

    const done = chargeId ? await alreadyApplied(admin, paymentId) : null;
    if (done) {
      // El RPC sí se aplicó y solo se perdió la respuesta: éxito, nada que reembolsar.
      return res.status(200).json({ ok: true, paidUntil: done.paid_until_after });
    }

    if (!chargeId) {
      await mark(admin, paymentId, { status: "unknown", error: "Culqi confirmó sin id de cargo" });
      await alert("culqi.outcome_unknown", { paymentId, companyId, reason: "Culqi confirmó el cobro sin id" });
      return res.status(502).json({
        ok: false,
        reference,
        error: `No pudimos confirmar tu cobro. No vuelvas a pagar todavía y contáctanos (ref. ${reference}).`,
      });
    }

    let refunded = false;
    try {
      const refund = await culqiPost(CULQI_REFUNDS_URL, {
        amount: amountCents,
        charge_id: chargeId,
        reason: "solicitud_comprador",
      });
      refunded = refund.ok;
      if (!refund.ok) d.log.error("culqi-charge: Culqi rechazó el reembolso", { chargeId, status: refund.status, body: refund.json });
    } catch (err) {
      d.log.error("culqi-charge: falló el reembolso automático", { chargeId, err: err?.message || err });
    }

    if (refunded) {
      await mark(admin, paymentId, {
        status: "refunded",
        charge_id: chargeId,
        error: `No se pudo activar (${applyErr?.message || "error"}); reembolsado automáticamente`.slice(0, 300),
      });
      await alert("culqi.activation_failed_refunded", { paymentId, companyId, chargeId, err: applyErr?.message });
      return res.status(500).json({
        ok: false,
        refunded: true,
        reference,
        error: `No pudimos activar tu suscripción, así que reembolsamos el cobro automáticamente (ref. ${reference}). Puede tardar unos días en reflejarse en tu tarjeta. Intenta de nuevo en unos minutos.`,
      });
    }

    await mark(admin, paymentId, {
      status: "refund_failed",
      charge_id: chargeId,
      error: `No se pudo activar (${applyErr?.message || "error"}) ni reembolsar`.slice(0, 300),
    });
    await alert("culqi.refund_failed", { paymentId, companyId, chargeId, reason: "activation_failed", err: applyErr?.message });
    return res.status(500).json({
      ok: false,
      charged: true,
      reference,
      error: `Recibimos tu pago pero no pudimos activar tu suscripción. Ya quedó registrado (ref. ${reference}): no vuelvas a pagar. Contáctanos y la activamos de inmediato.`,
    });
  };
}

export default createHandler();
