import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { useState } from "react";
import { SunatOptions, SunatResult } from "../../src/components/SunatEmitBox.jsx";
afterEach(cleanup);

function Harness({ total = 50 }) {
  const [v, setV] = useState({ on: false, tipoDoc: "03", numDoc: "", name: "", address: "" });
  return <><SunatOptions value={v} onChange={setV} total={total} currencySymbol="S/" /><output data-testid="v">{JSON.stringify(v)}</output></>;
}
const val = () => JSON.parse(screen.getByTestId("v").textContent);

test("opciones: ocultas hasta marcar; boleta/factura cambian los campos; el documento solo admite dígitos", () => {
  render(<Harness />);
  assert.equal(screen.queryByPlaceholderText(/DNI del cliente/), null);
  fireEvent.click(screen.getByRole("checkbox"));
  assert.equal(val().on, true);
  fireEvent.change(screen.getByPlaceholderText(/DNI del cliente/), { target: { value: "12ab345678" } });
  assert.equal(val().numDoc, "12345678");
  fireEvent.click(screen.getByText("Factura"));
  assert.equal(val().tipoDoc, "01");
  assert.ok(screen.getByPlaceholderText(/RUC del cliente/));
  assert.ok(screen.getByPlaceholderText(/Razón social del cliente/));
});

test("opciones: avisa que una boleta ≥ S/700 necesita DNI", () => {
  render(<Harness total={900} />);
  fireEvent.click(screen.getByRole("checkbox"));
  assert.match(screen.getByText(/exige DNI/).textContent, /700/);
});

test("resultado: aceptado muestra número y Ver PDF; error muestra motivo y Reintentar", () => {
  let pdf = 0, retry = 0, closed = 0;
  const { rerender } = render(<SunatResult state={{ status: "done", result: { ok: true, document: { number: "B001-00000012", message: "Aceptada" } } }} onPdf={() => pdf++} onRetry={() => retry++} onClose={() => closed++} />);
  assert.ok(screen.getByText(/B001-00000012 aceptado por SUNAT/));
  fireEvent.click(screen.getByText("Ver PDF")); assert.equal(pdf, 1);
  assert.equal(screen.queryByText("Reintentar"), null);
  rerender(<SunatResult state={{ status: "done", result: { ok: false, retryable: true, error: "El proveedor no respondió a tiempo." } }} onPdf={() => pdf++} onRetry={() => retry++} onClose={() => closed++} />);
  assert.ok(screen.getByText(/no respondió a tiempo/));
  fireEvent.click(screen.getByText("Reintentar")); assert.equal(retry, 1);
  fireEvent.click(screen.getByText("Cerrar")); assert.equal(closed, 1);
  rerender(<SunatResult state={{ status: "emitting" }} />);
  assert.ok(screen.getByText(/Emitiendo comprobante/));
});
