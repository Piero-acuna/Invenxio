import "./setup.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import MovimientoTab from "../../src/components/warehouse/MovimientoTab.jsx";
import MapaTab from "../../src/components/warehouse/MapaTab.jsx";
import SupplierSaleTab from "../../src/components/suppliers/SupplierSaleTab.jsx";
import SupplierPurchaseTab from "../../src/components/suppliers/SupplierPurchaseTab.jsx";
afterEach(cleanup);
beforeEach(() => { const c = globalThis.__calls; c.mov = []; c.loc = []; c.locAdd = []; });

const locations = [{ id: "l1", name: "Zona A", code: "A1", type: "Zona" }, { id: "l2", name: "Zona B", code: "B1", type: "Zona" }];
const wp = [{ id: "w1", name: "Coca Cola", sku: "001", barcode: "775", packName: "Caja", packQty: 24, packsPerCase: 1, unitsPerPack: 24, unitType: "unidad" }];
const stock = { w1: [{ locationId: "l1", qty: 5 }] };

const mov = () => render(<MovimientoTab locations={locations} warehouseProducts={wp} storeProducts={[]} companyId="c" userName="u" stockByProduct={stock} expiryLots={[]} />);
async function fillTraslado() {
  fireEvent.change(screen.getByPlaceholderText(/Buscar por nombre, SKU/), { target: { value: "775" } });
  fireEvent.keyDown(screen.getByPlaceholderText(/Buscar por nombre, SKU/), { key: "Enter" });
  const [from] = screen.getAllByRole("combobox");
  fireEvent.change(from, { target: { value: "l1" } });
  await waitFor(() => assert.equal(screen.getAllByRole("combobox").length, 2));
  fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "l2" } });
  fireEvent.change(screen.getByPlaceholderText("Ej: 3"), { target: { value: "2" } });
}
test("Movimiento: Registrar Traslado pide confirmación; Cancelar NO registra", async () => {
  mov(); await fillTraslado();
  fireEvent.click(screen.getByText("Registrar Traslado"));
  const dlg = await screen.findByRole("alertdialog");
  assert.match(dlg.textContent, /Trasladar 2 Caja de "Coca Cola" desde Zona A hacia Zona B/);
  assert.equal(globalThis.__calls.mov.length, 0);
  fireEvent.click(screen.getByText("Cancelar"));
  await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
  assert.equal(globalThis.__calls.mov.length, 0);
});
test("Movimiento: Confirmar registra una sola vez", async () => {
  mov(); await fillTraslado();
  fireEvent.click(screen.getByText("Registrar Traslado")); await screen.findByRole("alertdialog");
  fireEvent.click(screen.getByText("Sí, trasladar"));
  await waitFor(() => assert.equal(globalThis.__calls.mov.length, 1));
  assert.equal(globalThis.__calls.mov[0].qty, 2); assert.equal(globalThis.__calls.mov[0].toLocationId, "l2");
  await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
});
test("Movimiento: con datos inválidos NO abre el diálogo y muestra el error", async () => {
  mov(); fireEvent.change(screen.getByPlaceholderText(/Buscar por nombre, SKU/), { target: { value: "775" } });
  fireEvent.keyDown(screen.getByPlaceholderText(/Buscar por nombre, SKU/), { key: "Enter" });
  fireEvent.change(screen.getByPlaceholderText("Ej: 3"), { target: { value: "1" } });
  fireEvent.click(screen.getByText("Registrar Traslado"));
  await waitFor(() => assert.ok(screen.getByText(/Selecciona la ubicación de origen/)));
  assert.equal(screen.queryByRole("alertdialog"), null);
});

