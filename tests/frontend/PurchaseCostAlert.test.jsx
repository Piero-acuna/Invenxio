import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import PurchaseCostAlert from "../../src/components/suppliers/PurchaseCostAlert.jsx";
import { analyzeCostChange, suggestPrice, marginPct, roundUpTenth } from "../../src/utils/costVariation.js";
afterEach(cleanup);

const mk = (over = {}) => {
  const base = { baseline: 2, newCost: 2.5, price: 4 };
  const analysis = analyzeCostChange({ ...base, ...over });
  return { productName: "Galleta", unitLabel: "unidad", price: 4, canEditPrice: true, ...base, ...over, analysis };
};

test("costVariation: sin base o igual costo no alerta; variación y margen", () => {
  assert.equal(analyzeCostChange({ baseline: 0, newCost: 3, price: 5 }).changed, false);
  assert.equal(analyzeCostChange({ baseline: 2, newCost: 2.001, price: 5 }).changed, false);
  const a = analyzeCostChange({ baseline: 2, newCost: 2.5, price: 4 });
  assert.equal(a.changed, true); assert.equal(a.direction, "up");
  assert.equal(Math.round(a.pct), 25);
  assert.equal(Math.round(a.marginBefore), 50); assert.equal(Math.round(a.marginKeep), 38);
  assert.equal(analyzeCostChange({ baseline: 2, newCost: 1.5, price: 4 }).direction, "down");
});
test("costVariation: precio sugerido conserva margen y redondea a 0.10; helpers", () => {
  assert.equal(suggestPrice(4, 2, 2.5), 5);          // margen 50% → 2.5/0.5
  assert.equal(suggestPrice(3, 1, 1.3), 3.9);        // m=66.7% → 1.3/0.333 = 3.9
  assert.equal(marginPct(0, 1), null);
  assert.equal(roundUpTenth(4.01), 4.1);
  assert.equal(roundUpTenth(4.1), 4.1);
});
test("alerta: por defecto mantiene el precio y confirma con newPrice null", () => {
  let got = "no";
  render(<PurchaseCostAlert info={mk()} currencySymbol="S/" onDecide={d => { got = d; }} />);
  assert.ok(screen.getByText(/Subió 25.0%/));
  assert.equal(screen.getByLabelText(/Mantener precio/).checked, true);
  fireEvent.click(screen.getByText("Registrar compra"));
  assert.deepEqual(got, { newPrice: null });
});
test("alerta: actualizar precio muestra margen resultante y devuelve el nuevo precio", () => {
  let got = "no";
  render(<PurchaseCostAlert info={mk()} currencySymbol="S/" onDecide={d => { got = d; }} />);
  fireEvent.click(screen.getByLabelText(/Actualizar precio/));
  const input = screen.getByLabelText("Nuevo precio de venta");
  assert.equal(input.value, "5");
  fireEvent.change(input, { target: { value: "5" } });
  assert.ok(screen.getByText(/Margen resultante/).textContent.includes("50.0%"));
  fireEvent.click(screen.getByText("Registrar compra"));
  assert.deepEqual(got, { newPrice: 5 });
});
test("alerta: precio inválido deshabilita; cancelar devuelve null; sin permiso no ofrece cambiar precio", () => {
  let got = "no";
  render(<PurchaseCostAlert info={mk()} currencySymbol="S/" onDecide={d => { got = d; }} />);
  fireEvent.change(screen.getByLabelText("Nuevo precio de venta"), { target: { value: "" } });
  assert.equal(screen.getByText("Registrar compra").disabled, true);
  fireEvent.click(screen.getByText("Cancelar"));
  assert.equal(got, null);
  cleanup();
  render(<PurchaseCostAlert info={mk({ canEditPrice: false })} currencySymbol="S/" onDecide={() => {}} />);
  assert.equal(screen.queryByLabelText(/Actualizar precio/), null);
  assert.ok(screen.getByText(/No tienes permiso para cambiar precios/));
});
