import test from "node:test";
import assert from "node:assert/strict";
import { createHandler, chargeVerdict } from "../../api/cron-reconcile-payments.js";
import { PLAN_AMOUNT_CENTS } from "../../src/config/pricing.js";
import { makeRes, makeReq, CID } from "./helpers.mjs";

const SECRET = "s3cret";
const NOW = Date.parse("2030-01-31T12:00:00Z");
const MIN = 60_000;
const PID = "aaaaaaaa-1111-4111-8111-000000000001";
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();

const pay = (o = {}) => ({ id: PID, company_id: CID, token_id: "tkn_1", charge_id: null, amount_cents: PLAN_AMOUNT_CENTS, status: "unknown", created_at: iso(60 * MIN), ...o });
const okCharge = (o = {}) => ({
  id: "chr_1", amount: PLAN_AMOUNT_CENTS, amount_refunded: 0, currency_code: "PEN", capture: true,
  outcome: { type: "venta_exitosa" }, metadata: { companyId: CID, paymentId: PID }, source: { id: "tkn_1" }, ...o,
});

/** Libro falso: registra el filtro de la consulta y las actualizaciones. */
function fakeAdmin(rows) {
  const st = { updates: [], filters: [] };
  const q = {
    select() { return q; }, eq(k, v) { st.filters.push(["eq", k, v]); return q; },
    in(k, v) { st.filters.push(["in", k, v]); return q; }, lt(k, v) { st.filters.push(["lt", k, v]); return q; },
    gte(k, v) { st.filters.push(["gte", k, v]); return q; }, order() { return q; },
    limit(n) { st.filters.push(["limit", n]); return Promise.resolve({ data: rows, error: null }); },
  };
  return {
    st,
    from: () => ({
      select: () => q,
      update: (obj) => ({ eq: async (_k, id) => { st.updates.push({ id, ...obj }); return { error: null }; } }),
    }),
  };
}

/** Culqi falso: `routes` es una lista de [regex sobre "METHOD url", respuesta | función]. */
function fakeCulqi(routes) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const key = `${init.method || "GET"} ${url}`;
    calls.push({ key, body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.Authorization });
    for (const [re, resp] of routes) {
      if (re.test(key)) {
        const r = typeof resp === "function" ? resp(key, init) : resp;
        if (r instanceof Error) throw r;
        return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json ?? {} };
      }
    }
    return { ok: false, status: 599, json: async () => ({}) };
  };
  return { fetchFn, calls };
}

async function run({ rows = [pay()], routes = [], applyImpl, env = {}, method = "GET", auth = `Bearer ${SECRET}` } = {}) {
  const admin = fakeAdmin(rows);
  const culqi = fakeCulqi(routes);
  const alerts = [], applies = [];
  const handler = createHandler({
    getAdmin: () => admin,
    env: { CRON_SECRET: SECRET, CULQI_SECRET_KEY: "sk_test_unit", ...env },
    fetchFn: culqi.fetchFn,
    apply: async (a, args) => { applies.push(args); if (applyImpl) return applyImpl(args); return { paid_until: "2030-03-01T00:00:00Z" }; },
    alert: async (e, f) => { alerts.push({ e, f }); },
    log: { info() {}, warn() {}, error() {} },
    now: () => NOW,
  });
  const res = makeRes();
  await handler(makeReq(undefined, method, auth ? { authorization: auth } : {}), res);
  return { res, admin, culqi, alerts, applies };
}

// ── autenticación / método ───────────────────────────────────────────────────
test("rechaza sin secreto, con secreto incorrecto y métodos no permitidos", async () => {
  assert.equal((await run({ auth: "" })).res.statusCode, 401);
  assert.equal((await run({ auth: "Bearer otro" })).res.statusCode, 401);
  assert.equal((await run({ method: "PUT" })).res.statusCode, 405);
  assert.equal((await run({ env: { CRON_SECRET: "" } })).res.statusCode, 500);
  assert.equal((await run({ env: { CULQI_SECRET_KEY: "" } })).res.statusCode, 500);
});

test("la consulta solo toma pagos culqi pending/unknown/refund_failed, inactivos ≥15 min y de ≤14 días, con tope", async () => {
  const { admin } = await run({ rows: [] });
  const f = admin.st.filters;
  assert.deepEqual(f.find((x) => x[0] === "in")[2], ["pending", "unknown", "refund_failed"]);
  assert.ok(f.some((x) => x[0] === "eq" && x[1] === "gateway" && x[2] === "culqi"));
  assert.equal(f.find((x) => x[0] === "lt")[2], iso(15 * MIN));
  assert.equal(f.find((x) => x[0] === "gte")[2], iso(14 * 24 * 60 * MIN));
  assert.equal(f.find((x) => x[0] === "limit")[1], 25);
});

