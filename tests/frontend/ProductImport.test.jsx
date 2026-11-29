// L-07: la importación de Excel salió de InventoryModule.jsx a src/modules/inventory/productImport.js.
// Estas pruebas fijan su comportamiento (validación fila por fila y alta de cada fila) sin montar el componente.
import "./setup.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  PRODUCT_IMPORT_HEADERS, PRODUCT_IMPORT_EXAMPLE, WAREHOUSE_IMPORT_HEADERS, WAREHOUSE_IMPORT_EXAMPLE,
  parseProductImportRows, importInventoryRow, parseWarehouseProductImportRows, importWarehouseRow,
} from "../../src/modules/inventory/productImport.js";

beforeEach(() => { globalThis.__calls.imp = []; });
const row = (o = {}) => ({ "Nombre": "Galleta", "Precio de Venta": 2.5, ...o });
const inv = (rows, products = [], nextSku = "001") => parseProductImportRows(rows, { products, nextSku });

test("las plantillas de ejemplo traen exactamente las columnas de los encabezados", () => {
  for (const ex of PRODUCT_IMPORT_EXAMPLE) assert.deepEqual(Object.keys(ex), PRODUCT_IMPORT_HEADERS);
  for (const ex of WAREHOUSE_IMPORT_EXAMPLE) assert.deepEqual(Object.keys(ex), WAREHOUSE_IMPORT_HEADERS);
});

test("las filas de ejemplo de la plantilla de Inventario son válidas", () => {
  const res = inv(PRODUCT_IMPORT_EXAMPLE);
  assert.deepEqual(res.map(r => r.ok), [true, true, true], JSON.stringify(res.filter(r => !r.ok)));
  // 10 sueltas + 3 packs (×6) + 5 cajas (×24) = 148
  assert.equal(res[0].values.stock, 148);
});

test("Inventario: falta nombre / precio inválido → error de fila", () => {
  const [a, b, c] = inv([row({ Nombre: "" }), row({ "Precio de Venta": "" }), row({ "Precio de Venta": "abc" })]);
  assert.equal(a.ok, false); assert.match(a.error, /nombre/i);
  assert.equal(b.ok, false); assert.match(b.error, /Precio de Venta/);
  assert.equal(c.ok, false);
});

test("Inventario: SKU autogenerado continúa la numeración y salta los ya usados (existentes, explícitos y del mismo archivo)", () => {
  const res = inv([row(), row({ "SKU / Código": "003" }), row(), row()], [{ sku: "002" }], "001");
  assert.deepEqual(res.map(r => r.values?.sku), ["001", "003", "004", "005"]);
});

test("Inventario: SKU repetido (con el inventario o dentro del archivo) → error", () => {
  const res = inv([row({ "SKU / Código": "A1" }), row({ "SKU / Código": "a1" }), row({ "SKU / Código": "B2" })], [{ sku: "b2" }]);
  assert.deepEqual(res.map(r => r.ok), [true, false, false]);
  assert.match(res[1].error, /ya existe/);
});

test("Inventario: presentación incompleta o stock suelto sin presentación → error; completa → suma stock", () => {
  const [half, orphanStock, ok] = inv([
    row({ "Nombre Presentación 2": "Pack" }),
    row({ "Stock Inicial Presentación 2": 4 }),
    row({ "Stock Inicial (Unidad)": 10, "Nombre Presentación 2": "Pack", "Multiplicador Presentación 2": 6, "Stock Inicial Presentación 2": 3 }),
  ]);
  assert.equal(half.ok, false); assert.match(half.error, /nombre y el multiplicador/);
  assert.equal(orphanStock.ok, false); assert.match(orphanStock.error, /stock inicial/i);
  assert.equal(ok.ok, true); assert.equal(ok.values.stock, 28);
  assert.equal(ok.values.presentations.length, 2);
  assert.equal(ok.values.presentations[1].price, 15, "sin precio propio = unitario × multiplicador");
});

