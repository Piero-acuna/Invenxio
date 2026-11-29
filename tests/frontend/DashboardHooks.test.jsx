// L-07: los hooks del Dashboard derivan "cargando" y los datos de la clave de su consulta (sin setState síncrono en efectos).
import "./setup.mjs";
import React from "react";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { render, cleanup, waitFor, act } from "@testing-library/react";
import { useProductSalesRanking, useDashboardTransactionsSummary } from "../../src/hooks/useDashboardSummary.js";

afterEach(cleanup);
beforeEach(() => {
  globalThis.__calls.ranking.length = 0;
  globalThis.__rows = [{ key: "A", name: "A", sku: "A", qty: 3, total: 9 }];
  globalThis.__summary = undefined;
  const chain = { on: () => chain, subscribe: () => chain };
  globalThis.__fakeSupabase = { channel: () => chain, removeChannel() {} };
});

function Rank({ companyId, from, to, refreshKey }) {
  const [rows, loading, error] = useProductSalesRanking(companyId, from, to, refreshKey);
  return <div data-testid="r">{`${loading ? "loading" : "ready"}|${rows.length}|${error}`}</div>;
}
const text = (c) => c.getByTestId("r").textContent;

test("ranking: carga inicial → cargando y luego filas", async () => {
  const c = render(<Rank companyId="c1" from={null} to={null} refreshKey={0} />);
  assert.equal(text(c), "loading|0|false");
  await waitFor(() => assert.equal(text(c), "ready|1|false"));
});

test("ranking: cambiar el rango vuelve a 'cargando' (sin mostrar filas del rango anterior); cambiar solo refreshKey re-consulta en silencio", async () => {
  const c = render(<Rank companyId="c1" from={null} to={null} refreshKey={0} />);
  await waitFor(() => assert.equal(text(c), "ready|1|false"));
  const n = globalThis.__calls.ranking.length;

  c.rerender(<Rank companyId="c1" from={null} to={null} refreshKey={1} />);
  assert.equal(text(c), "ready|1|false", "una venta nueva no hace parpadear el panel");
  await waitFor(() => assert.equal(globalThis.__calls.ranking.length, n + 1), { timeout: 1000 });

  c.rerender(<Rank companyId="c1" from="2026-11-01" to="2026-11-30" refreshKey={1} />);
  assert.equal(text(c), "loading|0|false");
  await waitFor(() => assert.equal(text(c), "ready|1|false"));
});

test("ranking: sin empresa no queda cargando para siempre ni consulta nada", async () => {
  const c = render(<Rank companyId={null} from={null} to={null} refreshKey={0} />);
  assert.equal(text(c), "ready|0|false");
  assert.equal(globalThis.__calls.ranking.length, 0);
  c.unmount();
});

function Sum({ companyId }) {
  const [summary, loading] = useDashboardTransactionsSummary(companyId);
  return <div data-testid="s">{`${loading ? "loading" : "ready"}|${summary.salesToday.count}|${summary.recent.length}`}</div>;
}

test("resumen: cargando → datos; sin empresa → vacío y sin 'cargando'; cambiar de empresa no muestra los datos de la anterior", async () => {
  globalThis.__summary = { salesToday: { count: 4, total: 40 }, recent: [{ id: 1 }] };
  const c = render(<Sum companyId="c1" />);
  assert.equal(c.getByTestId("s").textContent, "loading|0|0");
  await waitFor(() => assert.equal(c.getByTestId("s").textContent, "ready|4|1"));
  globalThis.__summary = { salesToday: { count: 9, total: 90 } };
  c.rerender(<Sum companyId="c2" />);
  assert.equal(c.getByTestId("s").textContent, "loading|0|0", "no se mezclan datos de otra empresa");
  await waitFor(() => assert.equal(c.getByTestId("s").textContent, "ready|9|0"));
  c.rerender(<Sum companyId={null} />);
  assert.equal(c.getByTestId("s").textContent, "ready|0|0");
  await act(async () => {});
});
