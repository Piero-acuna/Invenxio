import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../../api/culqi-charge.js";
import { PLAN_AMOUNT_CENTS } from "../../src/config/pricing.js";
import { CID, OTHER, makeRes, makeReq, makeDeps } from "./helpers.mjs";

process.env.CULQI_SECRET_KEY = "sk_test_unit";
const body = (extra = {}) => ({ token: "tkn_test_1", companyId: CID, ...extra });
async function run(o = {}, b = body()) {
  const ctx = makeDeps(o);
  const res = makeRes();
  await createHandler(ctx.deps)(makeReq(b), res);
  return { ...ctx, res };
}
const lastStatus = (admin) => [...admin.st.payments.values()][0]?.status;

test("camino feliz: cobra, activa por RPC idempotente y responde 200", async () => {
  const { res, admin, fetchFn } = await run();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, paidUntil: "2030-01-31T00:00:00Z" });
  assert.equal(fetchFn.calls.length, 1, "un solo cobro, sin reembolso");
  assert.equal(fetchFn.calls[0].body.amount, PLAN_AMOUNT_CENTS);
  assert.equal(fetchFn.calls[0].body.metadata.companyId, CID);
  assert.ok(fetchFn.calls[0].body.metadata.paymentId, "el pago del libro viaja en metadata para conciliar");
  assert.equal(admin.st.rpc.length, 1);
  const a = admin.st.rpc[0].args;
  assert.equal(a.p_gateway, "culqi");
  assert.equal(a.p_charge_id, "chr_test_1");
  assert.equal(a.p_days, 30);
  assert.ok(a.p_payment_id, "se aplica sobre el pago pending ya registrado");
  assert.equal(lastStatus(admin), "applied");
});

test("el pago se registra como 'pending' ANTES de llamar a Culqi", async () => {
  const order = [];
  const ctx = makeDeps();
  const origFetch = ctx.deps.fetchFn;
  ctx.deps.fetchFn = async (...a) => { order.push(`culqi:${ctx.admin.st.payments.size}`); return origFetch(...a); };
  await createHandler(ctx.deps)(makeReq(body()), makeRes());
  assert.equal(order[0], "culqi:1", "al cobrar ya existía 1 fila en el libro");
});

test("empresa ajena → 403 y no se cobra ni se registra nada", async () => {
  const { res, fetchFn, admin } = await run({}, body({ companyId: OTHER }));
  assert.equal(res.statusCode, 403);
  assert.equal(fetchFn.calls.length, 0);
  assert.equal(admin.st.payments.size, 0);
});

test("empresa que NO es de Perú → 403 y no se cobra (hallazgo: no se comprobaba el país)", async () => {
  const { res, fetchFn, admin } = await run({ adminOpts: { company: { id: CID, country: "MX" } } });
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error, /Perú/);
  assert.equal(fetchFn.calls.length, 0);
  assert.equal(admin.st.payments.size, 0);
});

test("empresa inexistente → 404 sin cobrar", async () => {
  const { res, fetchFn } = await run({ adminOpts: { company: null } });
  assert.equal(res.statusCode, 404);
  assert.equal(fetchFn.calls.length, 0);
});

test("datos inválidos (token vacío, companyId no-UUID) → 400", async () => {
  for (const b of [{ companyId: CID }, { token: "  ", companyId: CID }, { token: "t", companyId: "no-es-uuid" }, null]) {
    const { res, fetchFn } = await run({}, b);
    assert.equal(res.statusCode, 400);
    assert.equal(fetchFn.calls.length, 0);
  }
});

test("sin sesión válida → 401 con mensaje claro (antes salía 'Error interno… si tu tarjeta fue cargada')", async () => {
  const { res, fetchFn } = await run({ verify: async () => { throw Object.assign(new Error("x"), { status: 401 }); } });
  assert.equal(res.statusCode, 401);
  assert.match(res.body.error, /sesión/);
  assert.equal(fetchFn.calls.length, 0);
});

test("MISMO token otra vez (doble clic) → 409 y NO hay segundo cobro", async () => {
  const ctx = makeDeps();
  const h = createHandler(ctx.deps);
  const r1 = makeRes(); await h(makeReq(body()), r1);
  const r2 = makeRes(); await h(makeReq(body()), r2);
  assert.equal(r1.statusCode, 200);
  assert.equal(r2.statusCode, 409);
  assert.equal(ctx.fetchFn.calls.length, 1, "Culqi se llamó una sola vez");
});