const mapa = () => render(<MapaTab locations={locations} stockByLocation={{}} stockByProduct={{}} warehouseProducts={wp} canManage companyId="c" />);
test("Mapa: Guardar cambios de una ubicación pide confirmación; cancelar no guarda; confirmar guarda", async () => {
  mapa(); fireEvent.click(screen.getAllByLabelText("Editar ubicación")[0]);
  fireEvent.change(screen.getByDisplayValue("Zona A"), { target: { value: "Zona Norte" } });
  fireEvent.click(screen.getByText("Guardar cambios"));
  const dlg = await screen.findByRole("alertdialog");
  assert.match(dlg.textContent, /ubicación "Zona Norte"/);
  assert.equal(globalThis.__calls.loc.length, 0);
  fireEvent.click(within(dlg).getByText("Cancelar"));
  await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
  assert.equal(globalThis.__calls.loc.length, 0);
  fireEvent.click(screen.getByText("Guardar cambios")); await screen.findByRole("alertdialog");
  fireEvent.click(screen.getByText("Sí, guardar"));
  await waitFor(() => assert.equal(globalThis.__calls.loc.length, 1));
  assert.equal(globalThis.__calls.loc[0].d.name, "Zona Norte");
});
test("Mapa: nombre vacío no abre el diálogo", () => {
  mapa(); fireEvent.click(screen.getAllByLabelText("Editar ubicación")[0]);
  fireEvent.change(screen.getByDisplayValue("Zona A"), { target: { value: " " } });
  fireEvent.click(screen.getByText("Guardar cambios"));
  assert.ok(screen.getByText("El nombre es obligatorio.")); assert.equal(screen.queryByRole("alertdialog"), null);
});

