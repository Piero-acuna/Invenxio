import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { useState } from "react";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";
import PresentationsEditor from "../../src/components/inventory/PresentationsEditor.jsx";
import useBarcodeAutofill from "../../src/hooks/useBarcodeAutofill.js";
import { lookupOpenFoodFacts, isLookupableBarcode } from "../../src/lib/openFoodFacts.js";
import { findDuplicatePresentationBarcode } from "../../src/utils/presentationBarcodes.js";
afterEach(cleanup);

const OFF = { name: "Galleta Oreo 36g", brand: "Oreo", category: "Snacks" };
function Harness({ lookup, initialName = "", autofill = true }) {
  const [form, setForm] = useState({ name: initialName, brand: "", category: "", presentations: [
    { id: "a", name: "Unidad", multiplier: 1, price: "", barcode: "", isBase: true, locked: true },
    { id: "b", name: "Paquete", multiplier: 12, price: "", barcode: "" },
  ] });
  const bc = useBarcodeAutofill({ form, setForm, lookup, autofill });
  return (
    <div>
      <input aria-label="Nombre" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
      <input aria-label="Marca" value={form.brand} readOnly />
      <input aria-label="Categoría" value={form.category} readOnly />
      <PresentationsEditor presentations={form.presentations} onChange={presentations => setForm(f => ({ ...f, presentations }))}
        currencySymbol="S/" onScanRequest={i => bc.commit(i, globalThis.__nextScan)}
        onBarcodeCommit={bc.commit} barcodeNotice={bc.notice} unitType="unidad" />
    </div>
  );
}
const scan = (rowIndex, code) => { globalThis.__nextScan = code; fireEvent.click(screen.getAllByLabelText("Escanear código de barras")[rowIndex]); };
const val = (label) => screen.getByLabelText(label).value;
const counter = (result = OFF) => { const calls = []; return { calls, fn: async (c) => { calls.push(c); return typeof result === "function" ? result(c) : result; } }; };

test("escanear en la fila Unidad con nombre vacío → completa nombre, marca y categoría", async () => {
  const l = counter(); render(<Harness lookup={l.fn} />);
  scan(0, "7622300000011");
  await waitFor(() => assert.equal(val("Nombre"), "Galleta Oreo 36g"));
  assert.equal(val("Marca"), "Oreo"); assert.equal(val("Categoría"), "Snacks");
  assert.equal(val("Código de barras de Unidad"), "7622300000011");
  assert.ok(screen.getByRole("status").textContent.includes("Open Food Facts"));
});
test("escanear primero el Paquete (fila 2) con nombre vacío → también autocompleta", async () => {
  const l = counter(); render(<Harness lookup={l.fn} />);
  scan(1, "7622300000028");
  await waitFor(() => assert.equal(val("Nombre"), "Galleta Oreo 36g"));
  assert.equal(val("Código de barras de Paquete"), "7622300000028");
  assert.equal(val("Código de barras de Unidad"), "");
});
test("segundo código con el nombre ya completo: solo se guarda el código (sin segunda consulta)", async () => {
  const l = counter(); render(<Harness lookup={l.fn} />);
  scan(0, "7622300000011"); await waitFor(() => assert.equal(val("Nombre"), "Galleta Oreo 36g"));
  scan(1, "7622300000028");
  await waitFor(() => assert.equal(val("Código de barras de Paquete"), "7622300000028"));
  assert.deepEqual(l.calls, ["7622300000011"]);
  assert.equal(val("Nombre"), "Galleta Oreo 36g");
});
test("nombre escrito a mano: no consulta ni pisa nada, guarda el código", async () => {
  const l = counter(); render(<Harness lookup={l.fn} initialName="Mi galleta" />);
  scan(0, "7622300000011");
  await waitFor(() => assert.equal(val("Código de barras de Unidad"), "7622300000011"));
  assert.equal(l.calls.length, 0); assert.equal(val("Nombre"), "Mi galleta"); assert.equal(val("Marca"), "");
});
test("mismo código en Unidad y en Paquete → aviso y no se duplica", async () => {
  const l = counter(); render(<Harness lookup={l.fn} />);
  scan(0, "7622300000011"); await waitFor(() => assert.equal(val("Nombre"), "Galleta Oreo 36g"));
  scan(1, "7622300000011");
  await waitFor(() => assert.ok(screen.getByRole("status").textContent.includes('ya está en la presentación "Unidad"')));
  assert.equal(val("Código de barras de Paquete"), "");
  assert.equal(val("Código de barras de Unidad"), "7622300000011");
  assert.equal(l.calls.length, 1);
});
test("duplicado tecleado (blur) también se rechaza y se vacía el campo", async () => {
  const l = counter(); render(<Harness lookup={l.fn} initialName="X" />);
  scan(0, "7622300000011"); await waitFor(() => assert.equal(val("Código de barras de Unidad"), "7622300000011"));
  const pack = screen.getByLabelText("Código de barras de Paquete");
  fireEvent.change(pack, { target: { value: " 7622300000011 " } }); fireEvent.blur(pack);
  await waitFor(() => assert.equal(val("Código de barras de Paquete"), ""));
  assert.ok(screen.getByRole("status").textContent.includes("No se duplicó"));
});
test("lector USB / tecleo: Enter (y luego blur) consulta una sola vez", async () => {
  const l = counter(); render(<Harness lookup={l.fn} />);
  const unit = screen.getByLabelText("Código de barras de Unidad");
  fireEvent.change(unit, { target: { value: "7622300000011" } });
  fireEvent.keyDown(unit, { key: "Enter" }); fireEvent.blur(unit);
  await waitFor(() => assert.equal(val("Nombre"), "Galleta Oreo 36g"));
  fireEvent.blur(unit);
  assert.equal(l.calls.length, 1);
});
test("código interno INV… no se consulta; no encontrado y error de red muestran aviso y no rompen", async () => {
  const l = counter(null); render(<Harness lookup={l.fn} />);
  scan(0, "INV123456789");
  await waitFor(() => assert.equal(val("Código de barras de Unidad"), "INV123456789"));
  assert.equal(l.calls.length, 0);
  scan(1, "7622300000028");
  await waitFor(() => assert.ok(screen.getByRole("status").textContent.includes("no está en Open Food Facts")));
  cleanup();
  const bad = async () => { throw new Error("offline"); };
  render(<Harness lookup={bad} />); scan(0, "7622300000011");
  await waitFor(() => assert.ok(screen.getByRole("status").textContent.includes("No se pudo consultar")));
  assert.equal(val("Código de barras de Unidad"), "7622300000011"); assert.equal(val("Nombre"), "");
});
test("si el usuario escribe el nombre mientras se consulta, no se pisa", async () => {
  let release; const slow = () => new Promise(r => { release = () => r(OFF); });
  render(<Harness lookup={slow} />); scan(0, "7622300000011");
  await waitFor(() => assert.ok(screen.getByRole("status").textContent.includes("Buscando")));
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Escrito a mano" } });
  await act(async () => { release(); });
  assert.equal(val("Nombre"), "Escrito a mano"); assert.equal(val("Marca"), "");
});
test("autofill desactivado (Editar producto): solo guarda el código y valida duplicados", async () => {
  const l = counter(); render(<Harness lookup={l.fn} autofill={false} />);
  scan(0, "7622300000011");
  await waitFor(() => assert.equal(val("Código de barras de Unidad"), "7622300000011"));
  assert.equal(l.calls.length, 0); assert.equal(val("Nombre"), "");
});

