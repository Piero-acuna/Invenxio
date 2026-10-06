import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { EmployeeForm } from "../../src/components/RolePanel.jsx";

afterEach(cleanup);
const setup = () => { const calls = { submit: [] }; render(<EmployeeForm onSubmit={async (d) => { calls.submit.push(d); }} onCancel={() => {}} />); return calls; };
const fill = (ph, v) => fireEvent.change(screen.getByPlaceholderText(ph), { target: { value: v } });
const pwInput = () => screen.getByPlaceholderText(/Contraseña temporal/);
const register = () => fireEvent.click(screen.getByRole("button", { name: /Registrar|Crear|Guardar|Agregar/i }));

test("contraseña de 6 caracteres (lo que antes se aceptaba) ahora se rechaza", async () => {
  const calls = setup(); fill("Nombre del empleado", "Pedro Ríos"); fill("correo@empresa.com", "pedro@tienda.pe"); fill(/Contraseña temporal/.source ? "Contraseña temporal (mín. 10)" : "", "123456");
  register();
  await waitFor(() => assert.ok(screen.getByText(/Mínimo 10 caracteres\./)));
  assert.equal(calls.submit.length, 0);
});

test("contraseña común o igual al correo se rechaza", async () => {
  const calls = setup(); fill("Nombre del empleado", "Pedro Ríos"); fill("correo@empresa.com", "pedro.rios@tienda.pe");
  fill("Contraseña temporal (mín. 10)", "Password123!"); register();
  await waitFor(() => assert.ok(screen.getByText(/muy común/)));
  fill("Contraseña temporal (mín. 10)", "pedro.rios@tienda.pe"); register();
  await waitFor(() => assert.ok(screen.getByText(/correo ni tu nombre/)));
  assert.equal(calls.submit.length, 0);
});

test("falta nombre o correo → mensaje propio", async () => {
  setup(); fill("Contraseña temporal (mín. 10)", "Tomate azul bajo la lluvia 77"); register();
  await waitFor(() => assert.ok(screen.getByText("Completa nombre y correo.")));
});

test("'Generar' crea una contraseña aleatoria válida de 14 caracteres y la deja visible", () => {
  setup(); assert.equal(pwInput().type, "password");
  fireEvent.click(screen.getByRole("button", { name: "Generar" }));
  assert.equal(pwInput().type, "text");
  assert.match(pwInput().value, /^[A-HJ-NP-Za-km-z2-9]{14}$/);
});

test("dos 'Generar' seguidos dan contraseñas distintas", () => {
  setup(); const g = () => { fireEvent.click(screen.getByRole("button", { name: "Generar" })); return pwInput().value; };
  assert.notEqual(g(), g());
});

test("flujo completo: generar → registrar → onSubmit con esa contraseña y se muestra la temporal al Dueño", async () => {
  const calls = setup(); fill("Nombre del empleado", "Pedro Ríos"); fill("correo@empresa.com", "pedro@tienda.pe");
  fireEvent.click(screen.getByRole("button", { name: "Generar" }));
  const generated = pwInput().value; register();
  await waitFor(() => assert.equal(calls.submit.length, 1));
  assert.equal(calls.submit[0].password, generated);
  assert.equal(calls.submit[0].name, "Pedro Ríos");
  await waitFor(() => assert.ok(screen.getByText(generated)));
  assert.ok(screen.getByText(/deberá cambiarla en su primer ingreso/));
});