const supBase = { suppliers: [], warehouseLocations: locations, stockByProduct: stock, supplierSales: [], loadingSS: false, totalSales: 0, pendingCnt: 0, deliveredCnt: 0, cancelledCnt: 0, canManageSuppliers: true, canViewFinance: true, onMarkDelivered() {}, onCancelSale() {}, onExport() {}, ssFiltered: [], ssFromStock: null, setSsForm() {}, ssSaving: false, ssSuccess: false, ssError: "" };
test("Venta a Proveedor: Registrar Venta pide confirmación con el total; solo confirmar envía", async () => {
  let calls = 0;
  render(<SupplierSaleTab {...supBase} onSubmit={async () => { calls++; }}
    ssForm={{ supplier: "Distribuidora Sol", product: wp[0], productSearch: "Coca Cola", locationId: "l1", qty: "2", unitPrice: "40", note: "", status: "Entregado" }} />);
  fireEvent.click(screen.getByText("Registrar Venta"));
  const dlg = await screen.findByRole("alertdialog");
  assert.match(dlg.textContent, /2 Caja de "Coca Cola" a Distribuidora Sol por S\/\s?80\.00/);
  assert.equal(calls, 0);
  fireEvent.click(within(dlg).getByText("Cancelar")); await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
  assert.equal(calls, 0);
  fireEvent.click(screen.getByText("Registrar Venta")); await screen.findByRole("alertdialog");
  fireEvent.click(screen.getByText("Sí, registrar venta"));
  await waitFor(() => assert.equal(calls, 1));
});
test("Venta a Proveedor: sin permiso de finanzas el diálogo no muestra montos", async () => {
  render(<SupplierSaleTab {...supBase} canViewFinance={false} onSubmit={async () => {}}
    ssForm={{ supplier: "X", product: wp[0], productSearch: "", locationId: "l1", qty: "2", unitPrice: "40", note: "", status: "Entregado" }} />);
  fireEvent.click(screen.getByText("Registrar Venta"));
  const dlg = await screen.findByRole("alertdialog"); assert.doesNotMatch(dlg.textContent, /S\//);
});
test("Compra a Proveedor: pide confirmación antes de registrar", async () => {
  let calls = 0;
  render(<SupplierPurchaseTab {...supBase} warehousePurchases={[]} pFiltered={[]} pMsg="" pError="" pSuccess={false} pSaving={false} setPForm={() => {}}
    pForm={{ supplier: "Distribuidora Sol", buyMode: "empaque", product: wp[0], productSearch: "", locationId: "l1", packCount: "3", unitCost: "30", note: "" }}
    onSubmit={async () => { calls++; }} />);
  fireEvent.click(screen.getByText(/Registrar Compra \(emite comprobante\)/));
  const dlg = await screen.findByRole("alertdialog");
  assert.match(dlg.textContent, /3 Caja de "Coca Cola" a Distribuidora Sol por S\/\s?90\.00/); assert.equal(calls, 0);
  fireEvent.click(screen.getByText("Sí, registrar compra")); await waitFor(() => assert.equal(calls, 1));
});

import ProductosTab from "../../src/components/warehouse/ProductosTab.jsx";
test("Mis Productos (Almacén): Guardar cambios pide confirmación; cancelar no guarda; confirmar guarda", async () => {
  const upd = globalThis.__calls.update; upd.length = 0;
  render(<ProductosTab warehouseProducts={wp} stockByProduct={{}} locations={[]} userName="u" companyId="c" expiryLots={[]} />);
  fireEvent.click(screen.getAllByLabelText("Editar producto")[0]);
  fireEvent.change(screen.getByDisplayValue("Coca Cola"), { target: { value: "Coca Cola Zero" } });
  fireEvent.click(screen.getByText("Guardar cambios"));
  const dlg = await screen.findByRole("alertdialog");
  assert.match(dlg.textContent, /"Coca Cola Zero"/); assert.equal(upd.length, 0);
  fireEvent.click(within(dlg).getByText("Cancelar")); await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
  assert.equal(upd.length, 0);
  fireEvent.click(screen.getByText("Guardar cambios")); await screen.findByRole("alertdialog");
  fireEvent.click(screen.getByText("Sí, guardar"));
  await waitFor(() => assert.equal(upd.length, 1)); assert.equal(upd[0].data.name, "Coca Cola Zero");
});
test("Mis Productos (Almacén): datos inválidos no abren el diálogo", async () => {
  render(<ProductosTab warehouseProducts={wp} stockByProduct={{}} locations={[]} userName="u" companyId="c" expiryLots={[]} />);
  fireEvent.click(screen.getAllByLabelText("Editar producto")[0]);
  fireEvent.change(screen.getByDisplayValue("Coca Cola"), { target: { value: " " } });
  fireEvent.click(screen.getByText("Guardar cambios"));
  assert.ok(screen.getByText("El nombre es obligatorio.")); assert.equal(screen.queryByRole("alertdialog"), null);
});

// ── Eliminar: ya no se usa window.confirm() nativo ──
test("Mapa: eliminar ubicación pide confirmación (sin confirm() nativo); cancelar no borra", async () => {
  let nativo = 0; globalThis.confirm = () => { nativo++; return true; };
  mapa(); fireEvent.click(screen.getAllByLabelText(/Eliminar ubicación/)[0]);
  const dlg = await screen.findByRole("alertdialog");
  assert.match(dlg.textContent, /Eliminar la ubicación "Zona A"/);
  fireEvent.click(within(dlg).getByText("Cancelar"));
  await waitFor(() => assert.equal(screen.queryByRole("alertdialog"), null));
  assert.equal(nativo, 0);
});
test("Mis Productos (Almacén): eliminar pide confirmación (sin confirm() nativo)", async () => {
  let nativo = 0; globalThis.confirm = () => { nativo++; return true; };
  render(<ProductosTab warehouseProducts={wp} stockByProduct={{}} locations={[]} userName="u" companyId="c" expiryLots={[]} />);
  fireEvent.click(screen.getAllByLabelText("Eliminar producto")[0]);
  const dlg = await screen.findByRole("alertdialog");
  assert.match(dlg.textContent, /Eliminar "Coca Cola" del catálogo de almacén/);
  fireEvent.click(within(dlg).getByText("Cancelar"));
  assert.equal(nativo, 0);
});