test("lookupOpenFoodFacts: parsea nombre (es primero), 1ª marca y 1ª categoría; 404/status 0 → null; HTTP 500 → error", async () => {
  const mk = (status, body) => async (url) => { mk.url = url; return { status, ok: status >= 200 && status < 300, json: async () => body }; };
  const r = await lookupOpenFoodFacts("7622300000011", { fetchFn: mk(200, { status: 1, product: { product_name: "Oreo", product_name_es: "Galleta Oreo", brands: "Oreo, Mondelez", categories: "es:Snacks, Galletas" } }) });
  assert.deepEqual(r, { name: "Galleta Oreo", brand: "Oreo", category: "Snacks" });
  assert.match(mk.url, /^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/7622300000011\.json/);
  assert.equal(await lookupOpenFoodFacts("7622300000011", { fetchFn: mk(404, {}) }), null);
  assert.equal(await lookupOpenFoodFacts("7622300000011", { fetchFn: mk(200, { status: 0 }) }), null);
  assert.equal(await lookupOpenFoodFacts("INV123456789", { fetchFn: () => { throw new Error("no debe llamar"); } }), null);
  await assert.rejects(lookupOpenFoodFacts("7622300000011", { fetchFn: mk(500, {}) }), /500/);
  assert.equal(isLookupableBarcode("7622300000011"), true); assert.equal(isLookupableBarcode("123"), false);
});
test("findDuplicatePresentationBarcode ignora la propia fila, espacios y mayúsculas", () => {
  const ps = [{ barcode: "ABC1" }, { barcode: "abc1 " }, { barcode: "" }];
  assert.equal(findDuplicatePresentationBarcode(ps, 0, "ABC1"), 1);
  assert.equal(findDuplicatePresentationBarcode(ps, 2, "zzz"), -1);
  assert.equal(findDuplicatePresentationBarcode(ps, 2, ""), -1);
  assert.equal(findDuplicatePresentationBarcode([{ barcode: "1" }], 0, "1"), -1);
});
