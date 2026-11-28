import test from "node:test";
import assert from "node:assert/strict";
import { createHandler, fingerprint, normalizeForFingerprint, firstFrame, safePath } from "../../api/client-error.js";
import { makeRes, makeReq, CID } from "./helpers.mjs";

function setup(o = {}) {
  const calls = []; const logs = { error: [] };
  const admin = { rpc: async (name, args) => { calls.push({ name, args }); if (name === "rate_limit_hit") return o.global ?? { data: { limited: false }, error: null }; return o.record ?? { data: null, error: null }; } };
  const limiterCalls = [];
  const deps = {
    getAdmin: () => admin, verify: o.verify ?? (async () => { throw Object.assign(new Error("x"), { status: 401 }); }),
    limit: async (req, res, opts) => { limiterCalls.push(opts); if (o.block) { res.status(429).json({ ok: false }); return true; } return false; },
    log: { error: (...a) => logs.error.push(a) },
  };
  return { calls, logs, limiterCalls, handler: createHandler(deps), rec: () => calls.find((c) => c.name === "record_app_error")?.args };
}
const post = async (s, body, headers = {}) => { const res = makeRes(); const req = makeReq(body); req.headers = headers; await s.handler(req, res); return res; };
const ok = { message: "TypeError: x is undefined", stack: "TypeError: x\n    at f (https://app/assets/index-AbC123xy.js:10:20)", level: "error", path: "/inventario", release: "abc123def456", label: "Error al ajustar stock", code: "42501" };

test("camino feliz: 204 y se registra con origen 'client' y los campos validados", async () => {
  const s = setup(); const res = await post(s, ok);
  assert.equal(res.statusCode, 204); assert.equal(res.ended, true);
  const r = s.rec();
  assert.equal(r.p_source, "client"); assert.equal(r.p_level, "error"); assert.equal(r.p_message, ok.message);
  assert.equal(r.p_path, "/inventario"); assert.equal(r.p_release, "abc123def456"); assert.equal(r.p_user, null);
  assert.deepEqual(r.p_context, { label: "Error al ajustar stock", code: "42501" });
  assert.equal(r.p_fingerprint.length, 32);
});

test("el limitador por IP se aplica primero (y si bloquea, no se hace nada más)", async () => {
  const s = setup({ block: true }); const res = await post(s, ok);
  assert.equal(res.statusCode, 429); assert.equal(s.calls.length, 0);
  assert.equal(s.limiterCalls[0].keyPrefix, "client-error:ip");
});

test("SANITIZA otra vez en el servidor: correos, JWT, Bearer y claves salen del mensaje, el stack y la etiqueta", async () => {
  const s = setup();
  await post(s, { message: "falló pedro@tienda.pe Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig", stack: "at x\n  sk_live_abcdefghijkl123", label: "ctx a@b.pe" });
  const r = s.rec(); const all = JSON.stringify(r);
  assert.ok(!/pedro@|a@b\.pe|eyJhbGci|sk_live_abc/.test(all), all);
  assert.ok(r.p_message.includes("[email]"));
});

test("la ruta se guarda SIN query ni hash (en el hash viajan los tokens de recuperación)", async () => {
  const s = setup();
  await post(s, { ...ok, path: "/inventario/productos?token=SECRETO#access_token=OTRO" });
  assert.equal(s.rec().p_path, "/inventario/productos");
  assert.equal(safePath("//evil.example/x"), null); assert.equal(safePath("http://x"), null); assert.equal(safePath("/a b"), null); assert.equal(safePath(undefined), null); assert.equal(safePath("/" + "a".repeat(300)), null);
  assert.equal(safePath("/ok/ruta-1_2.html?x=1"), "/ok/ruta-1_2.html");
});

test("validación de formato: método, tipo de cuerpo, tamaño y mensaje", async () => {
  const s = setup();
  const g = makeRes(); await s.handler({ ...makeReq(ok, "GET"), headers: {} }, g); assert.equal(g.statusCode, 405);
  for (const b of [null, undefined, 5, [1, 2], { stack: "x" }, { message: "" }, { message: "   " }, { message: 123 }]) assert.equal((await post(s, b)).statusCode, 400, JSON.stringify(b));
  assert.equal((await post(s, { message: "m", stack: "s".repeat(9000) })).statusCode, 413);
  assert.equal((await post(s, JSON.stringify(ok))).statusCode, 204, "cuerpo string con JSON válido");
  assert.equal((await post(s, "{no json")).statusCode, 400);
  assert.equal(s.calls.filter((c) => c.name === "record_app_error").length, 1, "solo el válido llegó a la base");
});

