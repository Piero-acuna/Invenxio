// M-08: el comprobante de venta sale de lo que REGISTRÓ el servidor (no del carrito del navegador) y
// los importes se redondean a 2 decimales.
import "./setup.mjs";
import React from "react";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { buildSaleReceipt, round2, sumMoney } from "../../src/utils/saleReceipt.js";
import MovementsModule from "../../src/modules/MovementsModule.jsx";

test("round2 / sumMoney: sin deriva de coma flotante", () => {
  assert.equal(0.1 + 0.2, 0.30000000000000004);
  assert.equal(round2(0.1 + 0.2), 0.3);
  assert.equal(sumMoney([0.1, 0.2]), 0.3);
  assert.equal(sumMoney([19.99, 19.99, 19.99]), 59.97);
  assert.equal(round2("12.345"), 12.35);
});

test("buildSaleReceipt: línea por unidad y línea por presentación (pack) desde las filas del servidor", () => {
  const r = buildSaleReceipt([
    { product: "Galleta", description: "Vainilla", qty: 3, unitPrice: 1.5, total: 4.5, packMode: false, packQty: 0 },
    { product: "Gaseosa", description: "", qty: 12, unitPrice: 2.5, total: 30, packMode: true, packQty: 6, packName: "Pack x6" },
  ]);
  assert.deepEqual(r.items, [
    { name: "Galleta", description: "Vainilla", qty: 3, unitPrice: 1.5, total: 4.5 },
    { name: "Gaseosa — Pack x6", description: "", qty: 2, unitPrice: 15, total: 30 },
  ]);
  assert.equal(r.total, 34.5);
});

test("buildSaleReceipt: el total son céntimos exactos, no la suma flotante", () => {
  const r = buildSaleReceipt([
    { product: "A", qty: 1, unitPrice: 0.1, total: 0.1 },
    { product: "B", qty: 1, unitPrice: 0.2, total: 0.2 },
  ]);
  assert.equal(r.total, 0.3);
});

// ── Integración: MovementsModule ──────────────────────────────────────────────
const product = { id: "p1", name: "Galleta", sku: "G-1", stock: 50, status: "En Stock", unitType: "unidad", description: "", price: 10,
  presentations: [{ id: "u", name: "Unidad", multiplier: 1, price: 10 }] };

function mount() {
  globalThis.__auth = { companyCurrency: { currencySymbol: "S/", currencyCode: "PEN" } };
  globalThis.__receipts = [];
  const calls = { recordSale: [], fetched: [] };
  globalThis.__svc = {
    subscribeToCollection: (_c, _t, cb) => { queueMicrotask(() => cb([])); return () => {}; },
    recordSale: async (_cid, args) => { calls.recordSale.push(args); return ["t1"]; },
    getSaleTransactions: async (_cid, ids) => { calls.fetched.push(ids); return globalThis.__recorded; },
  };
  const utils = render(
    <MovementsModule companyId="c1" userName="Ana" canPurchase={false} canSell canViewFinance={false}
      billing={{ razonSocial: "Mi Tienda SAC", ruc: "20123456789" }} products={[product]} loadingProducts={false}
      warehouseMovements={[]} supplierSales={[]} />
  );
  return { ...utils, calls };
}

beforeEach(() => { globalThis.__recorded = []; });
afterEach(() => cleanup());

async function sellOne(utils) {
  fireEvent.change(screen.getByPlaceholderText(/Nombre, SKU o código/), { target: { value: "Galleta" } });
  fireEvent.click(await screen.findByText("S/ 10.00", { exact: false }));
  fireEvent.click(screen.getByRole("button", { name: /Confirmar Venta y Emitir Comprobante/ }));
  return utils;
}

test("el comprobante usa el precio y el total que registró el servidor, no el del carrito", async () => {
  // En el carrito la galleta cuesta 10.00, pero el servidor cobró el precio vigente: 12.50.
  globalThis.__recorded = [{ id: "t1", product: "Galleta", description: "", qty: 1, unitPrice: 12.5, total: 12.5, packMode: false, packQty: 0 }];
  const utils = mount();
  await sellOne(utils);
  await waitFor(() => assert.equal(globalThis.__receipts.length, 1));
  const [r] = globalThis.__receipts;
  assert.equal(r.total, 12.5);
  assert.deepEqual(r.items, [{ name: "Galleta", description: "", qty: 1, unitPrice: 12.5, total: 12.5 }]);
  assert.deepEqual(utils.calls.fetched, [["t1"]]);
});

test("si no se pueden leer las líneas registradas NO se imprime un comprobante con datos del carrito", async () => {
  globalThis.__recorded = [];   // el servidor no devolvió la fila (permiso, red…)
  const utils = mount();
  await sellOne(utils);
  await screen.findByText(/no se pudo generar el comprobante PDF/);
  assert.equal(globalThis.__receipts.length, 0);
  assert.equal(utils.calls.recordSale.length, 1, "la venta sí se guardó");
});
