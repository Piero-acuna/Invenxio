import "./setup.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { reportClientError, installGlobalErrorHandlers, sanitize, isExpected, setTelemetryToken, __resetTelemetry } from "../../src/utils/telemetry.js";

beforeEach(() => __resetTelemetry());
const mk = () => { const calls = []; return { calls, fetchFn: async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return { ok: true }; } }; };
const win = (search = "", hash = "") => ({ location: { pathname: "/inventario", search, hash } });
const send = (err, opts, extra = {}) => { const m = mk(); const ok = reportClientError(err, opts, { enabled: true, fetchFn: m.fetchFn, win: win("?token=SECRETO", "#access_token=OTRO"), ...extra }); return { ok, m }; };

test("desactivado por defecto (desarrollo/pruebas): no envía nada", () => {
  const m = mk(); assert.equal(reportClientError(new Error("x"), {}, { fetchFn: m.fetchFn }), false); assert.equal(m.calls.length, 0);
});

test("envía POST /api/client-error con JSON, keepalive y SOLO la ruta (sin query ni hash)", () => {
  const { ok, m } = send(new TypeError("x is undefined"), { context: "Error al ajustar stock" });
  assert.equal(ok, true);
  const c = m.calls[0];
  assert.equal(c.url, "/api/client-error"); assert.equal(c.init.method, "POST"); assert.equal(c.init.keepalive, true); assert.equal(c.init.headers["Content-Type"], "application/json");
  assert.equal(c.body.path, "/inventario"); assert.ok(!JSON.stringify(c.body).includes("SECRETO") && !JSON.stringify(c.body).includes("OTRO"));
  assert.equal(c.body.level, "error"); assert.equal(c.body.label, "Error al ajustar stock"); assert.match(c.body.message, /TypeError: x is undefined/); assert.ok(c.body.stack);
});

test("sanitize: JWT, Bearer, correos, claves y tokens en URLs; respeta el máximo", () => {
  const t = sanitize("a pedro@tienda.pe Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig sk_live_abcdefghijkl1 tkn_test_1234567890ab https://app/x?access_token=ZZZ999&y=1#refresh_token=QQQ" + "x".repeat(900), 300);
  assert.ok(!/pedro@|eyJhbGci|sk_live_abc|tkn_test_1234|ZZZ999|QQQ/.test(t), t);
  assert.ok(t.length <= 300);
});

test("los datos sensibles NO salen en el payload (mensaje ni stack)", () => {
  const e = new Error("falló para pedro@tienda.pe con Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig"); e.stack = "Error: x\n    at f (https://app/a.js?token=ABC:1:1)\n    at g (sk_live_abcdefghijkl1)";
  const { m } = send(e); assert.ok(!/pedro@|eyJhbGci|token=ABC|sk_live_abc/.test(JSON.stringify(m.calls[0].body)));
});

test("errores ESPERADOS no se envían: credenciales, cámara, reglas de negocio, Excel del usuario", () => {
  const authErr = Object.assign(new Error("Invalid login credentials"), { name: "AuthApiError", status: 400 });
  const cases = [[authErr, "Error al iniciar sesión"], [Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }), "Scanner error"],
    [Object.assign(new Error("x"), { name: "AbortError" }), ""], [{ message: "Stock insuficiente", code: "P0001" }, "Error al registrar la venta"],
    [{ message: "duplicate key", code: "23505" }, ""], [{ message: "fk", code: "23503" }, ""], [new Error("archivo corrupto"), "Error al leer el Excel:"]];
  for (const [err, context] of cases) { const { ok, m } = send(err, { context }); assert.equal(ok, false, `${err.name || err.code}`); assert.equal(m.calls.length, 0); }
});

test("SÍ se envían los fallos reales: TypeError, 42501 (RLS), fallo de red, AuthApiError 5xx, strings y objetos", () => {
  const cases = [new TypeError("Cannot read properties of undefined"), { message: "new row violates row-level security policy", code: "42501" },
    new TypeError("Failed to fetch"), Object.assign(new Error("db down"), { name: "AuthApiError", status: 503 }), "algo falló", { weird: true }];
  for (const [i, err] of cases.entries()) { const { ok } = send(err, { context: `ctx${i}` }); assert.equal(ok, true, JSON.stringify(err)); }
});

test("el código de error de Postgres viaja como 'code' (para agrupar los 42501 de RLS)", () => {
  const { m } = send({ message: "violates row-level security", code: "42501" }, { context: "Error al registrar la venta" });
  assert.equal(m.calls[0].body.code, "42501");
});

test("ruido conocido del navegador no se envía", () => {
  for (const msg of ["ResizeObserver loop completed with undelivered notifications.", "Script error.", "Non-Error promise rejection captured with value: x", "Failed to fetch dynamically imported module: https://app/assets/x.js"])
    assert.equal(send(new Error(msg)).ok, false, msg);
});

test("'Script error.' tal como llega de window.onerror (Error con ese mensaje) tampoco se envía", () => {
  const m = mk(); const target = window; const un = installGlobalErrorHandlers(target, { enabled: true, fetchFn: m.fetchFn, win: win() });
  const ev = new window.Event("error"); ev.message = "Script error."; target.dispatchEvent(ev); un();
  assert.equal(m.calls.length, 0);
});

