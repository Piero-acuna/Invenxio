import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import ChangePasswordScreen from "../../src/components/ChangePasswordScreen.jsx";

afterEach(cleanup);
const setAuth = (o = {}) => {
  const calls = { change: [], logout: 0 };
  globalThis.__auth = {
    currentUser: { email: "ana.torres@tienda.pe", displayName: "Ana Torres" },
    userProfile: { name: "Ana Torres" },
    recoveryMode: false,
    changePassword: async (p) => { calls.change.push(p); if (o.reject) throw new Error(o.reject); },
    logout: () => { calls.logout++; },
    ...o.auth,
  };
  return calls;
};
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole("button", { name: /Guardar contraseña/ }));
const STRONG = "Tomate azul bajo la lluvia 77";

test("empleado con contraseña temporal: título y explicación del cambio obligatorio", () => {
  setAuth(); render(<ChangePasswordScreen />);
  assert.equal(screen.getByTestId("cp-title").textContent, "Crea tu contraseña personal");
  assert.match(screen.getByTestId("cp-subtitle").textContent, /contraseña temporal/i);
  assert.ok(screen.getByRole("button", { name: "Cerrar sesión" }));
});

test("recuperación de cuenta: textos propios y botón 'Cancelar'", () => {
  setAuth({ auth: { recoveryMode: true } }); render(<ChangePasswordScreen />);
  assert.equal(screen.getByTestId("cp-title").textContent, "Crea tu nueva contraseña");
  assert.ok(screen.getByRole("button", { name: "Cancelar" }));
});

test("contraseña débil: muestra el motivo y NO llama a changePassword", () => {
  const calls = setAuth(); render(<ChangePasswordScreen />);
  type("Nueva contraseña", "123456"); type("Confirmar contraseña", "123456"); submit();
  assert.match(screen.getByTestId("cp-policy-error").textContent, /Mínimo 10/);
  assert.equal(calls.change.length, 0);
});

test("contraseña común ('Password123!') y derivada del nombre/correo se rechazan", () => {
  const calls = setAuth(); render(<ChangePasswordScreen />);
  type("Nueva contraseña", "Password123!"); type("Confirmar contraseña", "Password123!"); submit();
  assert.match(screen.getByTestId("cp-policy-error").textContent, /común/);
  type("Nueva contraseña", "mi-torres-2024!"); type("Confirmar contraseña", "mi-torres-2024!"); submit();
  assert.match(screen.getByTestId("cp-policy-error").textContent, /nombre|correo/);
  assert.equal(calls.change.length, 0);
});

test("las contraseñas no coinciden: aviso y no se guarda", () => {
  const calls = setAuth(); render(<ChangePasswordScreen />);
  type("Nueva contraseña", STRONG); type("Confirmar contraseña", STRONG + "x");
  assert.ok(screen.getByTestId("cp-mismatch"));
  submit();
  assert.equal(calls.change.length, 0);
});

test("contraseña válida y coincidente: llama UNA vez a changePassword con ese valor", async () => {
  const calls = setAuth(); render(<ChangePasswordScreen />);
  type("Nueva contraseña", STRONG); type("Confirmar contraseña", STRONG); submit();
  await waitFor(() => assert.equal(calls.change.length, 1));
  assert.equal(calls.change[0], STRONG);
  assert.equal(screen.queryByRole("alert"), null);
});

test("si el servidor rechaza, se muestra el mensaje y se puede reintentar", async () => {
  setAuth({ reject: "La nueva contraseña debe ser distinta de la actual." }); render(<ChangePasswordScreen />);
  type("Nueva contraseña", STRONG); type("Confirmar contraseña", STRONG); submit();
  await waitFor(() => assert.match(screen.getByRole("alert").textContent, /distinta de la actual/));
  assert.equal(screen.getByRole("button", { name: /Guardar contraseña/ }).disabled, false);
});

test("'Mostrar/Ocultar' alterna la visibilidad y 'Cerrar sesión' llama a logout", () => {
  const calls = setAuth(); render(<ChangePasswordScreen />);
  const input = screen.getByLabelText("Nueva contraseña");
  assert.equal(input.type, "password");
  fireEvent.click(screen.getByLabelText("Mostrar contraseña"));
  assert.equal(input.type, "text");
  fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
  assert.equal(calls.logout, 1);
});
