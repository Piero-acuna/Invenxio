import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import MovimientoTab from "../../src/components/warehouse/MovimientoTab.jsx";
import ProductosTab from "../../src/components/warehouse/ProductosTab.jsx";
import RolePanel from "../../src/components/RolePanel.jsx";
afterEach(cleanup);

const wh = [
  { id: "w1", name: "Coca Cola 500ml", sku: "001", barcode: "7750182000011", packName: "Caja", packQty: 24, packsPerCase: 1, unitsPerPack: 24, unitPrice: 50, unitType: "unidad" },
  { id: "w2", name: "Arroz Extra", sku: "002", barcode: "INV000000123", packName: "Saco", packQty: 12, packsPerCase: 1, unitsPerPack: 12, unitPrice: 42, unitType: "unidad" },
  { id: "w3", name: "Sin código", sku: "003", barcode: null, packName: "Caja", packQty: 6, packsPerCase: 1, unitsPerPack: 6, unitType: "unidad" },
];
const store = [{ id: "s1", name: "Coca Cola 500ml", sku: "A1", barcode: "111", presentations: [{ barcode: "7750182000011" }, { barcode: "7750182000028" }], stock: 4 }];
const mov = () => render(<MovimientoTab locations={[{ id: "l1", name: "Zona A" }, { id: "l2", name: "Zona B" }]} warehouseProducts={wh} storeProducts={store} companyId="c" userName="u" stockByProduct={{}} expiryLots={[]} />);
const box = () => screen.getByPlaceholderText(/Buscar por nombre, SKU o escanear/);

