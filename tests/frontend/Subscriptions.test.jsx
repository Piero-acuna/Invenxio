// M-07: las suscripciones ya no se quedan "cargando" para siempre si la primera carga falla:
// avisan del error, reintentan con espera creciente y se detienen al cancelar.
import "./setup.mjs";
import React from "react";
import test, { afterEach, beforeEach, mock } from "node:test";
import { setImmediate as nextTick } from "node:timers";
import assert from "node:assert/strict";
import { render, cleanup, act } from "@testing-library/react";
import { subscribeToCollection, subscribeToRow, retryDelay, RETRY_MAX_MS } from "../../src/services/firestore/shared.js";
import { useCollection } from "../../src/hooks/useCollection.js";

const flush = () => new Promise((r) => nextTick(r));

/** supabase simulado: cada select() consume el siguiente resultado de `results` (o lanza si es una Error). */
function fakeDb(results) {
  const state = { selects: 0, removed: 0, results };
  const next = () => {
    const r = state.results[Math.min(state.selects, state.results.length - 1)];
    state.selects++;
    if (r instanceof Error) throw r;
    return r;
  };
  const q = {
    select: () => q, eq: () => q, order: () => q, range: () => q, limit: () => q,
    maybeSingle: () => Promise.resolve(next()),
    then: (res, rej) => { try { res(next()); } catch (e) { rej(e); } },
  };
  const channel = { on: () => channel, subscribe: () => channel };
  globalThis.__fakeSupabase = { from: () => q, channel: () => channel, removeChannel: () => { state.removed++; } };
  return state;
}
const boom = { data: null, error: { message: "network down" } };
const ok = (rows) => ({ data: rows, error: null });

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => { cleanup(); mock.timers.reset(); });

test("retryDelay: 2 s, 4 s, 8 s… con tope", () => {
  assert.deepEqual([0, 1, 2, 3].map(retryDelay), [2000, 4000, 8000, 16000]);
  assert.equal(retryDelay(50), RETRY_MAX_MS);
});

test("subscribeToCollection: si la primera carga falla avisa del error y reintenta hasta lograrlo", async () => {
  const db = fakeDb([boom, boom, ok([{ id: "a", company_id: "c1", min_stock: 3 }])]);
  const data = [], errors = [];
  const stop = subscribeToCollection("c1", "products", (d) => data.push(d), "name", null, (e) => errors.push(e));
  await flush();
  assert.equal(db.selects, 1);
  assert.equal(data.length, 0);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, "network down");

  mock.timers.tick(1999); await flush();
  assert.equal(db.selects, 1, "todavía no pasaron los 2 s");
  mock.timers.tick(1); await flush();
  assert.equal(db.selects, 2, "primer reintento a los 2 s");
  assert.equal(errors.length, 2);

  mock.timers.tick(3999); await flush();
  assert.equal(db.selects, 2);
  mock.timers.tick(1); await flush();                // segundo reintento a los 4 s más
  assert.equal(db.selects, 3);
  assert.equal(data.length, 1);
  assert.deepEqual(data[0], [{ id: "a", companyId: "c1", minStock: 3 }]);
  assert.equal(errors.at(-1), null, "al recuperarse avisa error=null");

  mock.timers.tick(60000); await flush();
  assert.equal(db.selects, 3, "ya no reintenta");
  stop();
});

test("subscribeToCollection: una excepción de red también se reintenta", async () => {
  const db = fakeDb([new Error("fetch failed"), ok([])]);
  const data = [];
  const stop = subscribeToCollection("c1", "products", (d) => data.push(d), "name");
  await flush();
  assert.equal(data.length, 0);
  mock.timers.tick(2000); await flush();
  assert.equal(db.selects, 2);
  assert.deepEqual(data, [[]]);
  stop();
});

test("subscribeToCollection: al cancelar no se reintenta más", async () => {
  const db = fakeDb([boom]);
  const stop = subscribeToCollection("c1", "products", () => {}, "name");
  await flush();
  stop();
  mock.timers.tick(120000); await flush();
  assert.equal(db.selects, 1);
});

test("subscribeToRow: reintenta y entrega la fila al recuperarse", async () => {
  const db = fakeDb([boom, ok({ id: "s1", company_id: "c1", paid_until: "2027-01-01" })]);
  const data = [], errors = [];
  const stop = subscribeToRow("subscriptions", "company_id", "c1", (d) => data.push(d), (e) => errors.push(e));
  await flush();
  assert.equal(data.length, 0);
  assert.equal(errors.length, 1);
  mock.timers.tick(2000); await flush();
  assert.equal(db.selects, 2);
  assert.deepEqual(data, [{ id: "s1", companyId: "c1", paidUntil: "2027-01-01" }]);
  assert.equal(errors.at(-1), null);
  stop();
});

function Probe() {
  const [items, loading, error] = useCollection("c1", "products", "name");
  return <div data-testid="p">{JSON.stringify({ n: items.length, loading, error: !!error })}</div>;
}

test("useCollection: loading no se queda colgado — marca error, sigue cargando y termina al reintentar", async () => {
  const fails = { n: 0 };
  globalThis.__svc = {
    subscribeToCollection: (...a) => {
      // usa la implementación real contra una base que falla una vez
      fails.n++;
      return subscribeToCollection(...a);
    },
  };
  fakeDb([boom, ok([{ id: "x", company_id: "c1" }])]);
  const { getByTestId } = render(<Probe />);
  await act(async () => { await flush(); });
  assert.deepEqual(JSON.parse(getByTestId("p").textContent), { n: 0, loading: true, error: true });
  await act(async () => { mock.timers.tick(2000); await flush(); });
  assert.deepEqual(JSON.parse(getByTestId("p").textContent), { n: 1, loading: false, error: false });
});