test("Inventario: 'Peso' → unitType peso (Kg); fecha ilegible → error de fila", () => {
  const [peso, badDate] = inv([row({ "Tipo (Unidad/Peso)": "Peso" }), row({ "Fecha de Vencimiento": "mañana" })]);
  assert.equal(peso.values.unitType, "peso"); assert.equal(peso.values.presentations[0].name, "Kg");
  assert.equal(badDate.ok, false); assert.match(badDate.error, /Fecha de Vencimiento/);
});

test("importInventoryRow: crea el producto con stock 0 y aplica el stock aparte (Compra si hay costo, Ajuste + si no)", async () => {
  const [withCost] = inv([row({ "Stock Inicial (Unidad)": 5, Costo: 1.2, "Fecha de Vencimiento": "2027-01-31" })]);
  await importInventoryRow("c1", "Ana", withCost.values);
  const fns = globalThis.__calls.imp.map(c => c.fn);
  assert.deepEqual(fns, ["recordPurchase", "addExpiryLot"]);
  assert.equal(globalThis.__calls.added.at(-1).stock, 0);
  assert.equal(globalThis.__calls.imp[0].d.userName, "Ana");
  assert.equal(globalThis.__calls.imp[1].d.catalog, "inventario");

  globalThis.__calls.imp = [];
  const [noCost] = inv([row({ "Stock Inicial (Unidad)": 5 })]);
  await importInventoryRow("c1", "Ana", noCost.values);
  assert.deepEqual(globalThis.__calls.imp.map(c => c.fn), ["adjustProductStock"]);
  assert.equal(globalThis.__calls.imp[0].d2.user, "Ana");
});

const wh = (rows, o = {}) => parseWarehouseProductImportRows(rows, {
  warehouseProducts: o.warehouseProducts || [], nextWhSku: o.nextWhSku || "001", locations: o.locations || [{ id: "L1", name: "Pasillo 1" }],
});
const whRow = (o = {}) => ({ "Nombre": "Arroz", "Unidades por Empaque": 24, "Precio de cada Empaque": 60, "Cantidad de Empaques": 2, "Ubicación": "pasillo 1", ...o });

test("Almacén: ubicación por NOMBRE (sin distinguir mayúsculas); ubicación inexistente → error", () => {
  const [ok, bad] = wh([whRow(), whRow({ "Ubicación": "Nube" })]);
  assert.equal(ok.ok, true, JSON.stringify(ok)); assert.equal(ok.values.locationId, "L1");
  assert.equal(bad.ok, false);
});

test("Almacén: código de barras repetido (con el almacén o dentro del archivo) → error; Packs × Unidades reemplaza al total", () => {
  const res = wh([whRow({ "Código de Barras": "775" }), whRow({ "Código de Barras": "775" }), whRow({ "Código de Barras": "999" }),
                  whRow({ "Packs por Caja": 4, "Unidades por Pack": 6 })], { warehouseProducts: [{ barcode: "999" }] });
  assert.deepEqual(res.map(r => r.ok), [true, false, false, true]);
  assert.equal(res[3].values.packQty, 24);
});

test("importWarehouseRow: producto + Compra (si hay precio) o entrada (si no) + lote de caducidad", async () => {
  const [a] = wh([whRow({ "Fecha de Vencimiento": "2027-05-01" })]);
  await importWarehouseRow("c1", "Ana", a.values);
  assert.deepEqual(globalThis.__calls.imp.map(c => c.fn), ["addWarehouseProduct", "recordWarehousePurchase", "addExpiryLot"]);
  assert.equal(globalThis.__calls.imp[2].d.catalog, "almacen");
  globalThis.__calls.imp = []; globalThis.__calls.mov.length = 0;
  const [b] = wh([whRow({ "Precio de cada Empaque": "" })]);
  await importWarehouseRow("c1", "Ana", b.values);
  assert.deepEqual(globalThis.__calls.imp.map(c => c.fn), ["addWarehouseProduct"]);
  assert.equal(globalThis.__calls.mov.at(-1).type, "entrada");
});