test("el nivel se respeta (fatal para caídas de React)", () => {
  assert.equal(send(new Error("crash"), { level: "fatal" }).m.calls[0].body.level, "fatal");
});

test("dedupe: el mismo error en menos de 60 s se envía una vez; después de 60 s vuelve a enviarse", () => {
  const m = mk(); let t = 1_000_000; const d = { enabled: true, fetchFn: m.fetchFn, now: () => t, win: win() };
  const mkErr = (msg) => new Error(msg);           // mismo punto de creación → mismo stack, como un error que se repite en el mismo sitio
  assert.equal(reportClientError(mkErr("repetido"), {}, d), true);
  assert.equal(reportClientError(mkErr("repetido"), {}, d), false);
  assert.equal(reportClientError(mkErr("otro distinto"), {}, d), true);
  t += 61_000; assert.equal(reportClientError(mkErr("repetido"), {}, d), true);
  assert.equal(m.calls.length, 3);
});

test("tope por sesión: como máximo 30 envíos (un bucle de errores no inunda al servidor)", () => {
  const m = mk(); const d = { enabled: true, fetchFn: m.fetchFn, win: win() };
  let sent = 0; for (let i = 0; i < 100; i++) if (reportClientError(new Error(`distinto ${i}`), {}, d)) sent++;
  assert.equal(sent, 30); assert.equal(m.calls.length, 30);
});

test("identidad: con token se envía Authorization; al limpiar el token, ya no", () => {
  setTelemetryToken("jwt-de-sesion"); assert.equal(send(new Error("a1")).m.calls[0].init.headers.Authorization, "Bearer jwt-de-sesion");
  setTelemetryToken(null); assert.equal(send(new Error("a2")).m.calls[0].init.headers.Authorization, undefined);
});

test("NUNCA lanza: fetch que lanza de forma síncrona, que rechaza, win nulo, errores raros", async () => {
  assert.doesNotThrow(() => reportClientError(new Error("s1"), {}, { enabled: true, fetchFn: () => { throw new Error("sync"); }, win: win() }));
  assert.doesNotThrow(() => reportClientError(new Error("s2"), {}, { enabled: true, fetchFn: () => Promise.reject(new Error("net")), win: win() }));
  assert.doesNotThrow(() => reportClientError(new Error("s3"), {}, { enabled: true, fetchFn: async () => ({}), win: null }));
  const circ = {}; circ.self = circ;
  for (const weird of [undefined, null, 0, circ, Symbol("x"), { get message() { throw new Error("boom"); } }]) assert.doesNotThrow(() => reportClientError(weird, {}, { enabled: true, fetchFn: async () => ({}), win: win() }));
  await new Promise((r) => setTimeout(r, 20));   // el rechazo de s2 no debe quedar sin capturar
});

test("installGlobalErrorHandlers: 'error' y 'unhandledrejection' se informan; al desinstalar dejan de hacerlo", () => {
  const m = mk(); const target = window;
  const uninstall = installGlobalErrorHandlers(target, { enabled: true, fetchFn: m.fetchFn, win: win() });
  const ev = new window.Event("error"); ev.error = new TypeError("no atrapado"); target.dispatchEvent(ev);
  const rj = new window.Event("unhandledrejection"); rj.reason = new Error("promesa rota"); target.dispatchEvent(rj);
  assert.equal(m.calls.length, 2);
  assert.equal(m.calls[0].body.label, "window.onerror"); assert.equal(m.calls[1].body.label, "unhandledrejection");
  uninstall(); const ev2 = new window.Event("error"); ev2.error = new Error("después"); target.dispatchEvent(ev2);
  assert.equal(m.calls.length, 2);
});

test("installGlobalErrorHandlers: un 'error' sin objeto Error usa el mensaje; un rechazo sin motivo no revienta", () => {
  const m = mk(); const target = window; const un = installGlobalErrorHandlers(target, { enabled: true, fetchFn: m.fetchFn, win: win() });
  const ev = new window.Event("error"); ev.message = "mensaje suelto"; target.dispatchEvent(ev);
  const rj = new window.Event("unhandledrejection"); target.dispatchEvent(rj); un();
  assert.equal(m.calls.length, 2); assert.match(m.calls[0].body.message, /mensaje suelto/);
});

test("installGlobalErrorHandlers sin window no hace nada ni lanza", () => { assert.equal(typeof installGlobalErrorHandlers(null), "function"); });

test("isExpected: matriz de clasificación", () => {
  assert.equal(isExpected(Object.assign(new Error(), { name: "AuthApiError", status: 422 })), true);
  assert.equal(isExpected(Object.assign(new Error(), { name: "AuthApiError", status: 500 })), false);
  assert.equal(isExpected(Object.assign(new Error(), { name: "AuthWeakPasswordError", status: 422 })), true);
  assert.equal(isExpected({ code: "42501" }), false); assert.equal(isExpected({ code: "PGRST301" }), false); assert.equal(isExpected(new TypeError("x")), false);
  assert.equal(isExpected(null), false); assert.equal(isExpected("texto"), false);
});
