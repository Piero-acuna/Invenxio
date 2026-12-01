// ─────────────────────────────────────────────────────────────────────────────
// api/cron-reconcile-payments.js — conciliación de pagos Culqi (auditoría H-02)
//
// Problema que resuelve: culqi-charge.js deja pagos en 'pending' / 'unknown' /
// 'refund_failed' cuando el resultado del cobro no se pudo confirmar (timeout,
// 5xx de Culqi, función cortada por maxDuration, fallo del reembolso…). Hasta
// ahora NADIE los revisaba: el cliente pudo pagar sin activarse, o quedar
// cobrado sin reembolso, y solo se enteraba el soporte si alguien reclamaba.
//
// Qué hace (lo invoca Vercel Cron con "Authorization: Bearer <CRON_SECRET>"):
//   Toma pagos 'pending' | 'unknown' | 'refund_failed' sin movimiento hace
//   ≥ 15 min y creados en los últimos 14 días (máx. 25 por ejecución) y, por
//   cada uno, CONSULTA A CULQI (nunca asume):
//     · con charge_id → GET /v2/charges/{id}
//     · sin charge_id → busca en la lista de cargos de una ventana corta
//       alrededor de created_at, por metadata.paymentId o por source.id (= token)
//   Y decide:
//     · cobro exitoso, monto/moneda/empresa correctos → apply_subscription_payment
//       (idempotente por pago) → 'applied'
//     · ya reembolsado en Culqi → 'refunded'
//     · cobro exitoso pero NO coincide (monto/moneda/empresa) → reembolsa →
//       'refunded' (o 'refund_failed' + alerta)
//     · cobro rechazado/fallido en Culqi → 'failed'
//     · no se pudo activar → alerta y se reintenta en la próxima ejecución
//       (en 'refund_failed' se intenta reembolsar)
//     · NO encontrado en Culqi → SOLO alerta (jamás se marca 'failed' a ciegas:
//       si el cobro existiera y lo diéramos por fallido, el cliente quedaría
//       cobrado sin servicio y sin que nadie lo vea)
//
// Variables: CRON_SECRET, CULQI_SECRET_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
//            ALERT_WEBHOOK_URL (recomendado: sin él las alertas solo quedan en el log).
// ─────────────────────────────────────────────────────────────────────────────
import { timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "./_supabaseAdmin.js";
import { applyPayment } from "./_billing.js";
import { log as structuredLog, notifyCritical } from "./_log.js";
import { PLAN_DAYS } from "../src/config/pricing.js";
import { planAmountCents } from "../src/config/plans.js";

const CULQI_API = "https://api.culqi.com/v2";
const CULQI_TIMEOUT_MS = 15_000;
const MIN_IDLE_MS = 15 * 60_000;          // no tocar pagos que culqi-charge todavía puede estar procesando
const LOOKBACK_MS = 14 * 24 * 3_600_000;  // no conciliar eternamente
const MAX_PER_RUN = 25;
const LIST_LIMIT = 100;
const WINDOW_BEFORE_S = 120;
const WINDOW_AFTER_S = 600;

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** ¿Culqi confirma una venta exitosa? true | false | null (no se puede afirmar nada). */
export function chargeVerdict(charge) {
  const type = charge?.outcome?.type;
  if (typeof type !== "string") return null;
  if (type === "venta_exitosa") return charge.capture === false ? null : true;
  return false;
}

export function createHandler(overrides = {}) {
  const d = {
    getAdmin: supabaseAdmin,
    env: process.env,
    fetchFn: (...a) => fetch(...a),
    apply: applyPayment,
    alert: (e, f) => notifyCritical(e, f),
    log: structuredLog,
    now: () => Date.now(),
    ...overrides,
  };

  async function alert(event, fields) {
    try { await d.alert(event, fields); }
    catch (err) { d.log.warn("reconcile: no se pudo enviar la alerta", { event, err: err?.message || err }); }
  }

  async function culqi(method, path, { query, body } = {}) {
    const qs = query ? `?${new URLSearchParams(query)}` : "";
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CULQI_TIMEOUT_MS);
    try {
      const res = await d.fetchFn(`${CULQI_API}${path}${qs}`, {
        method,
        headers: { Authorization: `Bearer ${d.env.CULQI_SECRET_KEY}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const json = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, json };
    } finally {
      clearTimeout(timer);
    }
  }

  async function mark(admin, id, fields) {
    const { error } = await admin
      .from("subscription_payments")
      .update({ ...fields, updated_at: new Date(d.now()).toISOString() })
      .eq("id", id);
    if (error) throw new Error(`no se pudo actualizar el libro: ${error.message}`);
  }

  /**
   * Busca el cargo de un pago que no tiene charge_id.
   * @returns {{charge: object|null, saturated: boolean}}
   * @throws si Culqi no responde bien (el pago se deja como está).
   */
  async function findCharge(p) {
    const created = Math.floor(Date.parse(p.created_at) / 1000);
    const isMatch = (c) => c?.metadata?.paymentId === p.id || (p.token_id && c?.source?.id === p.token_id);
    // La documentación de Culqi no deja claro si los filtros de fecha van en segundos o ms: se prueba segundos y,
    // si no aparece, milisegundos. Cualquier otro resultado distinto de "encontrado" nunca marca el pago como fallido.
    let saturated = false;
    for (const unit of [1, 1000]) {
      const r = await culqi("GET", "/charges", {
        query: {
          amount: String(p.amount_cents ?? planAmountCents(p.tier)),
          creation_date_from: String((created - WINDOW_BEFORE_S) * unit),
          creation_date_to: String((created + WINDOW_AFTER_S) * unit),
          limit: String(LIST_LIMIT),
        },
      });
      if (!r.ok) {
        if (unit === 1) throw new Error(`Culqi respondió ${r.status} al listar cargos`);
        break;
      }
      const list = Array.isArray(r.json?.data) ? r.json.data : [];
      const hit = list.find(isMatch);
      if (hit) return { charge: hit, saturated: false };
      if (list.length >= LIST_LIMIT) saturated = true;
    }
    return { charge: null, saturated };
  }

  async function tryRefund(charge, p) {
    const already = Number(charge.amount_refunded) || 0;
    if (already >= Number(charge.amount)) return true;
    const r = await culqi("POST", "/refunds", {
      body: { amount: Number(charge.amount) - already, charge_id: charge.id, reason: "solicitud_comprador" },
    });
    if (!r.ok) d.log.error("reconcile: Culqi rechazó el reembolso", { paymentId: p.id, chargeId: charge.id, status: r.status });
    return r.ok;
  }

  /** @returns {Promise<string>} resultado para el resumen */
  async function reconcileOne(admin, p) {
    let charge = null;
    if (p.charge_id) {
      const r = await culqi("GET", `/charges/${encodeURIComponent(p.charge_id)}`);
      if (r.status === 404) {
        await alert("culqi.reconcile_charge_missing", { paymentId: p.id, chargeId: p.charge_id });
        return "alerted";
      }
      if (!r.ok) throw new Error(`Culqi respondió ${r.status} al consultar el cargo`);
      charge = r.json;
    } else {
      const found = await findCharge(p);
      if (!found.charge) {
        await alert("culqi.reconcile_not_found", {
          paymentId: p.id, companyId: p.company_id, status: p.status, createdAt: p.created_at,
          saturated: found.saturated, note: "No se halló cargo en Culqi. Verificar a mano en el panel antes de marcar como fallido.",
        });
        return "not_found";
      }
      charge = found.charge;
    }

    const chargeId = charge.id ? String(charge.id) : p.charge_id;
    const verdict = chargeVerdict(charge);

    if (verdict === null) {
      await alert("culqi.reconcile_indeterminate", { paymentId: p.id, chargeId, outcome: charge?.outcome?.type ?? null });
      return "alerted";
    }
    if (verdict === false) {
      await mark(admin, p.id, {
        status: "failed",
        ...(chargeId ? { charge_id: chargeId } : {}),
        error: `Conciliado: Culqi no cobró (${charge.outcome.type})`.slice(0, 300),
      });
      return "failed";
    }

    // Cobro exitoso en Culqi.
    const amount = Number(charge.amount);
    if (Number(charge.amount_refunded) >= amount) {
      await mark(admin, p.id, { status: "refunded", charge_id: chargeId, error: "Conciliado: Culqi ya lo había reembolsado" });
      return "refunded";
    }
    const metaCompany = charge.metadata?.companyId;
    // El monto esperado es el del plan que el cliente eligió al pagar (libro: tier; filas anteriores a los planes = Completo).
    const expectedCents = planAmountCents(p.tier);
    const mismatch = amount !== expectedCents || charge.currency_code !== "PEN" || (metaCompany && metaCompany !== p.company_id);

    if (mismatch) {
      const ok = await tryRefund(charge, p);
      if (ok) {
        await mark(admin, p.id, { status: "refunded", charge_id: chargeId, error: "Conciliado: el cobro no coincide con el plan; reembolsado" });
        await alert("culqi.reconcile_mismatch_refunded", { paymentId: p.id, chargeId, amount, currency: charge.currency_code });
        return "refunded";
      }
      await mark(admin, p.id, { status: "refund_failed", charge_id: chargeId, error: "Conciliado: el cobro no coincide con el plan y no se pudo reembolsar" });
      await alert("culqi.refund_failed", { paymentId: p.id, companyId: p.company_id, chargeId, reason: "reconcile_mismatch" });
      return "refund_failed";
    }

    try {
      await d.apply(admin, {
        companyId: p.company_id, gateway: "culqi", chargeId,
        amountCents: expectedCents, currency: "PEN", days: PLAN_DAYS, paymentId: p.id, tier: p.tier ?? null,
      });
      await alert("culqi.reconcile_applied", { paymentId: p.id, companyId: p.company_id, chargeId, previous: p.status });
      return "applied";
    } catch (err) {
      d.log.error("reconcile: no se pudo activar", { paymentId: p.id, chargeId, err: err?.message || err });
      if (p.status === "refund_failed") {
        // Ya se había intentado activar sin éxito: se intenta devolver el dinero.
        if (await tryRefund(charge, p)) {
          await mark(admin, p.id, { status: "refunded", charge_id: chargeId, error: "Conciliado: no se pudo activar; reembolsado" });
          await alert("culqi.reconcile_refunded", { paymentId: p.id, chargeId });
          return "refunded";
        }
      }
      await alert("culqi.reconcile_apply_failed", { paymentId: p.id, companyId: p.company_id, chargeId, err: err?.message });
      return "apply_failed";
    }
  }

  return async function handler(req, res) {
    if (req.method !== "GET" && req.method !== "POST") {
      res.setHeader?.("Allow", "GET, POST");
      return res.status(405).json({ ok: false, error: "Método no permitido." });
    }
    const secret = d.env.CRON_SECRET;
    if (!secret) return res.status(500).json({ ok: false, error: "CRON_SECRET no configurado." });
    if (!safeEqual(String(req.headers?.authorization || ""), `Bearer ${secret}`)) {
      return res.status(401).json({ ok: false, error: "No autorizado." });
    }
    if (!d.env.CULQI_SECRET_KEY) {
      return res.status(500).json({ ok: false, error: "CULQI_SECRET_KEY no configurado." });
    }

    const out = { ok: true, checked: 0, applied: 0, refunded: 0, failed: 0, refund_failed: 0, not_found: 0, alerted: 0, apply_failed: 0, errors: 0 };
    try {
      const admin = d.getAdmin();
      const t = d.now();
      const { data: rows, error } = await admin
        .from("subscription_payments")
        .select("id, company_id, token_id, charge_id, amount_cents, status, created_at, tier")
        .eq("gateway", "culqi")
        .in("status", ["pending", "unknown", "refund_failed"])
        .lt("updated_at", new Date(t - MIN_IDLE_MS).toISOString())
        .gte("created_at", new Date(t - LOOKBACK_MS).toISOString())
        .order("created_at", { ascending: true })
        .limit(MAX_PER_RUN);
      if (error) throw new Error(`lectura del libro: ${error.message}`);

      for (const p of rows || []) {
        out.checked++;
        try {
          const r = await reconcileOne(admin, p);
          out[r] = (out[r] || 0) + 1;
        } catch (err) {
          out.errors++;
          d.log.error("reconcile: error con un pago (se reintenta en la próxima ejecución)", { paymentId: p.id, err: err?.message || err });
          await alert("culqi.reconcile_error", { paymentId: p.id, err: err?.message });
        }
      }
      if ((rows || []).length >= MAX_PER_RUN) {
        await alert("culqi.reconcile_backlog", { processed: MAX_PER_RUN, note: "Puede haber más pagos pendientes de conciliar." });
      }
      d.log.info("reconcile: resumen", out);
      return res.status(200).json(out);
    } catch (err) {
      d.log.error("reconcile: falló la ejecución", err?.message || err);
      await alert("culqi.reconcile_run_failed", { err: err?.message });
      return res.status(500).json({ ...out, ok: false, error: "Falló la conciliación." });
    }
  };
}

export default createHandler();
