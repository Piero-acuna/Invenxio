import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import CostLotsList from "../../src/components/shared/CostLotsList.jsx";
afterEach(() => { cleanup(); delete globalThis.__svc; });

test("lista lotes con remanente, variación y cambio de precio; lote agotado atenuado", async () => {
  globalThis.__svc = { listPurchaseLots: async () => [
    { id: "a", receivedAt: "2026-11-10", supplierName: "Prov", qty: 50, remainingQty: 30, unitLabel: "unidad", unitCost: 2, prevUnitCost: 1.5, priceBefore: 4, priceAfter: 5 },
    { id: "b", receivedAt: "2026-10-01", supplierName: "Prov", qty: 50, remainingQty: 0, unitLabel: "unidad", unitCost: 1.5, prevUnitCost: 1, priceBefore: 4, priceAfter: 4 },
  ] };
  render(<CostLotsList companyId="c" catalog="inventario" productId="p" refreshKey={1} />);
  await waitFor(() => screen.getByText(/Quedan 30 de 50/));
  assert.ok(screen.getByText(/33\.3%/));                 // 1.5 → 2
  assert.ok(screen.getByText(/Precio S\/ 4\.00 → S\/ 5\.00/));
  assert.ok(screen.getByText(/Quedan 0 de 50/).closest("div.rounded-lg").className.includes("opacity-50"));
});
test("sin lotes muestra el mensaje vacío; con error no rompe", async () => {
  globalThis.__svc = { listPurchaseLots: async () => [] };
  render(<CostLotsList companyId="c" catalog="almacen" productId="p" />);
  await waitFor(() => screen.getByText(/Sin lotes de compra/));
  cleanup();
  globalThis.__svc = { listPurchaseLots: async () => { throw new Error("x"); } };
  render(<CostLotsList companyId="c" catalog="almacen" productId="p" />);
  await waitFor(() => screen.getByText(/No se pudieron cargar/));
});