// ── con charge_id ────────────────────────────────────────────────────────────
test("cargo exitoso y correcto → apply_subscription_payment con el paymentId y alerta", async () => {
  const r = await run({ rows: [pay({ charge_id: "chr_1" })], routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge() }]] });
  assert.equal(r.res.body.applied, 1);
  assert.equal(r.applies.length, 1);
  assert.equal(r.applies[0].paymentId, PID);
  assert.equal(r.applies[0].chargeId, "chr_1");
  assert.equal(r.applies[0].amountCents, PLAN_AMOUNT_CENTS);
  assert.equal(r.culqi.calls[0].auth, "Bearer sk_test_unit");
  assert.ok(r.alerts.some((a) => a.e === "culqi.reconcile_applied"));
});

test("cargo rechazado en Culqi → 'failed' (no se activa)", async () => {
  const r = await run({ rows: [pay({ charge_id: "chr_1" })], routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge({ outcome: { type: "rechazada" } }) }]] });
  assert.equal(r.res.body.failed, 1);
  assert.equal(r.applies.length, 0);
  assert.equal(r.admin.st.updates[0].status, "failed");
});

test("ya reembolsado en Culqi → 'refunded' sin volver a reembolsar ni activar", async () => {
  const r = await run({ rows: [pay({ status: "refund_failed", charge_id: "chr_1" })], routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge({ amount_refunded: PLAN_AMOUNT_CENTS }) }]] });
  assert.equal(r.admin.st.updates[0].status, "refunded");
  assert.equal(r.applies.length, 0);
  assert.ok(!r.culqi.calls.some((c) => c.key.startsWith("POST")));
});

test("monto distinto → reembolsa por Culqi y marca 'refunded' (nunca activa)", async () => {
  const r = await run({
    rows: [pay({ charge_id: "chr_1" })],
    routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge({ amount: PLAN_AMOUNT_CENTS + 100 }) }], [/POST .*\/refunds/, { status: 201, json: {} }]],
  });
  assert.equal(r.applies.length, 0);
  assert.equal(r.admin.st.updates[0].status, "refunded");
  const refund = r.culqi.calls.find((c) => c.key.startsWith("POST"));
  assert.deepEqual(refund.body, { amount: PLAN_AMOUNT_CENTS + 100, charge_id: "chr_1", reason: "solicitud_comprador" });
});

test("cargo de OTRA empresa (metadata.companyId distinto) no activa: se reembolsa", async () => {
  const r = await run({
    rows: [pay({ charge_id: "chr_1" })],
    routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge({ metadata: { companyId: "otra", paymentId: PID } }) }], [/POST .*\/refunds/, { status: 201 }]],
  });
  assert.equal(r.applies.length, 0);
  assert.equal(r.admin.st.updates[0].status, "refunded");
});

test("si el reembolso por desajuste falla → 'refund_failed' + alerta", async () => {
  const r = await run({
    rows: [pay({ charge_id: "chr_1" })],
    routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge({ currency_code: "USD" }) }], [/POST .*\/refunds/, { status: 500 }]],
  });
  assert.equal(r.admin.st.updates[0].status, "refund_failed");
  assert.ok(r.alerts.some((a) => a.e === "culqi.refund_failed"));
});

test("refund_failed + cargo válido: se ACTIVA (es lo que se le prometió al cliente)", async () => {
  const r = await run({ rows: [pay({ status: "refund_failed", charge_id: "chr_1" })], routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge() }]] });
  assert.equal(r.applies.length, 1);
  assert.equal(r.res.body.applied, 1);
});

test("refund_failed + no se puede activar → reintenta el reembolso", async () => {
  const r = await run({
    rows: [pay({ status: "refund_failed", charge_id: "chr_1" })],
    routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge() }], [/POST .*\/refunds/, { status: 201 }]],
    applyImpl: () => { throw new Error("boom"); },
  });
  assert.equal(r.admin.st.updates[0].status, "refunded");
  assert.equal(r.res.body.refunded, 1);
});

