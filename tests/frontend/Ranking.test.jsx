import "./setup.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import SalesRankingPanel from "../../src/components/dashboard/SalesRankingPanel.jsx";
import { buildRankings, presetRange } from "../../src/utils/salesRanking.js";
afterEach(cleanup);

const rows = [
  { key: "V1", name: "Volt Maca", sku: "V1", qty: 24, total: 120 },
  { key: "T1", name: "Tuco Sibarita", sku: "T1", qty: 12, total: 36 },
  { key: "Y1", name: "Yogurt", sku: "Y1", qty: 2, total: 8 },
];
const products = [
  { id: "p1", name: "Volt Maca", sku: "V1", price: 5, category: "Bebidas", brand: "Volt", minStock: 4, presentations: [{ id: "a", name: "Unidad", multiplier: 1, price: 5, barcode: "B" }, { id: "b", name: "Pack", multiplier: 6, price: 27, barcode: "C" }] },
  { id: "p2", name: "Tuco Sibarita", sku: "T1", price: 3, minStock: 2 },
  { id: "p3", name: "Yogurt", sku: "Y1", price: 4, minStock: 1 },
  { id: "p4", name: "Producto Muerto", sku: "M1", price: 9, minStock: 1 },
];
beforeEach(() => { globalThis.__rows = rows; globalThis.__calls.ranking.length = 0; globalThis.__calls.productUpdates.length = 0; globalThis.__failUpdate = false; });
const panel = (o = {}) => render(<SalesRankingPanel companyId="c" products={products} refreshKey={0} money={n => `S/ ${n}`} currencySymbol="S/" canEdit canViewMoney {...o} />);