test("Movimiento: lector USB (código exacto + Enter) selecciona el producto", { skip: "PENDIENTE: búsqueda/escaneo de código en Movimiento de almacén aún no implementado en la UI" }, async () => {
  mov(); fireEvent.change(box(), { target: { value: "7750182000011" } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await waitFor(() => assert.ok(screen.getAllByText("Coca Cola 500ml").length >= 1));
  assert.ok(screen.getByLabelText("Quitar producto seleccionado"));
  assert.ok(screen.getByText(/Stock total/));
});
test("Movimiento: código desconocido muestra aviso y no selecciona", { skip: "PENDIENTE: búsqueda/escaneo de código en Movimiento de almacén aún no implementado en la UI" }, async () => {
  mov(); fireEvent.change(box(), { target: { value: "999999" } }); fireEvent.keyDown(box(), { key: "Enter" });
  await waitFor(() => assert.ok(screen.getByText(/No hay ningún producto de almacén con el código "999999"/)));
  assert.equal(screen.queryByLabelText("Quitar producto seleccionado"), null);
});
test("Movimiento: búsqueda parcial por código de barras lista el producto con su código", { skip: "PENDIENTE: búsqueda/escaneo de código en Movimiento de almacén aún no implementado en la UI" }, async () => {
  mov(); fireEvent.change(box(), { target: { value: "INV0000" } });
  await waitFor(() => assert.ok(screen.getByText(/002 · INV000000123/)));
});
test("Movimiento: botón de cámara → lectura selecciona producto; producto sin código no estorba", { skip: "PENDIENTE: búsqueda/escaneo de código en Movimiento de almacén aún no implementado en la UI" }, async () => {
  mov(); globalThis.__nextScan = "INV000000123";
  fireEvent.click(screen.getByLabelText("Escanear código de barras del producto de almacén"));
  fireEvent.click(screen.getByText("simular-lectura"));
  await waitFor(() => assert.ok(screen.getByLabelText("Quitar producto seleccionado")));
  assert.equal(screen.queryByTestId("scanner"), null);
  assert.ok(screen.getAllByText("Arroz Extra").length >= 1);
});
test("Movimiento (Enviar a Tienda): escanear producto de almacén autoempareja tienda por código de presentación", { skip: "PENDIENTE: búsqueda/escaneo de código en Movimiento de almacén aún no implementado en la UI" }, async () => {
  mov(); fireEvent.click(screen.getByText(/Enviar a Tienda/));
  fireEvent.change(box(), { target: { value: "7750182000011" } }); fireEvent.keyDown(box(), { key: "Enter" });
  await waitFor(() => assert.ok(screen.getByText(/Stock tienda: 4/)));
});
test("Movimiento (Enviar a Tienda): cámara en el campo de tienda con código de la 2ª presentación", { skip: "PENDIENTE: búsqueda/escaneo de código en Movimiento de almacén aún no implementado en la UI" }, async () => {
  mov(); fireEvent.click(screen.getByText(/Enviar a Tienda/));
  globalThis.__nextScan = "7750182000028";
  fireEvent.click(screen.getByLabelText("Escanear código de barras del producto de tienda"));
  fireEvent.click(screen.getByText("simular-lectura"));
  await waitFor(() => assert.ok(screen.getByText(/Stock tienda: 4/)));
});

const prod = () => render(<ProductosTab warehouseProducts={wh} stockByProduct={{}} locations={[]} userName="u" companyId="c" expiryLots={[]} />);
test("Mis Productos: buscar por código de barras filtra", () => {
  prod(); fireEvent.change(screen.getByPlaceholderText(/código de barras/i), { target: { value: "7750182" } });
  assert.ok(screen.getByText("Coca Cola 500ml")); assert.equal(screen.queryByText("Arroz Extra"), null);
});
test("Mis Productos: al expandir se dibuja el código de barras", () => {
  prod(); fireEvent.click(screen.getByLabelText("Expandir Coca Cola 500ml"));
  assert.equal(screen.getByTestId("bc-display").textContent, "7750182000011");
});
test("Mis Productos: editar → escanear cámara rellena el campo y guarda barcode; duplicado se rechaza", async () => {
  prod(); globalThis.__calls.update.length = 0;
  fireEvent.click(screen.getAllByLabelText("Editar producto")[0]);
  const inp = screen.getByPlaceholderText(/Escribe, escanea o deja vacío/);
  assert.equal(inp.value, "7750182000011");
  // duplicado de OTRO producto → error, no guarda
  fireEvent.change(inp, { target: { value: "INV000000123" } });
  fireEvent.click(screen.getByText("Guardar cambios"));
  await waitFor(() => assert.ok(screen.getByText(/ya está asignado a otro producto/)));
  assert.equal(globalThis.__calls.update.length, 0);
  // cámara con código nuevo → guarda
  globalThis.__nextScan = "5901234123457";
  fireEvent.click(screen.getByLabelText("Escanear código de barras")); fireEvent.click(screen.getByText("simular-lectura"));
  assert.equal(screen.getByPlaceholderText(/Escribe, escanea/).value, "5901234123457");
  fireEvent.click(screen.getByText("Guardar cambios")); await screen.findByRole("alertdialog"); fireEvent.click(screen.getByText("Sí, guardar"));
  await waitFor(() => assert.equal(globalThis.__calls.update.length, 1));
  assert.equal(globalThis.__calls.update[0].data.barcode, "5901234123457");
});
test("Mis Productos: producto sin código → al guardar vacío se autogenera (INV#########)", async () => {
  prod(); globalThis.__calls.update.length = 0;
  fireEvent.click(screen.getAllByLabelText("Editar producto")[2]);
  fireEvent.click(screen.getByText("Guardar cambios")); await screen.findByRole("alertdialog"); fireEvent.click(screen.getByText("Sí, guardar"));
  await waitFor(() => assert.equal(globalThis.__calls.update.length, 1));
  assert.match(globalThis.__calls.update[0].data.barcode, /^INV\d{9}$/);
});

test("Panel → Soporte: muestra los 3 contactos con enlaces correctos", () => {
  render(<RolePanel userProfile={{ id: "u", role: "owner", name: "J", email: "j@x.com" }} companyName="Maya" canManage={false} employees={[]} />);
  fireEvent.click(screen.getByText("Panel")); fireEvent.click(screen.getByText("Soporte"));
  const hrefs = [...document.querySelectorAll("a")].map(a => a.getAttribute("href"));
  assert.ok(hrefs.some(h => h.startsWith("https://wa.me/51938431397")));
  assert.ok(hrefs.includes("mailto:acunaalesx29@gmail.com?subject=Soporte%20Invenxio"));
  assert.ok(hrefs.includes("https://instagram.com/piero_acu18"));
  assert.ok(screen.getByText("@piero_acu18")); assert.ok(screen.getByText("acunaalesx29@gmail.com"));
});
