// Requiere: node --experimental-test-module-mocks --test tests/api/
import test, { mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { PLAN_AMOUNT_USD } from "../../src/config/pricing.js";
import { CID, OTHER, makeRes, makeReq } from "./helpers.mjs";

process.env.MP_ACCESS_TOKEN = "APP_USR-test";
let limiterCalls, blockWith, mpFetch, mpReply;
mock.module(new URL("../../api/_supabaseAdmin.js", import.meta.url).href, { namedExports: { supabaseAdmin: () => ({}), verifyBearerToken: async () => ({ id: CID, email: "dueno@empresa.com" }) } });
mock.module(new URL("../../api/_rateLimit.js", import.meta.url).href, {
  namedExports: { rateLimited: async (req, res, o) => { limiterCalls.push(o); if (blockWith && o.identity) { res.status(429).json({ ok: false }); return true; } return false; } },
});
const { default: handler } = await import("../../api/mercadopago-preference.js");

const call = async (body, headers = { origin: "https://app.invenxio.test" }) => { const res = makeRes(); const req = makeReq(body); req.headers = headers; await handler(req, res); return res; };
beforeEach(() => {
  limiterCalls = []; blockWith = false; mpFetch = []; mpReply = { ok: true, json: { init_point: "https://www.mercadopago.com/checkout/v1/redirect?pref_id=1" } };
  globalThis.fetch = async (url, init) => { mpFetch.push({ url, body: JSON.parse(init.body) }); return { ok: mpReply.ok, json: async () => mpReply.json }; };
});

test("rate limit: primero por IP y luego por USUARIO verificado (uid), sin tocar failOpen", async () => {
  await call({ companyId: CID, returnUrl: "https://app.invenxio.test/" });
  assert.deepEqual(limiterCalls.map((c) => c.keyPrefix), ["mp-preference:ip", "mp-preference:user"]);
  assert.equal(limiterCalls[1].identity, CID);
  assert.ok(limiterCalls[1].maxHits <= 5 && limiterCalls[0].maxHits > limiterCalls[1].maxHits);
});

test("si el limiter bloquea al usuario, NO se crea ninguna preferencia", async () => {
  blockWith = true;
  const res = await call({ companyId: CID });
  assert.equal(res.statusCode, 429); assert.equal(mpFetch.length, 0);
});

test("empresa ajena → 403 sin llamar a Mercado Pago", async () => {
  const res = await call({ companyId: OTHER });
  assert.equal(res.statusCode, 403); assert.equal(mpFetch.length, 0);
});

test("camino feliz: monto y moneda los pone el servidor; external_reference = empresa; devuelve initPoint", async () => {
  const res = await call({ companyId: CID, returnUrl: "https://app.invenxio.test/?pago=ok", unit_price: 0.01, currency_id: "ARS" });
  assert.equal(res.statusCode, 200); assert.match(res.body.initPoint, /mercadopago/);
  const sent = mpFetch[0].body;
  assert.equal(sent.items[0].unit_price, PLAN_AMOUNT_USD); assert.equal(sent.items[0].currency_id, "USD");
  assert.equal(sent.external_reference, CID);
  assert.equal(sent.back_urls.success, "https://app.invenxio.test/?pago=ok");
});

test("returnUrl con esquema peligroso (javascript:, data:, file:, ftp:) se descarta y se usa el origen", async () => {
  for (const returnUrl of ["javascript:alert(1)", "data:text/html,<script>1</script>", "file:///etc/passwd", "ftp://evil.example/x"]) {
    mpFetch.length = 0;
    await call({ companyId: CID, returnUrl });
    assert.equal(mpFetch[0].body.back_urls.success, "https://app.invenxio.test/", returnUrl);
  }
});

test("returnUrl http(s) válido se respeta; basura se descarta", async () => {
  await call({ companyId: CID, returnUrl: "http://localhost:5173/?x=1" });
  assert.equal(mpFetch[0].body.back_urls.failure, "http://localhost:5173/?x=1");
  mpFetch.length = 0; await call({ companyId: CID, returnUrl: "no es una url" });
  assert.equal(mpFetch[0].body.back_urls.success, "https://app.invenxio.test/");
});

test("Mercado Pago rechaza → 502", async () => {
  mpReply = { ok: false, json: { message: "invalid" } };
  const res = await call({ companyId: CID });
  assert.equal(res.statusCode, 502);
});
