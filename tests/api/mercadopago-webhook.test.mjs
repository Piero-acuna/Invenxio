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
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => mpPayment });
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
