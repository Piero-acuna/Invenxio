// Requiere: node --experimental-test-module-mocks --test tests/api/
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { CID, makeRes, makeReq } from "./helpers.mjs";

process.env.MP_ACCESS_TOKEN = "APP_USR-test";
delete process.env.MP_WEBHOOK_SECRET;

const rpcCalls = [];
let rpcBehavior = () => ({ data: { paid_until: "2030-01-31T00:00:00Z", already_applied: false } });
mock.module(new URL("../../api/_supabaseAdmin.js", import.meta.url).href, {
  namedExports: {
    supabaseAdmin: () => ({ rpc: async (name, args) => { rpcCalls.push({ name, args }); return rpcBehavior(rpcCalls.length - 1); } }),
    verifyBearerToken: async () => ({ id: CID }),
  },
});
mock.module(new URL("../../api/_rateLimit.js", import.meta.url).href, { namedExports: { rateLimited: async () => false } });
const { default: handler } = await import("../../api/mercadopago-webhook.js");

let mpPayment;
const alertPosts = []; let mpOk = true;
process.env.ALERT_WEBHOOK_URL = "https://hooks.test/alert";
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("https://hooks.test")) { alertPosts.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({}) }; }
  return { ok: mpOk, status: mpOk ? 200 : 404, json: async () => mpPayment };
};
const approved = (o = {}) => ({ id: 987654321, status: "approved", transaction_amount: 39.99, external_reference: CID, ...o });
async function notify(payment) {
  mpPayment = payment; rpcCalls.length = 0;
  const res = makeRes();
  const req = makeReq({ type: "payment", data: { id: String(payment.id) } });
  req.query = { "data.id": String(payment.id), type: "payment" };
  await handler(req, res);
  return res;
}

test("pago aprobado → apply_subscription_payment con pasarela, id del pago, USD y 30 días", async () => {
  const res = await notify(approved());
  assert.equal(res.statusCode, 200);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, "apply_subscription_payment");
  assert.deepEqual(rpcCalls[0].args, {
    p_company: CID, p_gateway: "mercadopago", p_charge_id: "987654321",
    p_amount_cents: 3999, p_currency: "USD", p_days: 30, p_payment_id: null,
  });
});

test("la MISMA notificación repetida llega 2 veces al RPC con el MISMO charge_id (la base la deduplica)", async () => {
  await notify(approved());
  const first = rpcCalls[0].args.p_charge_id;
  const res = await notify(approved());
  assert.equal(res.statusCode, 200);
  assert.equal(rpcCalls[0].args.p_charge_id, first);
});

test("fallo transitorio de la base → 500 para que Mercado Pago REINTENTE (antes devolvía 200 y perdía el pago)", async () => {
  rpcBehavior = () => ({ error: { code: "08006", message: "connection lost" } });
  const res = await notify(approved());
  assert.equal(res.statusCode, 500);
  rpcBehavior = () => ({ data: { paid_until: "x", already_applied: false } });
});

test("datos que nunca funcionarán (empresa inexistente / id inválido) → 200 sin reintentos infinitos", async () => {
  for (const code of ["P0002", "22P02"]) {
    rpcBehavior = () => ({ error: { code, message: "x" } });
    const res = await notify(approved());
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, false);
  }
  rpcBehavior = () => ({ data: { paid_until: "x", already_applied: false } });
});

test("pago NO aprobado (pending) → no activa nada", async () => {
  const res = await notify(approved({ status: "pending" }));
  assert.equal(res.statusCode, 200);
  assert.equal(rpcCalls.length, 0);
});

test("pago aprobado sin external_reference → no activa nada", async () => {
  const res = await notify(approved({ external_reference: undefined }));
  assert.equal(rpcCalls.length, 0);
  assert.equal(res.body.ok, false);
});

function captureConsole(fn) {
  const lines = []; const o = { e: console.error, w: console.warn, l: console.log };
  console.error = console.warn = console.log = (...a) => lines.push(a.join(" "));
  return Promise.resolve(fn()).then((r) => { console.error = o.e; console.warn = o.w; console.log = o.l; return { r, lines }; }, (e) => { console.error = o.e; console.warn = o.w; console.log = o.l; throw e; });
}

test("alerta: un pago aprobado que NO se pudo activar (fallo transitorio) avisa por el webhook de alertas", async () => {
  alertPosts.length = 0;
  rpcBehavior = () => ({ error: { code: "08006", message: "connection lost" } });
  const { r } = await captureConsole(() => notify(approved({ id: 111000111 })));
  assert.equal(r.statusCode, 500);
  assert.equal(alertPosts.length, 1);
  assert.match(alertPosts[0].text, /mercadopago\.apply_failed/); assert.match(alertPosts[0].text, /111000111/);
  rpcBehavior = () => ({ data: { paid_until: "x", already_applied: false } });
});

test("alerta: datos permanentes inválidos (empresa inexistente) NO alertan (no hay nada que un humano pueda reintentar)", async () => {
  alertPosts.length = 0;
  rpcBehavior = () => ({ error: { code: "P0002", message: "no existe" } });
  const { r } = await captureConsole(() => notify(approved({ id: 222000222 })));
  assert.equal(r.statusCode, 200); assert.equal(alertPosts.length, 0);
  rpcBehavior = () => ({ data: { paid_until: "x", already_applied: false } });
});

test("alerta: sin MP_ACCESS_TOKEN el webhook responde 500 y avisa (ningún pago se activaría)", async () => {
  alertPosts.length = 0; const prev = process.env.MP_ACCESS_TOKEN; delete process.env.MP_ACCESS_TOKEN;
  try {
    const { r } = await captureConsole(() => notify(approved({ id: 333000333 })));
    assert.equal(r.statusCode, 500); assert.equal(alertPosts.length, 1); assert.match(alertPosts[0].text, /mercadopago\.misconfigured/);
  } finally { process.env.MP_ACCESS_TOKEN = prev; }
});

test("logs SIN datos del pagador: si Mercado Pago no devuelve el pago, no se vuelca su correo ni su tarjeta", async () => {
  mpOk = false;
  const payer = approved({ id: 444000444, payer: { email: "comprador.secreto@gmail.com", identification: { number: "45678912" } }, card: { first_six_digits: "411111", last_four_digits: "1111" }, token: "tkn_live_supersecreto123456" });
  try {
    const { lines } = await captureConsole(() => notify(payer));
    const all = lines.join("\n");
    assert.ok(all.includes("no se pudo leer el pago"), "el fallo SÍ queda registrado");
    assert.ok(!/comprador\.secreto|45678912|411111|supersecreto/.test(all), all);
    assert.ok(all.includes("444000444"), "el id del pago sí, para poder investigar");
  } finally { mpOk = true; }
});
