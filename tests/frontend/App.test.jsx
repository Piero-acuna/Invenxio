import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, cleanup } from "@testing-library/react";
import App from "../../src/App.jsx";

afterEach(cleanup);
const auth = (o = {}) => { globalThis.__auth = { currentUser: null, loading: false, recoveryMode: false, userProfile: null, changePassword: async () => {}, logout: () => {}, ...o }; };
const user = (extra = {}) => ({ uid: "u1", email: "ana@tienda.pe", displayName: "Ana", mustChangePassword: false, ...extra });
const has = (id) => screen.queryByTestId(id) !== null;

test("cargando: pantalla de carga, ni app ni login", () => {
  auth({ loading: true }); render(<App />);
  assert.ok(screen.getByText(/Cargando Invenxio/)); assert.equal(has("inventory-app"), false); assert.equal(has("login-screen"), false);
});

test("sin sesión → Login", () => {
  auth(); render(<App />);
  assert.equal(has("login-screen"), true); assert.equal(has("inventory-app"), false);
});

test("usuario normal → la app", () => {
  auth({ currentUser: user() }); render(<App />);
  assert.equal(has("inventory-app"), true); assert.equal(has("cp-title"), false);
});

test("empleado con contraseña temporal → pantalla de cambio y NUNCA la app (no se puede saltar)", () => {
  auth({ currentUser: user({ mustChangePassword: true }) }); render(<App />);
  assert.equal(screen.getByTestId("cp-title").textContent, "Crea tu contraseña personal");
  assert.equal(has("inventory-app"), false, "la app no debe montarse (ni siquiera un instante) hasta cambiar la contraseña");
});

test("sesión de recuperación de contraseña → pantalla de cambio en modo recuperación", () => {
  auth({ currentUser: user(), recoveryMode: true }); render(<App />);
  assert.equal(screen.getByTestId("cp-title").textContent, "Crea tu nueva contraseña");
  assert.equal(has("inventory-app"), false);
});

test("bandera de recuperación 'huérfana' SIN sesión → Login (la compuerta exige usuario)", () => {
  auth({ currentUser: null, recoveryMode: true }); render(<App />);
  assert.equal(has("login-screen"), true); assert.equal(has("cp-title"), false);
});

test("al cambiar la contraseña (marca apagada) se pasa a la app", () => {
  auth({ currentUser: user({ mustChangePassword: true }) }); const { rerender } = render(<App />);
  assert.equal(has("inventory-app"), false);
  auth({ currentUser: user({ mustChangePassword: false }) }); rerender(<App />);
  assert.equal(has("inventory-app"), true); assert.equal(has("cp-title"), false);
});

test("M-06: fallo pasajero de perfil → pantalla con Reintentar y Cerrar sesión (la app no se monta); Reintentar llama a retryProfile", () => {
  let retried = 0, out = 0;
  auth({ currentUser: user(), profileError: "No pudimos cargar tu perfil. Revisa tu conexión: reintentamos automáticamente.", retryProfile: () => { retried++; }, logout: () => { out++; } });
  render(<App />);
  assert.equal(has("profile-error"), true); assert.equal(has("inventory-app"), false);
  screen.getByText("Reintentar").click(); screen.getByText("Cerrar sesión").click();
  assert.equal(retried, 1); assert.equal(out, 1);
});

test("M-06: sin profileError la app se monta como siempre", () => {
  auth({ currentUser: user(), profileError: "" }); render(<App />);
  assert.equal(has("inventory-app"), true); assert.equal(has("profile-error"), false);
});
