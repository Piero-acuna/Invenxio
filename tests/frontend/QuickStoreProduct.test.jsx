import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import MovimientoTab from "../../src/components/warehouse/MovimientoTab.jsx";
import { suggestUnitPrice } from "../../src/utils/packaging.js";
afterEach(() => { cleanup(); delete globalThis.__failAdd; if (globalThis.__calls) globalThis.__calls.added = []; });

const wh = [{ id: "w1", name: "Toallas de papel x2", sku: "HIG-032", barcode: "7750000000123", description: "Paquete de dos rollos", category: "Higiene",
  packName: "Paquete", packQty: 12, packsPerCase: 1, unitsPerPack: 12, unitPrice: 18, unitType: "unidad" }];
const stock = { w1: [{ id: "w1__l1", locationId: "l1", qty: 1 }] };
const open = (canCreateProduct = true) => {
  render(<MovimientoTab locations={[{ id: "l1", name: "Zona C" }]} warehouseProducts={wh} storeProducts={[]} companyId="c" userName="u" stockByProduct={stock} expiryLots={[]} canCreateProduct={canCreateProduct} />);
  fireEvent.click(screen.getByText(/Enviar a Tienda/));
  fireEvent.change(screen.getByPlaceholderText(/Buscar por nombre, SKU o escanear/), { target: { value: "Toallas" } });
  fireEvent.click(screen.getAllByText("Toallas de papel x2")[0]);
};

test("precio sugerido = precio del empaque ÷ unidades por empaque", () => {
  assert.equal(suggestUnitPrice({ unitPrice: 18, packQty: 12 }), "1.5");
  assert.equal(suggestUnitPrice({ unitPrice: null, packQty: 12 }), "");
});
test("sin resultados: botón crea el producto prellenado y lo deja seleccionado", async () => {
  open();
  await waitFor(() => screen.getByText(/Sin resultados/));
  fireEvent.click(screen.getByText("+ Crear producto en Tienda"));
  assert.equal(screen.getByLabelText("Nombre *").value, "Toallas de papel x2");
  assert.equal(screen.getByLabelText("Código / SKU").value, "HIG-032");
  assert.equal(screen.getByLabelText(/Precio de venta por unidad/).value, "1.5");
  fireEvent.click(screen.getByText("Crear y seleccionar"));
  await waitFor(() => screen.getByText(/Stock tienda: 0/));
  const [added] = globalThis.__calls.added;
  assert.equal(added.name, "Toallas de papel x2"); assert.equal(added.sku, "HIG-032");
  assert.equal(added.stock, 0); assert.equal(added.price, 1.5); assert.equal(added.unitType, "unidad");
  assert.equal(added.barcode, "7750000000123"); assert.equal(added.category, "Higiene");
  assert.equal(added.presentations[0].multiplier, 1); assert.equal(added.presentations[0].price, 1.5);
  assert.equal(screen.queryByRole("dialog"), null);
});
test("precio vacío no crea; error del servidor se muestra y no cierra", async () => {
  open();
  await waitFor(() => screen.getByText(/Sin resultados/));
  fireEvent.click(screen.getByText("+ Crear producto en Tienda"));
  fireEvent.change(screen.getByLabelText(/Precio de venta por unidad/), { target: { value: "" } });
  fireEvent.click(screen.getByText("Crear y seleccionar"));
  assert.ok(screen.getByText(/Ingresa el precio de venta/));
  assert.equal((globalThis.__calls.added || []).length, 0);
  fireEvent.change(screen.getByLabelText(/Precio de venta por unidad/), { target: { value: "2" } });
  globalThis.__failAdd = true;
  fireEvent.click(screen.getByText("Crear y seleccionar"));
  await waitFor(() => screen.getByRole("dialog"));
  await waitFor(() => assert.match(screen.getByRole("dialog").textContent, /boom/));
});
test("sin permiso para crear productos no ofrece el botón", async () => {
  open(false);
  await waitFor(() => screen.getByText(/no tienes permiso para crear productos/));
  assert.equal(screen.queryByText("+ Crear producto en Tienda"), null);
});