test("si la base no responde ANTES de cobrar → 503 y NO se cobra", async () => {
  const { res, fetchFn } = await run({ adminOpts: { insertError: { code: "08006", message: "down" } } });
  assert.equal(res.statusCode, 503);
  assert.match(res.body.error, /ningún cobro/);
  assert.equal(fetchFn.calls.length, 0);
});

test("tarjeta rechazada → 402 con el mensaje de Culqi, pago 'failed', sin activar", async () => {
  const { res, admin } = await run({ fetchOpts: { charge: { status: 402, json: { user_message: "Tarjeta sin fondos." } } } });
  assert.equal(res.statusCode, 402);
  assert.equal(res.body.error, "Tarjeta sin fondos.");
  assert.equal(lastStatus(admin), "failed");
  assert.equal(admin.st.rpc.length, 0);
});

test("sin respuesta de Culqi (timeout/red) → 'unknown': NO activa y NO reembolsa a ciegas", async () => {
  const { res, admin, fetchFn } = await run({ fetchOpts: { charge: { throws: "aborted" } } });
  assert.equal(res.statusCode, 502);
  assert.match(res.body.error, /No vuelvas a pagar/);
  assert.match(res.body.error, new RegExp(res.body.reference));
  assert.equal(lastStatus(admin), "unknown");
  assert.equal(admin.st.rpc.length, 0);
  assert.equal(fetchFn.calls.length, 1, "ningún reembolso a ciegas");
});

test("Culqi responde 5xx → también resultado desconocido", async () => {
  const { res, admin } = await run({ fetchOpts: { charge: { status: 503, json: {} } } });
  assert.equal(res.statusCode, 502);
  assert.equal(lastStatus(admin), "unknown");
});

test("RPC falla 2 veces y a la 3ª funciona → 200 con reintentos (backoff 300/900ms)", async () => {
  const { res, admin, sleeps, fetchFn } = await run({
    adminOpts: { apply: (i) => i < 2 ? { error: { code: "08006", message: "conn" } } : { data: { paid_until: "2030-03-01T00:00:00Z" } } },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(admin.st.applyCalls, 3);
  assert.deepEqual(sleeps, [300, 900]);
  assert.equal(fetchFn.calls.length, 1, "sin reembolso");
});

test("RPC falla siempre → REEMBOLSA automáticamente y avisa con referencia (hallazgo: pagaba sin acceso)", async () => {
  const { res, admin, fetchFn } = await run({ adminOpts: { apply: () => ({ error: { code: "08006", message: "down" } }) } });
  assert.equal(admin.st.applyCalls, 3);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.refunded, true);
  assert.match(res.body.error, /reembolsamos/);
  const refund = fetchFn.calls.find((c) => c.url.endsWith("/refunds"));
  assert.deepEqual(refund.body, { amount: PLAN_AMOUNT_CENTS, charge_id: "chr_test_1", reason: "solicitud_comprador" });
  assert.equal(lastStatus(admin), "refunded");
  assert.equal([...admin.st.payments.values()][0].charge_id, "chr_test_1", "el charge_id queda en el libro");
});

test("RPC 'falla' pero en realidad se aplicó (respuesta perdida) → 200, SIN reembolsar", async () => {
  const { res, fetchFn } = await run({
    adminOpts: {
      apply: (i, args, st) => {
        Object.assign(st.payments.get(args.p_payment_id), { status: "applied", paid_until_after: "2030-04-01T00:00:00Z" });
        return { error: { code: "08006", message: "se cortó la conexión" } };
      },
    },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.paidUntil, "2030-04-01T00:00:00Z");
  assert.equal(fetchFn.calls.some((c) => c.url.endsWith("/refunds")), false);
});

test("RPC falla y el reembolso TAMBIÉN → 'refund_failed', referencia al cliente y log con charge_id", async () => {
  const { res, admin, logs } = await run({
    adminOpts: { apply: () => ({ error: { code: "08006", message: "down" } }) },
    fetchOpts: { refund: { status: 500, json: { merchant_message: "boom" } } },
  });
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.charged, true);
  assert.match(res.body.error, /no vuelvas a pagar/i);
  assert.match(res.body.error, new RegExp(res.body.reference));
  assert.equal(lastStatus(admin), "refund_failed");
  assert.ok(logs.error.some((a) => JSON.stringify(a).includes("chr_test_1")), "el charge_id queda en logs para conciliar");
});

test("el reembolso no se confirma por red (excepción) → igual 'refund_failed', nunca 'ok'", async () => {
  const ctx = makeDeps({ adminOpts: { apply: () => ({ error: { code: "08006", message: "down" } }) } });
  ctx.deps.fetchFn = async (url) => {
    if (url.endsWith("/refunds")) throw new Error("ECONNRESET");
    return { ok: true, status: 201, json: async () => ({ id: "chr_test_1", amount: 6299, currency_code: "PEN" }) };
  };
  const res = makeRes();
  await createHandler(ctx.deps)(makeReq(body()), res);
  assert.equal(res.statusCode, 500);
  assert.notEqual(res.body.ok, true);
  assert.equal(lastStatus(ctx.admin), "refund_failed");
});

test("monto distinto al plan en la respuesta de Culqi → no activa y reembolsa", async () => {
  const { res, admin, fetchFn } = await run({ fetchOpts: { charge: { status: 201, json: { id: "chr_x", amount: 100, currency_code: "PEN" } } } });
  assert.equal(res.statusCode, 500);
  assert.equal(admin.st.rpc.length, 0, "no se intentó activar");
  assert.ok(fetchFn.calls.some((c) => c.url.endsWith("/refunds")));
});

test("si Culqi no devuelve monto/moneda en la respuesta NO se asume nada (sin falsos reembolsos)", async () => {
  const { res, fetchFn } = await run({ fetchOpts: { charge: { status: 201, json: { id: "chr_ok" } } } });
  assert.equal(res.statusCode, 200);
  assert.equal(fetchFn.calls.some((c) => c.url.endsWith("/refunds")), false);
});

test("un fallo al actualizar el libro no tapa el resultado real del pago", async () => {
  const { res } = await run({ adminOpts: { updateError: { message: "x" }, apply: () => ({ error: { code: "08006", message: "down" } }) } });
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.refunded, true);
});

