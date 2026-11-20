import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import Login from "../../src/components/Login.jsx";

afterEach(cleanup);
const setAuth = () => {
  const calls = { login: [], register: [] };
  globalThis.__auth = {
    login: async (...a) => { calls.login.push(a); }, register: async (...a) => { calls.register.push(a); },
    loginWithGoogle: async () => {}, resetPassword: async () => {}, authError: "", setAuthError: () => {},
  };
  return calls;
};
const goRegister = () => fireEvent.click(screen.getByText("Crear empresa nueva"));
const fill = (placeholder, value) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
const submitBtn = (name) => screen.getAllByRole("button").find((b) => b.textContent.trim() === name);
const STRONG = "Tomate azul bajo la lluvia 77";

function fillRegister(password, confirm = password) {
  fill("Ej: Juan García", "Juan García"); fill("Ej: Distribuidora Lima SAC", "Mi Tienda SAC"); fill("correo@empresa.com", "juan@tienda.pe"); fill("Ej: 987 654 321", "+51 987-654-321");
  const pw = screen.getAllByPlaceholderText("••••••••"); fireEvent.change(pw[0], { target: { value: password } }); fireEvent.change(pw[1], { target: { value: confirm } });
  fireEvent.click(screen.getByRole("checkbox"));   // aceptar Términos y Privacidad (obligatorio al registrarse)
}

test("REGISTRO con '123456': muestra el motivo y no registra", async () => {
  const calls = setAuth(); render(<Login />); goRegister(); fillRegister("123456");
  fireEvent.click(submitBtn("Crear Cuenta"));
  await waitFor(() => assert.ok(screen.getByText(/Mínimo 10 caracteres\./)));
  assert.equal(calls.register.length, 0);
});

test("REGISTRO con contraseña común y con una derivada del nombre → no registra", async () => {
  const calls = setAuth(); render(<Login />); goRegister();
  fillRegister("Password123!"); fireEvent.click(submitBtn("Crear Cuenta"));
  await waitFor(() => assert.ok(screen.getByText(/muy común/)));
  fillRegister("juangarcia-2024x"); fireEvent.click(submitBtn("Crear Cuenta"));
  await waitFor(() => assert.ok(screen.getByText(/correo ni tu nombre/)));
  assert.equal(calls.register.length, 0);
});

test("REGISTRO con una frase larga válida → registra", async () => {
  const calls = setAuth(); render(<Login />); goRegister(); fillRegister(STRONG);
  fireEvent.click(submitBtn("Crear Cuenta"));
  await waitFor(() => assert.equal(calls.register.length, 1));
  assert.equal(calls.register[0][1], STRONG);
});

test("en registro se muestra la pista de la política", () => {
  setAuth(); render(<Login />); goRegister();
  assert.ok(screen.getByText(/Mínimo 10 caracteres\. Mejor una frase larga/));
});

test("LOGIN: quien ya tiene una contraseña corta SIGUE pudiendo entrar (la política no aplica al login)", async () => {
  const calls = setAuth(); render(<Login />);
  fill("correo@empresa.com", "viejo@tienda.pe"); fireEvent.change(screen.getByPlaceholderText("••••••••"), { target: { value: "123456" } });
  fireEvent.click(submitBtn("Iniciar Sesión"));
  await waitFor(() => assert.equal(calls.login.length, 1));
  assert.deepEqual(calls.login[0], ["viejo@tienda.pe", "123456"]);
});

test("REGISTRO: el celular es obligatorio y debe ser válido; se envía normalizado (9 dígitos)", async () => {
  const calls = setAuth(); render(<Login />); goRegister(); fillRegister(STRONG);
  fill("Ej: 987 654 321", "");
  fireEvent.click(submitBtn("Crear Cuenta"));
  await waitFor(() => assert.ok(screen.getByText(/celular es requerido/)));
  fill("Ej: 987 654 321", "abc");
  fireEvent.click(submitBtn("Crear Cuenta"));
  await waitFor(() => assert.ok(screen.getByText(/9 dígitos que empiece con 9/)));
  fill("Ej: 987 654 321", "812345678");
  fireEvent.click(submitBtn("Crear Cuenta"));
  await waitFor(() => assert.ok(screen.getByText(/9 dígitos que empiece con 9/)));
  assert.equal(calls.register.length, 0);
  fill("Ej: 987 654 321", "+51 987 654 321");
  fireEvent.click(submitBtn("Crear Cuenta"));
  await waitFor(() => assert.equal(calls.register.length, 1));
  assert.equal(calls.register[0][4], "987654321");
});
