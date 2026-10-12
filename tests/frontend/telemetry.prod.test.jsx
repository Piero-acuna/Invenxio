// Se compila como PRODUCCIÓN (import.meta.env.PROD = true): prueba el cableado REAL, sin inyectar dependencias.
import "./setup.mjs";
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, cleanup } from "@testing-library/react";
import { logError } from "../../src/utils/logger.js";
import { reportClientError, setTelemetryToken, __resetTelemetry } from "../../src/utils/telemetry.js";
import ErrorBoundary from "../../src/components/shared/ErrorBoundary.jsx";

const posts = [];
beforeEach(() => { __resetTelemetry(); posts.length = 0; globalThis.fetch = async (url, init) => { posts.push({ url, init, body: JSON.parse(init.body) }); return { ok: true }; }; window.history.pushState({}, "", "/ventas?token=SECRETO#access_token=OTRO"); });
afterEach(cleanup);

test("PROD: logError() informa al servidor (antes en producción no hacía NADA)", () => {
  logError("Error al registrar la venta:", new TypeError("x is undefined"));
  assert.equal(posts.length, 1); assert.equal(posts[0].url, "/api/client-error");
  assert.equal(posts[0].body.label, "Error al registrar la venta:"); assert.equal(posts[0].body.path, "/ventas");
  assert.ok(!JSON.stringify(posts[0].body).includes("SECRETO"));
});

test("PROD: lleva la versión del despliegue (VITE_APP_RELEASE)", () => {
  logError("ctx", new Error("con release")); assert.equal(posts[0].body.release, "abc123def456");
});

test("PROD: logError con errores ESPERADOS no envía nada (login, P0001, cámara)", () => {
  logError("Error al iniciar sesión:", Object.assign(new Error("Invalid login credentials"), { name: "AuthApiError", status: 400 }));
  logError("Error al registrar la venta:", { message: "Stock insuficiente", code: "P0001" });
  logError("Scanner error:", Object.assign(new Error("denied"), { name: "NotAllowedError" }));
  assert.equal(posts.length, 0);
});

test("PROD: un 42501 (RLS) SÍ se informa, con su código", () => {
  logError("Error al ajustar stock:", { message: "new row violates row-level security policy", code: "42501" });
  assert.equal(posts.length, 1); assert.equal(posts[0].body.code, "42501");
});

test("PROD: con sesión el error viaja con Authorization para asociarlo al usuario (el servidor lo verifica)", () => {
  setTelemetryToken("jwt-de-sesion"); logError("ctx", new Error("con usuario"));
  assert.equal(posts[0].init.headers.Authorization, "Bearer jwt-de-sesion");
});

function Bomb() { throw new Error("pantalla rota por pedro@tienda.pe"); }
function silenced(fn) { const o = console.error; console.error = () => {}; try { return fn(); } finally { console.error = o; } }

test("PROD: una caída de React (ErrorBoundary de la app) se informa como FATAL con el stack de componentes", () => {
  silenced(() => render(<ErrorBoundary level="app"><Bomb /></ErrorBoundary>));
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body.level, "fatal"); assert.equal(posts[0].body.label, "ErrorBoundary:app");
  assert.match(posts[0].body.stack, /Bomb/, "incluye el stack de componentes");
  assert.ok(!/pedro@/.test(JSON.stringify(posts[0].body)), "sanitizado");
});

test("PROD: un ErrorBoundary de sección se informa como 'error' (no fatal: el resto de la app sigue viva)", () => {
  silenced(() => render(<ErrorBoundary level="section"><Bomb /></ErrorBoundary>));
  assert.equal(posts.length, 1); assert.equal(posts[0].body.level, "error"); assert.equal(posts[0].body.label, "ErrorBoundary:section");
});

test("PROD: si el servidor de errores está caído, la app NO se rompe (ni logError ni el ErrorBoundary)", async () => {
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  assert.doesNotThrow(() => logError("ctx", new Error("sin servidor")));
  silenced(() => assert.doesNotThrow(() => render(<ErrorBoundary level="app"><Bomb /></ErrorBoundary>)));
  await new Promise((r) => setTimeout(r, 20));
});
