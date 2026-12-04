// Límite de productos en tienda del plan Básico (200) en el módulo Inventario: aviso, botón y cupo de importación.
// Lo hace cumplir la base de datos (0058); aquí se prueba lo que ve el usuario antes de topar con el error.
import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import InventoryModule from "../../src/modules/InventoryModule.jsx";
import { planFor } from "../../src/config/plans.js";

afterEach(cleanup);
const prod = (n) => ({ id: `p${n}`, name: `Prod ${n}`, sku: String(n).padStart(3, "0"), stock: 5, minStock: 1, price: 1, cost: 0, category: "", presentations: [] });
const mount = (n, plan, expiryLots = []) => render(
  <InventoryModule companyId="c1" userName="Ana" canCreate canEdit canDelete canViewFinance canManageWarehouse={false}
    products={Array.from({ length: n }, (_, i) => prod(i + 1))} loadingProducts={false} locations={[]} warehouseProducts={[]} expiryLots={expiryLots} plan={plan} />
);
const addBtn = () => screen.getByRole("button", { name: /Producto$/ });

test("Básico con 150 productos: sin aviso y puede agregar", () => {
  mount(150, planFor("basico"));
  assert.equal(screen.queryByTestId("product-limit-note"), null);
  assert.equal(addBtn().disabled, false);
});

test("Básico con 190 productos: avisa cuántos le quedan y todavía puede agregar", () => {
  mount(190, planFor("basico"));
  assert.match(screen.getByTestId("product-limit-note").textContent, /te quedan 10/);
  assert.equal(addBtn().disabled, false);
});

test("Básico con 200 productos: no puede agregar y el aviso apunta al plan Completo", () => {
  mount(200, planFor("basico"));
  assert.match(screen.getByTestId("product-limit-note").textContent, /200 de 200.*plan Completo/);
  assert.equal(addBtn().disabled, true);
});

test("cliente que ya tenía más de 200: conserva todo, pero no agrega", () => {
  mount(230, planFor("basico"));
  assert.match(screen.getByTestId("product-limit-note").textContent, /230 de 200/);
  assert.equal(addBtn().disabled, true);
});

test("Completo: ilimitado, nunca hay aviso ni bloqueo", () => {
  mount(500, planFor("completo"));
  assert.equal(screen.queryByTestId("product-limit-note"), null);
  assert.equal(addBtn().disabled, false);
});

test("sin `plan` rige el plan por defecto (Completo)", () => {
  mount(300, undefined);
  assert.equal(addBtn().disabled, false);
});

test("Básico al tope: la ventana de Importar sigue abriendo (el rechazo por fila lo cubre la prueba de cupo)", () => {
  mount(200, planFor("basico"));
  fireEvent.click(screen.getByRole("button", { name: /Importar.*Inventario/ }));
  assert.ok(screen.getByText(/Importar productos a Inventario desde Excel/));
});

// ── Límite de productos de Almacén (Completo: 300) ───────────────────────────
const wh = (n) => Array.from({ length: n }, (_, i) => ({ id: `w${i}`, name: `W${i}`, sku: `W${i}`, packQty: 1, unitType: "unidad" }));
const mountWh = (n) => render(
  <InventoryModule companyId="c1" userName="Ana" canCreate canEdit canDelete canViewFinance canManageWarehouse
    products={[]} loadingProducts={false} locations={[{ id: "l1", name: "A", type: "Zona" }]} warehouseProducts={wh(n)} expiryLots={[]} plan={planFor("completo")} />
);
test("Completo con 250 productos de Almacén: sin aviso", () => {
  mountWh(250);
  assert.equal(screen.queryByTestId("warehouse-limit-note"), null);
});
test("Completo con 290: avisa cuántos le quedan", () => {
  mountWh(290);
  assert.match(screen.getByTestId("warehouse-limit-note").textContent, /te quedan 10/);
});
test("Completo con 300 en el Almacén: no se puede elegir destino Almacén y el aviso lo explica", () => {
  mountWh(300);
  assert.match(screen.getByTestId("warehouse-limit-note").textContent, /300 de 300 productos en el Almacén/);
  fireEvent.click(addBtn());
  assert.equal(screen.getByRole("button", { name: /📦 Almacén/ }).disabled, true);
});
test("Completo con 299: todavía se puede elegir Almacén", () => {
  mountWh(299);
  fireEvent.click(addBtn());
  assert.equal(screen.getByRole("button", { name: /📦 Almacén/ }).disabled, false);
});

// ── Avisos de vencimiento: solo en Completo ──────────────────────────────────
const dayStr = (offset) => { const d = new Date(Date.now() + offset * 864e5); return d.toISOString().slice(0, 10); };
const lot = (productId, offset) => ({ id: `l-${productId}`, productId, catalog: "inventario", expiryDate: dayStr(offset), entryDate: "", qty: 1 });

test("Completo: la tabla muestra el aviso de vencimiento", () => {
  mount(2, planFor("completo"), [lot("p1", -3), lot("p2", 2)]);
  assert.ok(screen.getByText(/Vencido hace/));
  assert.ok(screen.getByText(/Vence en 2d/));
});

test("Básico: no hay avisos de vencimiento en ningún lado de Inventario, ni en el detalle del producto", () => {
  mount(2, planFor("basico"), [lot("p1", -3), lot("p2", 2)]);
  assert.equal(screen.queryByText(/Vencido hace|Vence en|Vence hoy|Vence mañana/), null);
  fireEvent.click(screen.getByText("Prod 1"));
  assert.ok(screen.getByText("Fechas de caducidad"), "la fecha sigue visible como dato");
  assert.equal(screen.queryByText(/Vencido hace|Vence en|Vence hoy|Vence mañana/), null);
});

test("Básico: stock bajo y agotado siguen visibles", () => {
  render(
    <InventoryModule companyId="c1" userName="Ana" canCreate canEdit canDelete canViewFinance canManageWarehouse={false}
      products={[{ ...prod(1), stock: 0, status: "Agotado" }, { ...prod(2), stock: 1, minStock: 3, status: "Stock Bajo" }]}
      loadingProducts={false} locations={[]} warehouseProducts={[]} expiryLots={[]} plan={planFor("basico")} />
  );
  const rows = screen.getAllByRole("row");
  assert.ok(rows.some((r) => /Prod 1/.test(r.textContent) && /Agotado/.test(r.textContent)));
  assert.ok(rows.some((r) => /Prod 2/.test(r.textContent) && /Stock Bajo/.test(r.textContent)));
});
