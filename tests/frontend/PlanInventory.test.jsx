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
const mount = (n, plan) => render(
  <InventoryModule companyId="c1" userName="Ana" canCreate canEdit canDelete canViewFinance canManageWarehouse={false}
    products={Array.from({ length: n }, (_, i) => prod(i + 1))} loadingProducts={false} locations={[]} warehouseProducts={[]} expiryLots={[]} plan={plan} />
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
