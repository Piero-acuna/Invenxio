import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { redact, scrubText, log, notifyCritical, __resetAlertThrottle } from "../../api/_log.js";

beforeEach(() => __resetAlertThrottle());
function capture(fn) {
  const out = { log: [], warn: [], error: [] }; const o = { log: console.log, warn: console.warn, error: console.error };
  console.log = (...a) => out.log.push(a.join(" ")); console.warn = (...a) => out.warn.push(a.join(" ")); console.error = (...a) => out.error.push(a.join(" "));
  try { fn(); } finally { Object.assign(console, o); }
  return out;
}

test("scrubText: JWT, Bearer, correos, claves de Culqi/MP y límite de longitud", () => {
  const t = scrubText("fallo de pedro@tienda.pe con Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.firma y sk_live_abcdefghijkl123 y tkn_test_1234567890ab y APP_USR-123456789012345 " + "x".repeat(900));
  assert.ok(!/pedro@|eyJhbGci|sk_live_abc|tkn_test_1234|APP_USR-1234/.test(t), t.slice(0, 160));
  assert.ok(t.includes("[email]") && t.includes("[key]")); assert.ok(t.length <= 500);
});

test("scrubText: NO destruye el chargeId (se necesita para conciliar un cobro)", () => {
  assert.equal(scrubText("cobro chr_live_abc123XYZ sin activar"), "cobro chr_live_abc123XYZ sin activar");
});

test("redact: oculta por NOMBRE de campo (token, password, email, authorization, tarjeta…) a cualquier profundidad", () => {
  const r = redact({ token: "t", password: "p", Authorization: "Bearer x", email: "a@b.pe", card: { number: "4111" }, source_id: "tkn_1", access_token: "a", refresh_token: "r", x: { nested: { apiKey: "k", ok: 1 } }, chargeId: "chr_1", n: 7, b: true });
  for (const k of ["token", "password", "Authorization", "email", "card", "source_id", "access_token", "refresh_token"]) assert.equal(r[k], "[redacted]", k);
  assert.equal(r.x.nested.apiKey, "[redacted]"); assert.equal(r.x.nested.ok, 1);
  assert.equal(r.chargeId, "chr_1"); assert.equal(r.n, 7); assert.equal(r.b, true);
});

test("redact: Error → {name,message,code} sin stack; arrays y profundidad acotados; null/undefined intactos", () => {
  const e = Object.assign(new Error("boom con a@b.pe"), { code: "X1" });
  assert.deepEqual(redact(e), { name: "Error", message: "boom con [email]", code: "X1" });
  assert.equal(redact(Array.from({ length: 100 }, (_, i) => i)).length, 20);
  const deep = { a: { b: { c: { d: { e: 1 } } } } };
  assert.equal(redact(deep).a.b.c.d, "[…]");
  assert.equal(redact(null), null); assert.equal(redact(undefined), undefined);
});

test("redact: objeto con referencia circular no lanza ni cuelga", () => {
  const a = { name: "x" }; a.self = a;
  assert.doesNotThrow(() => redact(a));
});

test("log.*: UNA línea JSON con ts, level, msg y data redactada; error→stderr, warn→warn, info→log", () => {
  const out = capture(() => { log.error("culqi: cobro no activado", { chargeId: "chr_1", authorization: "Bearer zzz" }); log.warn("aviso"); log.info("dato", 1); });
  const e = JSON.parse(out.error[0]);
  assert.equal(e.level, "error"); assert.equal(e.msg, "culqi: cobro no activado"); assert.equal(e.data[0].chargeId, "chr_1"); assert.equal(e.data[0].authorization, "[redacted]");
  assert.ok(!Number.isNaN(Date.parse(e.ts)));
  assert.equal(out.error.length, 1); assert.ok(!out.error[0].includes("\n"));
  assert.equal(JSON.parse(out.warn[0]).level, "warn"); assert.equal(JSON.parse(out.log[0]).level, "info");
});

const hook = (o = {}) => { const calls = []; return { calls, fetchFn: async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); if (o.throws) throw new Error(o.throws); return { ok: o.ok ?? true }; } }; };
const ENV = { ALERT_WEBHOOK_URL: "https://hooks.example/alert" };

test("notifyCritical: sin ALERT_WEBHOOK_URL no hace nada ni llama a la red", async () => {
  const h = hook(); assert.equal(await notifyCritical("x", { a: 1 }, { fetchFn: h.fetchFn, env: {} }), false); assert.equal(h.calls.length, 0);
});

test("notifyCritical: envía a Slack ('text') y Discord ('content'), con los datos redactados", async () => {
  const h = hook();
  const ok = await notifyCritical("culqi.refund_failed", { chargeId: "chr_1", email: "a@b.pe", token: "tkn_x" }, { fetchFn: h.fetchFn, env: ENV });
  assert.equal(ok, true); assert.equal(h.calls[0].url, ENV.ALERT_WEBHOOK_URL); assert.equal(h.calls[0].init.method, "POST");
  assert.match(h.calls[0].body.text, /culqi\.refund_failed/); assert.equal(h.calls[0].body.text, h.calls[0].body.content);
  assert.match(h.calls[0].body.text, /chr_1/); assert.ok(!/a@b\.pe|tkn_x/.test(h.calls[0].body.text));
});

test("notifyCritical: el mismo evento con los mismos datos se envía 1 vez por minuto; otro evento o datos distintos sí", async () => {
  const h = hook(); let t = 1_000_000; const d = { fetchFn: h.fetchFn, env: ENV, now: () => t };
  assert.equal(await notifyCritical("e", { id: 1 }, d), true);
  assert.equal(await notifyCritical("e", { id: 1 }, d), false, "repetido");
  assert.equal(await notifyCritical("e", { id: 2 }, d), true, "datos distintos");
  assert.equal(await notifyCritical("otro", { id: 1 }, d), true, "evento distinto");
  t += 61_000; assert.equal(await notifyCritical("e", { id: 1 }, d), true, "pasado el minuto");
  assert.equal(h.calls.length, 4);
});

test("notifyCritical NUNCA lanza: red caída, respuesta no ok, URL inválida, fetch que cuelga (timeout 3 s)", async () => {
  assert.equal(await notifyCritical("a", {}, { fetchFn: hook({ throws: "ECONNRESET" }).fetchFn, env: ENV, logger: { warn() {} } }), false);
  assert.equal(await notifyCritical("b", {}, { fetchFn: hook({ ok: false }).fetchFn, env: ENV }), false);
  const hang = (_u, init) => new Promise((_r, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))));
  const t0 = Date.now(); assert.equal(await notifyCritical("c", {}, { fetchFn: hang, env: ENV, logger: { warn() {} } }), false);
  assert.ok(Date.now() - t0 < 4500, "el timeout de 3 s corta la espera");
});

test("notifyCritical: aunque el logger también falle, no lanza", async () => {
  assert.equal(await notifyCritical("z", {}, { fetchFn: hook({ throws: "x" }).fetchFn, env: ENV, logger: { warn() { throw new Error("log roto"); } } }), false);
});