test("método GET → 405", async () => {
  const ctx = makeDeps(); const res = makeRes();
  await createHandler(ctx.deps)(makeReq(undefined, "GET"), res);
  assert.equal(res.statusCode, 405);
});

test("rate limit: primero por IP (suave) y luego por USUARIO (estricto), ambos failOpen:false", async () => {
  const calls = [];
  const ctx = makeDeps();
  ctx.deps.limit = async (req, res, o) => { calls.push(o); return false; };
  await createHandler(ctx.deps)(makeReq(body()), makeRes());
  assert.equal(calls.length, 2);
  assert.equal(calls[0].keyPrefix, "culqi-charge:ip");
  assert.equal(calls[1].keyPrefix, "culqi-charge:user");
  assert.equal(calls[1].identity, CID, "el límite estricto se aplica al uid verificado, no a la IP");
  assert.ok(calls[1].maxHits <= 5 && calls[0].maxHits > calls[1].maxHits);
  assert.equal(calls[0].failOpen, false); assert.equal(calls[1].failOpen, false);
});

test("rate limit: si el limiter bloquea, no se cobra ni se registra nada", async () => {
  const ctx = makeDeps();
  ctx.deps.limit = async (req, res) => { res.status(429).json({ ok: false }); return true; };
  const res = makeRes();
  await createHandler(ctx.deps)(makeReq(body()), res);
  assert.equal(res.statusCode, 429);
  assert.equal(ctx.fetchFn.calls.length, 0);
  assert.equal(ctx.admin.st.payments.size, 0);
});

// ═════════════ Hallazgo #4 · evidencia de país (arbitraje de precio) ═════════════
const srcOf = (issuer, ip) => ({ iin: { issuer: { country_code: issuer } }, client: { ip_country_code: ip } });
const chargeWith = (source) => ({ status: 201, json: { id: "chr_test_1", amount: 6299, currency_code: "PEN", ...(source === undefined ? {} : { source }) } });
const ledger = (admin) => [...admin.st.payments.values()][0];
async function withMode(mode, fn) { const prev = process.env.COUNTRY_CHECK_MODE; if (mode === undefined) delete process.env.COUNTRY_CHECK_MODE; else process.env.COUNTRY_CHECK_MODE = mode; try { return await fn(); } finally { if (prev === undefined) delete process.env.COUNTRY_CHECK_MODE; else process.env.COUNTRY_CHECK_MODE = prev; } }

