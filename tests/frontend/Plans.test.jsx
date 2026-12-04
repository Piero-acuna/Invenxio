// Planes Básico / Completo en la interfaz: selector de plan, pago (el plan viaja al servidor, que fija el monto),
// Panel (plan actual, empleados), límite de ubicaciones, importación con tope de productos y textos legales.
// Los límites reales los hace cumplir la base de datos (0058); aquí se prueba lo que ve y envía el usuario.
import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import PlanPicker from "../../src/components/PlanPicker.jsx";
import PaywallScreen from "../../src/components/PaywallScreen.jsx";
import RolePanelPage from "../../src/components/RolePanel.jsx";
import MapaTab from "../../src/components/warehouse/MapaTab.jsx";
import PlanLock from "../../src/components/PlanLock.jsx";
import TermsPage from "../../src/components/legal/TermsPage.jsx";
import { parseProductImportRows } from "../../src/modules/inventory/productImport.js";
import { planFor } from "../../src/config/plans.js";

afterEach(() => { cleanup(); delete window.Culqi; delete globalThis.fetch; });

// ── Selector ─────────────────────────────────────────────────────────────────
test("PlanPicker muestra los dos planes con precio y límites, y marca 'Tu plan'", () => {
  render(<PlanPicker value="completo" onChange={() => {}} currentTier="basico" />);
  const radios = screen.getAllByRole("radio");
  assert.equal(radios.length, 2);
  assert.match(radios[0].textContent, /Básico/); assert.match(radios[0].textContent, /62\.99/); assert.match(radios[0].textContent, /Hasta 200 productos/);
  assert.match(radios[0].textContent, /Tu plan/);
  assert.match(radios[1].textContent, /Completo/); assert.match(radios[1].textContent, /75\.99/); assert.match(radios[1].textContent, /3 ubicaciones/);
  assert.doesNotMatch(radios[1].textContent, /Tu plan/);
  assert.equal(radios[1].getAttribute("aria-checked"), "true");
  assert.equal(radios[0].getAttribute("aria-checked"), "false");
});

test("PlanPicker avisa del plan elegido", () => {
  const got = [];
  render(<PlanPicker value="completo" onChange={(id) => got.push(id)} />);
  fireEvent.click(screen.getByRole("radio", { name: /Básico/ }));
  assert.deepEqual(got, ["basico"]);
});

// ── Pago ─────────────────────────────────────────────────────────────────────
function fakeCulqi() {
  const c = { calls: {}, settings(s) { c.calls.settings = s; }, options() {}, open() { c.calls.opened = true; } };
  window.Culqi = c;
  return c;
}
const payButton = () => screen.getByRole("button", { name: /Pagar S\// });

test("el pago arranca en el plan Completo, y el botón y el monto de Culqi siguen al plan elegido", async () => {
  const culqi = fakeCulqi();
  render(<PaywallScreen embedded isOwner companyId="c1" companyName="Maya" getIdToken={async () => "jwt"} />);
  assert.match(payButton().textContent, /75\.99.*Completo/);
  fireEvent.click(screen.getByRole("radio", { name: /Básico/ }));
  assert.match(payButton().textContent, /62\.99.*Básico/);
  fireEvent.click(payButton());
  await waitFor(() => assert.ok(culqi.calls.opened));
  assert.equal(culqi.calls.settings.amount, 6299);
});

test("el plan elegido viaja en la petición de cobro (el servidor decide el monto)", async () => {
  fakeCulqi();
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }), json: async () => ({ ok: true }) }; };
  render(<PaywallScreen embedded isOwner companyId="c1" companyName="Maya" getIdToken={async () => "jwt"} />);
  fireEvent.click(screen.getByRole("radio", { name: /Básico/ }));
  fireEvent.click(payButton());
  await waitFor(() => assert.equal(typeof window.culqi, "function"));
  window.Culqi.token = { id: "tkn_1" };
  window.culqi();
  await waitFor(() => assert.equal(sent.length, 1));
  assert.equal(sent[0].url, "/api/culqi-charge");
  assert.deepEqual(sent[0].body, { token: "tkn_1", companyId: "c1", plan: "basico" });
});