test("unknown + no se puede activar → NO se reembolsa ni se marca; alerta y se reintenta mañana", async () => {
  const r = await run({
    rows: [pay({ charge_id: "chr_1" })],
    routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge() }]],
    applyImpl: () => { throw new Error("boom"); },
  });
  assert.equal(r.admin.st.updates.length, 0);
  assert.ok(!r.culqi.calls.some((c) => c.key.startsWith("POST")));
  assert.equal(r.res.body.apply_failed, 1);
  assert.ok(r.alerts.some((a) => a.e === "culqi.reconcile_apply_failed"));
});

test("resultado indeterminado (sin outcome o capture=false) → solo alerta", async () => {
  for (const json of [okCharge({ outcome: undefined }), okCharge({ capture: false })]) {
    const r = await run({ rows: [pay({ charge_id: "chr_1" })], routes: [[/GET .*\/charges\/chr_1/, { status: 200, json }]] });
    assert.equal(r.admin.st.updates.length, 0);
    assert.equal(r.applies.length, 0);
    assert.ok(r.alerts.some((a) => a.e === "culqi.reconcile_indeterminate"));
  }
});

test("charge_id inexistente en Culqi (404) → solo alerta", async () => {
  const r = await run({ rows: [pay({ charge_id: "chr_x" })], routes: [[/GET .*\/charges\/chr_x/, { status: 404 }]] });
  assert.equal(r.admin.st.updates.length, 0);
  assert.ok(r.alerts.some((a) => a.e === "culqi.reconcile_charge_missing"));
});

// ── sin charge_id: búsqueda en la lista ──────────────────────────────────────
test("sin charge_id: halla el cargo por metadata.paymentId dentro de la ventana y lo activa", async () => {
  const r = await run({ routes: [[/GET .*\/charges\?/, { status: 200, json: { data: [okCharge({ id: "chr_otro", metadata: { paymentId: "zzz" }, source: { id: "tkn_z" } }), okCharge()] } }]] });
  assert.equal(r.applies[0].chargeId, "chr_1");
  const url = new URL(r.culqi.calls[0].key.split(" ")[1]);
  const created = Math.floor((NOW - 60 * MIN) / 1000);
  assert.equal(url.searchParams.get("amount"), String(PLAN_AMOUNT_CENTS));
  assert.equal(url.searchParams.get("creation_date_from"), String(created - 120));
  assert.equal(url.searchParams.get("creation_date_to"), String(created + 600));
});

test("sin charge_id: también lo halla por source.id (token) si el metadata falta", async () => {
  const r = await run({ routes: [[/GET .*\/charges\?/, { status: 200, json: { data: [okCharge({ metadata: {} })] } }]] });
  assert.equal(r.applies.length, 1);
});

test("sin charge_id: si la ventana en segundos no da nada se prueba en milisegundos", async () => {
  const r = await run({
    routes: [[/GET .*\/charges\?/, (key) => {
      const ms = Number(new URL(key.split(" ")[1]).searchParams.get("creation_date_from")) > 1e11;
      return { status: 200, json: { data: ms ? [okCharge()] : [] } };
    }]],
  });
  assert.equal(r.applies.length, 1);
});

test("sin charge_id y no encontrado: SOLO alerta — jamás se marca 'failed' a ciegas", async () => {
  const r = await run({ rows: [pay({ created_at: iso(5 * 24 * 60 * MIN) })], routes: [[/GET .*\/charges\?/, { status: 200, json: { data: [] } }]] });
  assert.equal(r.admin.st.updates.length, 0);
  assert.equal(r.res.body.not_found, 1);
  assert.ok(r.alerts.some((a) => a.e === "culqi.reconcile_not_found"));
});

test("página de resultados saturada y sin coincidencia: alerta indicando saturación", async () => {
  const many = Array.from({ length: 100 }, (_, i) => okCharge({ id: `c${i}`, metadata: {}, source: { id: `t${i}` } }));
  const r = await run({ routes: [[/GET .*\/charges\?/, { status: 200, json: { data: many } }]] });
  assert.equal(r.admin.st.updates.length, 0);
  assert.equal(r.alerts.find((a) => a.e === "culqi.reconcile_not_found").f.saturated, true);
});