test("país: tarjeta y conexión de MX → se REEMBOLSA, 403 con explicación, no se activa y queda la evidencia", async () => {
  const { res, admin, fetchFn, alerts } = await run({ fetchOpts: { charge: chargeWith(srcOf("MX", "MX")) } });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.refunded, true);
  assert.match(res.body.error, /Mercado Pago/);
  assert.ok(fetchFn.calls.some((c) => c.url.endsWith("/refunds") && c.body.charge_id === "chr_test_1"));
  assert.equal(admin.st.rpc.length, 0, "no se activó la suscripción");
  assert.equal(ledger(admin).status, "refunded");
  assert.equal(ledger(admin).country_check, "mismatch");
  assert.equal(ledger(admin).issuer_country, "MX"); assert.equal(ledger(admin).ip_country, "MX");
  assert.ok(alerts.some((a) => a.event === "culqi.country_mismatch"));
});

test("país: una sola señal de Perú basta (peruano con tarjeta extranjera, o de viaje) → activa", async () => {
  for (const [issuer, ip] of [["MX", "PE"], ["PE", "US"], ["PE", "PE"], ["PE", undefined], [undefined, "PE"]]) {
    const { res, admin, fetchFn } = await run({ fetchOpts: { charge: chargeWith(srcOf(issuer, ip)) } });
    assert.equal(res.statusCode, 200, `${issuer}/${ip}`);
    assert.equal(ledger(admin).country_check, "pass");
    assert.equal(fetchFn.calls.some((c) => c.url.endsWith("/refunds")), false);
  }
});

test("país: solo hay señal de fuera de Perú (la otra falta) → también se bloquea", async () => {
  const { res } = await run({ fetchOpts: { charge: chargeWith(srcOf("US", undefined)) } });
  assert.equal(res.statusCode, 403);
});

test("país: sin ninguna señal (token de Yape, esquema distinto) → 'unknown': se permite y queda registrado", async () => {
  for (const source of [undefined, {}, { iin: null, client: null }, { iin: { issuer: { country_code: null } } }, { iin: { issuer: { country_code: "no-es-iso" } } }]) {
    const { res, admin } = await run({ fetchOpts: { charge: chargeWith(source) } });
    assert.equal(res.statusCode, 200);
    assert.equal(ledger(admin).country_check, "unknown");
  }
});

test("país: códigos en minúscula o con espacios se normalizan", async () => {
  const { res, admin } = await run({ fetchOpts: { charge: chargeWith(srcOf(" pe ", "mx")) } });
  assert.equal(res.statusCode, 200); assert.equal(ledger(admin).issuer_country, "PE");
});

test("país: COUNTRY_CHECK_MODE=monitor registra y avisa pero NO bloquea", async () => {
  await withMode("monitor", async () => {
    const { res, admin, alerts, fetchFn } = await run({ fetchOpts: { charge: chargeWith(srcOf("MX", "MX")) } });
    assert.equal(res.statusCode, 200); assert.equal(ledger(admin).country_check, "monitor");
    assert.ok(alerts.some((a) => a.event === "culqi.country_mismatch" && a.fields.verdict === "monitor"));
    assert.equal(fetchFn.calls.some((c) => c.url.endsWith("/refunds")), false);
  });
});

test("país: COUNTRY_CHECK_MODE=off no comprueba nada", async () => {
  await withMode("off", async () => {
    const { res, admin } = await run({ fetchOpts: { charge: chargeWith(srcOf("MX", "MX")) } });
    assert.equal(res.statusCode, 200); assert.equal(ledger(admin).country_check, "skipped");
  });
});

test("país: por defecto es 'enforce' aunque la variable tenga basura", async () => {
  await withMode("loquesea", async () => {
    const { res } = await run({ fetchOpts: { charge: chargeWith(srcOf("MX", "MX")) } });
    assert.equal(res.statusCode, 403);
  });
});

test("país: bloqueo + el reembolso FALLA → 'refund_failed', referencia al cliente y alerta crítica con el motivo", async () => {
  const { res, admin, alerts } = await run({ fetchOpts: { charge: chargeWith(srcOf("MX", "MX")), refund: { status: 500, json: {} } } });
  assert.equal(res.statusCode, 500); assert.equal(res.body.charged, true);
  assert.match(res.body.error, new RegExp(res.body.reference));
  assert.equal(ledger(admin).status, "refund_failed");
  const a = alerts.find((x) => x.event === "culqi.refund_failed");
  assert.ok(a); assert.equal(a.fields.reason, "country_mismatch"); assert.equal(a.fields.chargeId, "chr_test_1");
});