test("si el servidor rechaza el cambio de plan (409) se muestra su mensaje", async () => {
  fakeCulqi();
  const msg = "No puedes pasar al plan Básico: tienes 250 productos y el máximo es 200.";
  globalThis.fetch = async () => ({ ok: false, status: 409, text: async () => JSON.stringify({ ok: false, error: msg }), json: async () => ({ ok: false, error: msg }) });
  render(<PaywallScreen embedded isOwner companyId="c1" companyName="Maya" getIdToken={async () => "jwt"} currentTier="completo" />);
  fireEvent.click(screen.getByRole("radio", { name: /Básico/ }));
  fireEvent.click(payButton());
  await waitFor(() => assert.equal(typeof window.culqi, "function"));
  window.Culqi.token = { id: "tkn_2" };
  window.culqi();
  await waitFor(() => assert.ok(screen.getByText(msg)));
});

test("la pantalla de bloqueo arranca en el plan que ya tiene la empresa", () => {
  render(<PaywallScreen isOwner companyId="c1" companyName="Maya" getIdToken={async () => "jwt"} reason="expired" currentTier="basico" />);
  assert.equal(screen.getByRole("radio", { name: /Básico/ }).getAttribute("aria-checked"), "true");
  assert.match(payButton().textContent, /62\.99/);
});

test("al elegir otro plan que el actual, se avisa que los días restantes se convierten", () => {
  render(<PaywallScreen embedded isOwner companyId="c1" companyName="Maya" getIdToken={async () => "jwt"} currentTier="basico" />);
  assert.equal(screen.queryByRole("note"), null, "mismo plan: sin aviso");
  fireEvent.click(screen.getByRole("radio", { name: /Completo/ }));
  assert.match(screen.getByRole("note").textContent, /se convierten al precio del plan Completo/);
});