test("campos inválidos se descartan sin rechazar el error: nivel, release, code, label", async () => {
  const s = setup();
  await post(s, { message: "m", level: "critical", release: "no válido!!", code: "con espacios", label: 5, path: 7 });
  const r = s.rec();
  assert.equal(r.p_level, "error"); assert.equal(r.p_release, null); assert.deepEqual(r.p_context, {}); assert.equal(r.p_path, null);
  await post(s, { message: "m2", level: "fatal" }); assert.equal(s.calls.filter((c) => c.name === "record_app_error")[1].args.p_level, "fatal");
});

test("el cliente NO puede inyectar quién es: userId/companyId/source del body se ignoran", async () => {
  const s = setup();
  await post(s, { ...ok, userId: CID, user: CID, p_user: CID, companyId: CID, source: "server" });
  assert.equal(s.rec().p_user, null); assert.equal(s.rec().p_source, "client");
});

test("identidad: con token VÁLIDO se asocia el uid verificado; con token inválido se registra anónimo y sigue siendo 204", async () => {
  const good = setup({ verify: async () => ({ id: CID }) });
  assert.equal((await post(good, ok, { authorization: "Bearer bueno" })).statusCode, 204); assert.equal(good.rec().p_user, CID);
  const bad = setup();
  assert.equal((await post(bad, ok, { authorization: "Bearer malo" })).statusCode, 204); assert.equal(bad.rec().p_user, null);
});

test("huella: estable ante ids/números/hashes de archivo/líneas; distinta si cambia el mensaje o el nivel", () => {
  const a = fingerprint({ level: "error", message: "Error al cargar producto 8f14e45f-ceea-467a-9a36-12d3a1b2c3d4 en 15 intentos", stack: "E\n    at f (https://x/assets/index-AbC123xy.js:10:20)" });
  const b = fingerprint({ level: "error", message: "Error al cargar producto 11111111-2222-4333-8444-555555555555 en 99 intentos", stack: "E\n    at f (https://x/assets/index-Zz9Yy8Xx.js:77:5)" });
  assert.equal(a, b);
  assert.notEqual(a, fingerprint({ level: "error", message: "Otro error distinto", stack: "E\n    at f (x)" }));
  assert.notEqual(a, fingerprint({ level: "fatal", message: "Error al cargar producto 8f14e45f-ceea-467a-9a36-12d3a1b2c3d4 en 15 intentos", stack: "E\n    at f (https://x/assets/index-AbC123xy.js:10:20)" }));
  assert.equal(normalizeForFingerprint("Falló 123 con deadbeefdeadbeef"), "falló <n> con <hex>");
  assert.equal(firstFrame("Error: x\n    at foo (https://a/b-AbCdEf12.js?v=3:10:20)"), "at foo (https://a/b-*.js)");
});

test("tope GLOBAL por hora: si está agotado se descarta en silencio (204) y NO se escribe", async () => {
  const s = setup({ global: { data: { limited: true }, error: null } });
  assert.equal((await post(s, ok)).statusCode, 204); assert.equal(s.rec(), undefined);
  const g = s.calls.find((c) => c.name === "rate_limit_hit").args; assert.equal(g.p_key, "client-error:global:anon"); assert.equal(g.p_max, 600); assert.equal(g.p_window_seconds, 3600);
});

test("si falla el contador global, el error IGUAL se registra", async () => {
  const s = setup({ global: { data: null, error: { message: "db" } } });
  assert.equal((await post(s, ok)).statusCode, 204); assert.ok(s.rec());
});

test("si la base falla al registrar: 204 igualmente (la telemetría nunca genera otro error) y queda en el log", async () => {
  const s = setup({ record: { data: null, error: { message: "db caída" } } });
  const res = await post(s, ok);
  assert.equal(res.statusCode, 204); assert.ok(s.logs.error.some((a) => /no se pudo registrar/.test(a[0])));
  const s2 = setup(); s2.handler = createHandler({ getAdmin: () => { throw new Error("sin cliente"); }, verify: async () => ({}), limit: async () => false, log: { error() {} } });
  assert.equal((await post(s2, ok)).statusCode, 204);
});

test("M-05: con sesión verificada el tope global es otro (más alto) y no comparte contador con los anónimos", async () => {
  const s = setup({ verify: async () => ({ id: CID }) });
  const res = await post(s, ok, { authorization: "Bearer tok" });
  assert.equal(res.statusCode, 204);
  const g = s.calls.find((c) => c.name === "rate_limit_hit").args;
  assert.equal(g.p_key, "client-error:global:auth"); assert.equal(g.p_max, 3000);
  assert.equal(s.rec().p_user, CID);
});

test("M-05: un token inválido cae al contador anónimo", async () => {
  const s = setup();
  await post(s, ok, { authorization: "Bearer malo" });
  assert.equal(s.calls.find((c) => c.name === "rate_limit_hit").args.p_key, "client-error:global:anon");
});
