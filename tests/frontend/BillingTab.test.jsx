// L-07: BillingTab (Panel → Facturación) sincroniza el formulario con `billing` al renderizar, no en un efecto.
// Lo que NO puede cambiar: si el Dueño ya tecleó algo, un `billing` nuevo desde afuera NO le pisa el formulario.
import "./setup.mjs";
import React from "react";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import BillingTab from "../../src/components/panel/BillingTab.jsx";

afterEach(cleanup);
const B1 = { razonSocial: "Tienda Uno", ruc: "20123456789", direccion: "Av. 1", telefono: "", email: "", serie: "F001", printFormat: "a4" };
const B2 = { ...B1, razonSocial: "Tienda Dos", direccion: "Av. 2" };
const input = (label) => screen.getByText(label).parentElement.querySelector("input");

test("el formulario arranca con los datos de facturación de la empresa", () => {
  render(<BillingTab billing={B1} onSave={async () => {}} companyId="c1" />);
  assert.equal(input("Razón Social / Nombre del negocio *").value, "Tienda Uno");
  assert.equal(input("Dirección").value, "Av. 1");
});

test("sin cambios del usuario, un `billing` nuevo desde afuera SÍ actualiza el formulario", () => {
  const c = render(<BillingTab billing={B1} onSave={async () => {}} companyId="c1" />);
  c.rerender(<BillingTab billing={B2} onSave={async () => {}} companyId="c1" />);
  assert.equal(input("Razón Social / Nombre del negocio *").value, "Tienda Dos");
  assert.equal(input("Dirección").value, "Av. 2");
});

test("con cambios sin guardar, un `billing` nuevo NO pisa lo que el Dueño está escribiendo", () => {
  const c = render(<BillingTab billing={B1} onSave={async () => {}} companyId="c1" />);
  fireEvent.change(input("Dirección"), { target: { value: "Mi calle nueva 99" } });
  c.rerender(<BillingTab billing={B2} onSave={async () => {}} companyId="c1" />);
  assert.equal(input("Dirección").value, "Mi calle nueva 99");
  assert.equal(input("Razón Social / Nombre del negocio *").value, "Tienda Uno", "el resto del formulario también se conserva");
});

test("tras guardar con éxito el formulario vuelve a sincronizarse con lo que llega de afuera", async () => {
  const saved = [];
  const c = render(<BillingTab billing={B1} onSave={async (f) => { saved.push(f); }} companyId="c1" />);
  fireEvent.change(input("Dirección"), { target: { value: "Calle Guardada 5" } });
  fireEvent.click(screen.getByText(/Guardar/));
  await waitFor(() => assert.equal(saved.length, 1));
  assert.equal(saved[0].direccion, "Calle Guardada 5");
  await waitFor(() => assert.equal(screen.queryByText(/Guardando/), null));
  c.rerender(<BillingTab billing={B2} onSave={async () => {}} companyId="c1" />);
  assert.equal(input("Dirección").value, "Av. 2");
});

test("la razón social es obligatoria: no llama a onSave y avisa", async () => {
  let calls = 0;
  render(<BillingTab billing={{ ...B1, razonSocial: "" }} onSave={async () => { calls++; }} companyId="c1" />);
  fireEvent.click(screen.getByText(/Guardar/));
  await waitFor(() => screen.getByText(/razón social .* obligatoria/i));
  assert.equal(calls, 0);
});