test("presetRange: hoy / 7 días / 30 días / mes / todo (calendario local, inclusivo)", () => {
  const now = new Date(2026, 9, 22, 15, 0);
  assert.deepEqual(presetRange("today", now), { from: "2026-10-22", to: "2026-10-22" });
  assert.deepEqual(presetRange("7d", now), { from: "2026-10-16", to: "2026-10-22" });
  assert.deepEqual(presetRange("30d", now), { from: "2026-09-23", to: "2026-10-22" });
  assert.deepEqual(presetRange("month", now), { from: "2026-10-01", to: "2026-10-22" });
  assert.deepEqual(presetRange("all", now), { from: null, to: null });
  assert.deepEqual(presetRange("7d", new Date(2026, 0, 3)), { from: "2025-12-28", to: "2026-01-03" }); // cruza año
});
test("buildRankings: más = top; menos = resto ascendente sin repetir; con ceros incluye catálogo sin ventas", () => {
  const a = buildRankings(rows, products, { includeZero: false, limit: 2 });
  assert.deepEqual(a.most.map(r => r.key), ["V1", "T1"]); assert.deepEqual(a.least.map(r => r.key), ["Y1"]);
  const b = buildRankings(rows, products, { includeZero: true, limit: 7 });
  assert.deepEqual(b.most.map(r => r.key), ["V1", "T1", "Y1"]); assert.deepEqual(b.least.map(r => r.key), ["M1"]);
  assert.equal(buildRankings([], products, { includeZero: false, limit: 7 }).most.length, 0);
});
test("muestra más vendidos, consulta 'Todo' al inicio y respeta permiso de montos", async () => {
  panel({ canViewMoney: false });
  await waitFor(() => assert.ok(screen.getByText("Volt Maca")));
  assert.deepEqual(globalThis.__calls.ranking[0], { from: null, to: null });
  assert.equal(screen.queryByText(/S\/ 120/), null);
});
test("con permiso de montos muestra total vendido", async () => {
  panel(); await waitFor(() => assert.ok(screen.getByText(/S\/ 120/)));
});
test("botón Hoy y rango propio llaman al servidor con las fechas correctas", async () => {
  panel(); await waitFor(() => screen.getByText("Volt Maca"));
  fireEvent.click(screen.getByText("Hoy"));
  await waitFor(() => { const c = globalThis.__calls.ranking.at(-1); assert.equal(c.from, c.to); assert.match(c.from, /^\d{4}-\d{2}-\d{2}$/); });
  fireEvent.click(screen.getByText("Rango"));
  fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-10-01" } });
  fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "2026-10-15" } });
  await waitFor(() => assert.deepEqual(globalThis.__calls.ranking.at(-1), { from: "2026-10-01", to: "2026-10-15" }));
});
test("rango invertido avisa y no consulta fechas inválidas del usuario", async () => {
  panel(); fireEvent.click(screen.getByText("Rango"));
  fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-10-20" } });
  fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "2026-10-10" } });
  // el input 'Hasta' tiene min=Desde, pero jsdom no lo impide: la UI debe avisar
  await waitFor(() => assert.ok(screen.getByText(/posterior a "Hasta"/)));
  assert.ok(!globalThis.__calls.ranking.some(c => c.from === "2026-10-20" && c.to === "2026-10-10"));
});
test("sin ventas en el período → mensaje; 'Incluir sin ventas' muestra productos sin ventas", async () => {
  globalThis.__rows = []; panel();
  await waitFor(() => assert.ok(screen.getByText("No hay ventas en este período.")));
  fireEvent.click(screen.getByLabelText("Incluir sin ventas"));
  await waitFor(() => assert.ok(screen.getAllByText("Producto Muerto").length >= 1));
});
test("EDICIÓN: nada se guarda hasta confirmar; muestra antes→después; guarda precio base + presentaciones", async () => {
  panel(); await waitFor(() => screen.getByText("Volt Maca"));
  fireEvent.click(screen.getByLabelText("Editar Volt Maca"));
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Volt Maca Plus" } });
  fireEvent.change(screen.getByLabelText("Precio de venta"), { target: { value: "5.5" } });
  fireEvent.keyDown(screen.getByLabelText("Nombre"), { key: "Enter" });
  assert.equal(globalThis.__calls.productUpdates.length, 0);
  fireEvent.click(screen.getByText("Revisar cambios"));
  assert.ok(screen.getByText(/Nada se guarda hasta que confirmes/));
  assert.ok(screen.getByText("Volt Maca Plus")); assert.ok(screen.getByText("S/ 5.50"));
  assert.equal(globalThis.__calls.productUpdates.length, 0);
  fireEvent.click(screen.getByText("Volver"));              // volver conserva lo escrito
  assert.equal(screen.getByLabelText("Nombre").value, "Volt Maca Plus");
  fireEvent.click(screen.getByText("Revisar cambios")); fireEvent.click(screen.getByText("Confirmar y guardar"));
  await waitFor(() => assert.equal(globalThis.__calls.productUpdates.length, 1));
  const { id, data } = globalThis.__calls.productUpdates[0];
  assert.equal(id, "p1"); assert.equal(data.name, "Volt Maca Plus"); assert.equal(data.price, 5.5);
  assert.deepEqual(data.presentations.map(p => p.price), [5.5, 27]);       // solo la base cambia
  assert.equal("category" in data, false);                                  // solo lo modificado
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
});
test("EDICIÓN: sin cambios no deja continuar; nombre vacío y precio negativo se rechazan", async () => {
  panel(); await waitFor(() => screen.getByText("Tuco Sibarita")); fireEvent.click(screen.getByLabelText("Editar Tuco Sibarita"));
  fireEvent.click(screen.getByText("Revisar cambios")); assert.ok(screen.getByText("No hay cambios para guardar."));
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "  " } });
  fireEvent.click(screen.getByText("Revisar cambios")); assert.ok(screen.getByText(/nombre no puede quedar vacío/));
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Tuco" } });
  fireEvent.change(screen.getByLabelText("Precio de venta"), { target: { value: "-1" } });
  fireEvent.click(screen.getByText("Revisar cambios")); assert.ok(screen.getByText(/precio debe ser/));
  assert.equal(globalThis.__calls.productUpdates.length, 0);
});
test("EDICIÓN: si el servidor no actualizó (sin permiso) se muestra el error y NO se cierra", async () => {
  globalThis.__failUpdate = true; panel(); await waitFor(() => screen.getByText("Yogurt"));
  fireEvent.click(screen.getByLabelText("Editar Yogurt"));
  fireEvent.change(screen.getByLabelText("Marca"), { target: { value: "Gloria" } });
  fireEvent.click(screen.getByText("Revisar cambios")); fireEvent.click(screen.getByText("Confirmar y guardar"));
  await waitFor(() => assert.ok(screen.getByText(/no existe o no tienes permiso/)));
  assert.ok(screen.getByRole("dialog"));
});
test("sin permiso de edición no aparece el lápiz", async () => {
  panel({ canEdit: false }); await waitFor(() => screen.getByText("Volt Maca"));
  assert.equal(screen.queryByLabelText("Editar Volt Maca"), null);
});