test("tope: 3 intentos bloqueados en 24 h → 403 ANTES de cobrar (no se cobra ni se registra nada)", async () => {
  const ctx = makeDeps();
  for (let i = 0; i < 3; i++) ctx.admin.st.payments.set(`old${i}`, { id: `old${i}`, company_id: CID, country_check: "mismatch", created_at: new Date(Date.now() - 3600e3).toISOString() });
  const res = makeRes(); await createHandler(ctx.deps)(makeReq(body()), res);
  assert.equal(res.statusCode, 403); assert.match(res.body.error, /Mercado Pago/);
  assert.equal(ctx.fetchFn.calls.length, 0);
  assert.equal(ctx.admin.st.payments.size, 3, "no se creó un 4.º pago");
});

test("tope: con 2 intentos todavía se permite; los de hace más de 24 h no cuentan; los de otra empresa tampoco", async () => {
  const ctx = makeDeps();
  const mk = (id, company, ageH) => ctx.admin.st.payments.set(id, { id, company_id: company, country_check: "mismatch", created_at: new Date(Date.now() - ageH * 3600e3).toISOString() });
  mk("a", CID, 1); mk("b", CID, 2); mk("c", CID, 30); mk("d", CID, 48); mk("e", OTHER, 1);
  const res = makeRes(); await createHandler(ctx.deps)(makeReq(body()), res);
  assert.equal(res.statusCode, 200);
});

test("tope: si la consulta del tope falla, NO se frena el pago (se registra el aviso)", async () => {
  const { res, logs } = await run({ adminOpts: { capError: { message: "db" } } });
  assert.equal(res.statusCode, 200);
  assert.ok(logs.warn.some((a) => /tope de intentos/.test(a[0])));
});

// ═════════════ Hallazgo #5 · alertas en los fallos de pago ═════════════
test("alertas: un cobro normal NO alerta a nadie", async () => {
  const { alerts } = await run();
  assert.deepEqual(alerts, []);
});

test("alertas: resultado desconocido (timeout/red, 5xx de Culqi, cobro sin id) → 'culqi.outcome_unknown'", async () => {
  for (const fetchOpts of [{ charge: { throws: "aborted" } }, { charge: { status: 503, json: {} } }, { charge: { status: 201, json: { amount: 6299 } } }]) {
    const { alerts } = await run({ fetchOpts });
    assert.ok(alerts.some((a) => a.event === "culqi.outcome_unknown" && a.fields.companyId === CID), JSON.stringify(fetchOpts));
  }
});

test("alertas: activación fallida pero reembolsada → 'culqi.activation_failed_refunded'", async () => {
  const { alerts } = await run({ adminOpts: { apply: () => ({ error: { code: "08006", message: "down" } }) } });
  assert.ok(alerts.some((a) => a.event === "culqi.activation_failed_refunded" && a.fields.chargeId === "chr_test_1"));
});

test("alertas: activación fallida Y reembolso fallido → 'culqi.refund_failed' (lo más grave)", async () => {
  const { alerts } = await run({ adminOpts: { apply: () => ({ error: { code: "08006", message: "down" } }) }, fetchOpts: { refund: { status: 500, json: {} } } });
  const a = alerts.find((x) => x.event === "culqi.refund_failed");
  assert.ok(a); assert.equal(a.fields.reason, "activation_failed");
});

test("alertas: una alerta que LANZA no rompe la respuesta al cliente (sigue siendo la respuesta correcta)", async () => {
  for (const fetchOpts of [{ charge: { throws: "aborted" } }, { charge: chargeWith(srcOf("MX", "MX")), refund: { status: 500, json: {} } }]) {
    const ctx = makeDeps({ fetchOpts });
    ctx.deps.alert = async () => { throw new Error("webhook caído"); };
    const res = makeRes();
    await createHandler(ctx.deps)(makeReq(body()), res);                 // si la alerta propagara, esta línea lanzaría
    assert.ok([500, 502].includes(res.statusCode), `código ${res.statusCode}`);
    assert.ok(res.body.reference, "el cliente recibe su referencia aunque la alerta falle");
    assert.ok(ctx.logs.warn.some((a) => /no se pudo enviar la alerta/.test(a[0])));
  }
});