// ── robustez ─────────────────────────────────────────────────────────────────
test("un error de Culqi o de red con un pago no frena a los demás ni cambia su estado", async () => {
  const P2 = "aaaaaaaa-1111-4111-8111-000000000002";
  const r = await run({
    rows: [pay({ charge_id: "chr_bad" }), pay({ id: P2, token_id: "tkn_2", charge_id: "chr_2" })],
    routes: [
      [/GET .*\/charges\/chr_bad/, new Error("network")],
      [/GET .*\/charges\/chr_2/, { status: 200, json: okCharge({ id: "chr_2", metadata: { companyId: CID, paymentId: P2 } }) }],
    ],
  });
  assert.equal(r.res.statusCode, 200);
  assert.equal(r.res.body.errors, 1);
  assert.equal(r.res.body.applied, 1);
  assert.equal(r.applies[0].paymentId, P2);
  assert.equal(r.admin.st.updates.length, 0);
});

test("Culqi 5xx al consultar un cargo → error contabilizado, sin cambios", async () => {
  const r = await run({ rows: [pay({ charge_id: "chr_1" })], routes: [[/GET .*\/charges\/chr_1/, { status: 503 }]] });
  assert.equal(r.res.body.errors, 1);
  assert.equal(r.admin.st.updates.length, 0);
});

test("lista vacía → 200 sin llamar a Culqi", async () => {
  const r = await run({ rows: [] });
  assert.equal(r.res.statusCode, 200);
  assert.equal(r.culqi.calls.length, 0);
});

test("lote lleno (25) avisa que puede haber más pendientes", async () => {
  const rows = Array.from({ length: 25 }, (_, i) => pay({ id: `aaaaaaaa-1111-4111-8111-0000000001${String(i).padStart(2, "0")}`, token_id: `t${i}`, charge_id: `chr_${i}` }));
  const r = await run({ rows, routes: [[/GET .*\/charges\/chr_/, { status: 200, json: okCharge({ outcome: { type: "rechazada" } }) }]] });
  assert.equal(r.res.body.failed, 25);
  assert.ok(r.alerts.some((a) => a.e === "culqi.reconcile_backlog"));
});

test("chargeVerdict", () => {
  assert.equal(chargeVerdict({ outcome: { type: "venta_exitosa" } }), true);
  assert.equal(chargeVerdict({ outcome: { type: "venta_exitosa" }, capture: false }), null);
  assert.equal(chargeVerdict({ outcome: { type: "rechazada" } }), false);
  assert.equal(chargeVerdict({}), null);
  assert.equal(chargeVerdict(null), null);
});

// ── Planes Básico / Completo (0058): el monto esperado depende del plan que el cliente eligió ─────────────
test("pago del plan Básico: el cargo de S/ 62.99 es el correcto → se activa con ese plan y ese monto", async () => {
  const r = await run({ rows: [pay({ charge_id: "chr_1", tier: "basico", amount_cents: 6299 })], routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge({ amount: 6299 }) }]] });
  assert.equal(r.res.body.applied, 1);
  assert.equal(r.applies[0].amountCents, 6299);
  assert.equal(r.applies[0].tier, "basico");
});

test("pago del plan Básico cuyo cargo salió de S/ 75.99 (otro plan) → se reembolsa, nunca se activa", async () => {
  const r = await run({
    rows: [pay({ charge_id: "chr_1", tier: "basico", amount_cents: 6299 })],
    routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge({ amount: 7599 }) }], [/POST .*\/refunds/, { status: 201, json: {} }]],
  });
  assert.equal(r.applies.length, 0);
  assert.equal(r.admin.st.updates[0].status, "refunded");
});

test("pagos anteriores a los planes (sin tier) siguen conciliándose como Completo (S/ 75.99)", async () => {
  const r = await run({ rows: [pay({ charge_id: "chr_1", tier: null })], routes: [[/GET .*\/charges\/chr_1/, { status: 200, json: okCharge({ amount: 7599 }) }]] });
  assert.equal(r.res.body.applied, 1);
  assert.equal(r.applies[0].tier, null, "la base usa el plan guardado en el cobro o el de la empresa");
  assert.equal(r.applies[0].amountCents, 7599);
});

test("la búsqueda de un cargo sin id filtra por el monto del plan elegido", async () => {
  const r = await run({ rows: [pay({ tier: "basico", amount_cents: null })], routes: [[/GET .*\/charges\?/, { status: 200, json: { data: [] } }]] });
  const url = new URL(r.culqi.calls[0].key.split(" ")[1]);
  assert.equal(url.searchParams.get("amount"), "6299");
});