test("un empleado no ve el selector ni el botón de pago", () => {
  render(<PaywallScreen isOwner={false} companyId="c1" companyName="Maya" getIdToken={async () => "jwt"} reason="expired" />);
  assert.equal(screen.queryAllByRole("radio").length, 0);
  assert.equal(screen.queryByRole("button", { name: /Pagar S\// }), null);
});

// ── Panel ────────────────────────────────────────────────────────────────────
const owner = { id: "o", role: "owner", name: "Dueña", email: "d@x.com" };
const emp = (n, active = true) => ({ uid: `e${n}`, role: "empleado", name: `Emp ${n}`, email: `e${n}@x.com`, active, permissions: {} });
const panel = ({ plan, employees = [], subscription = { status: "active", tier: plan?.id, paidUntil: new Date(Date.now() + 864e5 * 10).toISOString() } }) =>
  render(<RolePanelPage userProfile={owner} companyName="Maya" canManage employees={employees} employeesLoading={false}
    subscription={subscription} plan={plan} isBlocked={false} trialDaysLeft={null} companyId="c1" getIdToken={async () => "jwt"} />);
const openTeam = () => fireEvent.click(screen.getByText("Equipo"));
const registerBtn = () => screen.getByRole("button", { name: /Registrar Empleado/ });

test("Mis Datos muestra el plan actual y su precio", () => {
  panel({ plan: planFor("basico") });
  assert.match(screen.getByTestId("current-plan").textContent, /Básico.*62\.99/);
});

test("Básico sin empleados: deja registrar el primero (Dueño + 1)", () => {
  panel({ plan: planFor("basico") });
  openTeam();
  assert.equal(screen.queryByRole("note"), null);
  assert.equal(registerBtn().disabled, false);
});

test("Básico con 1 empleado activo: límite alcanzado, sugiere el plan Completo y no deja registrar", () => {
  panel({ plan: planFor("basico"), employees: [emp(1)] });
  openTeam();
  const note = screen.getByRole("note").textContent;
  assert.match(note, /límite del plan Básico: 1 empleado activo/);
  assert.match(note, /plan Completo \(hasta 4 empleados\)/);
  assert.equal(registerBtn().disabled, true);
});

test("Básico: un empleado desactivado no ocupa el lugar", () => {
  panel({ plan: planFor("basico"), employees: [emp(1, false)] });
  openTeam();
  assert.equal(registerBtn().disabled, false);
});

test("el selector de plan muestra los usuarios de cada plan", () => {
  render(<PlanPicker value="basico" onChange={() => {}} />);
  const [basico, completo] = screen.getAllByRole("radio");
  assert.match(basico.textContent, /2 usuarios \(Dueño \+ 1 empleado\)/);
  assert.match(completo.textContent, /5 usuarios \(Dueño \+ 4 empleados\)/);
});

test("Completo con 4 empleados activos: límite alcanzado, no deja registrar el quinto", () => {
  panel({ plan: planFor("completo"), employees: [1, 2, 3, 4].map((n) => emp(n)) });
  openTeam();
  assert.match(screen.getByRole("note").textContent, /límite del plan Completo: 4 empleados/);
  assert.equal(registerBtn().disabled, true);
});

test("Completo: los desactivados no cuentan y el Dueño de la lista tampoco", () => {
  panel({ plan: planFor("completo"), employees: [{ ...owner, uid: "o" }, emp(1), emp(2), emp(3), emp(4, false)] });
  openTeam();
  assert.equal(screen.queryByRole("note"), null);
  assert.equal(registerBtn().disabled, false);
});

test("Completo con 3 empleados activos todavía deja registrar", () => {
  panel({ plan: planFor("completo"), employees: [1, 2, 3].map((n) => emp(n)) });
  openTeam();
  assert.equal(registerBtn().disabled, false);
});

// ── Ubicaciones de Almacén ───────────────────────────────────────────────────
const loc = (n) => ({ id: `l${n}`, name: `Zona ${n}`, type: "Zona", code: `Z${n}` });
const mapa = (n, plan = planFor("completo")) =>
  render(<MapaTab locations={Array.from({ length: n }, (_, i) => loc(i + 1))} stockByLocation={{}} stockByProduct={{}} warehouseProducts={[]} canManage companyId="c1" plan={plan} />);

test("Completo: con 2 ubicaciones se puede crear otra", () => {
  mapa(2);
  assert.equal(screen.getByRole("button", { name: /Nueva Ubicación/ }).disabled, false);
  assert.equal(screen.queryByTestId("location-limit-note"), null);
});

test("Completo: con 3 ubicaciones no se crea otra, pero el aviso lo explica", () => {
  mapa(3);
  assert.equal(screen.getByRole("button", { name: /Nueva Ubicación/ }).disabled, true);
  assert.match(screen.getByTestId("location-limit-note").textContent, /hasta 3 ubicaciones/);
});

test("quien ya tenía más de 3 ubicaciones las conserva a la vista", () => {
  mapa(5);
  assert.equal(screen.getByRole("button", { name: /Nueva Ubicación/ }).disabled, true);
  assert.ok(screen.getByText("Zona 5"));
});

// ── Importación con tope de productos ────────────────────────────────────────
const rows = (n) => Array.from({ length: n }, (_, i) => ({ "Nombre": `P${i}`, "Precio de Venta": 1 }));
test("la importación respeta el cupo que le queda al plan: las filas que no caben se reportan como error", () => {
  const res = parseProductImportRows(rows(5), { products: [], nextSku: "001", maxNew: 3 });
  assert.deepEqual(res.map((r) => r.ok), [true, true, true, false, false]);
  assert.match(res[3].error, /límite de productos/);
  assert.match(res[3].label, /^P3/);
});
test("sin cupo (0) no entra ninguna fila; sin tope (null) entran todas", () => {
  assert.deepEqual(parseProductImportRows(rows(2), { products: [], nextSku: "001", maxNew: 0 }).map((r) => r.ok), [false, false]);
  assert.deepEqual(parseProductImportRows(rows(2), { products: [], nextSku: "001", maxNew: null }).map((r) => r.ok), [true, true]);
  assert.deepEqual(parseProductImportRows(rows(2), { products: [], nextSku: "001" }).map((r) => r.ok), [true, true]);
});
test("las filas inválidas no gastan cupo", () => {
  const raw = [{ "Nombre": "", "Precio de Venta": 1 }, ...rows(2)];
  const res = parseProductImportRows(raw, { products: [], nextSku: "001", maxNew: 1 });
  assert.deepEqual(res.map((r) => r.ok), [false, true, false]);
});

// ── Importación de Almacén con tope ──────────────────────────────────────────
import { parseWarehouseProductImportRows } from "../../src/modules/inventory/productImport.js";
const whRows = (n) => Array.from({ length: n }, (_, i) => ({ "Nombre": `W${i}`, "Unidades por Empaque": 12, "Ubicación": "A" }));
test("la importación de Almacén respeta el cupo del plan y no gasta cupo en filas inválidas", () => {
  const locations = [{ id: "l1", name: "A" }];
  const res = parseWarehouseProductImportRows(whRows(4), { warehouseProducts: [], nextWhSku: "001", locations, maxNew: 2 });
  assert.equal(res.filter((r) => r.ok).length, 2);
  assert.match(res[3].error, /límite de productos de Almacén/);
  const none = parseWarehouseProductImportRows(whRows(2), { warehouseProducts: [], nextWhSku: "001", locations, maxNew: 0 });
  assert.deepEqual(none.map((r) => r.ok), [false, false]);
  const free = parseWarehouseProductImportRows(whRows(2), { warehouseProducts: [], nextWhSku: "001", locations });
  assert.equal(free.length, 2);
});

// ── Términos ─────────────────────────────────────────────────────────────────
test("los Términos listan los dos planes con su precio", () => {
  render(<TermsPage />);
  const t = document.body.textContent;
  assert.match(t, /Plan Básico: S\/ 62\.99/);
  assert.match(t, /Plan Completo: S\/ 75\.99/);
  assert.match(t, /se convierten al precio del plan nuevo/);
});

// ── Módulos bloqueados por plan ──────────────────────────────────────────────
test("PlanLock: explica qué falta, el precio del plan Completo y ofrece mejorar (Dueño)", () => {
  let clicks = 0;
  render(<PlanLock feature="Almacén" currentPlan={planFor("basico")} isOwner onUpgrade={() => { clicks += 1; }} benefits={["Hasta 3 ubicaciones"]} />);
  const region = screen.getByRole("region");
  assert.match(region.textContent, /Almacén no está incluido en tu plan Básico/);
  assert.match(region.textContent, /Completo \(S\/ 75\.99/);
  assert.match(region.textContent, /Hasta 3 ubicaciones/);
  fireEvent.click(screen.getByRole("button", { name: /Mejorar mi plan/ }));
  assert.equal(clicks, 1);
});

test("PlanLock: un empleado no ve el botón, solo que se lo pida al Dueño", () => {
  render(<PlanLock feature="Proveedores" currentPlan={planFor("basico")} isOwner={false} onUpgrade={() => {}} />);
  assert.equal(screen.queryByRole("button"), null);
  assert.match(screen.getByRole("region").textContent, /Pídele al Dueño/);
});

test("el selector de plan lista Almacén y Proveedores como no incluidos en Básico", () => {
  render(<PlanPicker value="basico" onChange={() => {}} />);
  const [basico, completo] = screen.getAllByRole("radio");
  assert.match(basico.textContent, /Sin módulo Almacén/); assert.match(basico.textContent, /Sin módulo Proveedores/);
  assert.match(completo.textContent, /Módulo Proveedores/);
});
