// ─────────────────────────────────────────────────────────────────────────────
// Pruebas (Postgres real en memoria, PGlite) de la migración 0054 (auditoría M-01 y M-02):
//   M-01  record_sale toma nombre y SKU de products, no del carrito
//   M-02  presentaciones sin precio/multiplicador válidos: trigger + record_sale las rechazan
//
//   node --test tests/sql/medium-fixes.pglite.itest.mjs
// ─────────────────────────────────────────────────────────────────────────────
import test, { before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const here = path.dirname(fileURLToPath(import.meta.url));
const MIG = path.resolve(here, "../../supabase/migrations");
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let db;
const q = async (s, p) => (await db.query(s, p)).rows;
const asBackend = () => db.exec(`select set_config('request.jwt.claim.sub','',false)`);
const asUser = (id) => db.exec(`select set_config('request.jwt.claim.sub','${id}',false)`);

before(async () => {
  db = new PGlite();
  await db.exec(fs.readFileSync(path.join(here, "stubs.sql"), "utf8")
    .replace("create table auth.users(id uuid primary key, email text);", "create table auth.users(id uuid primary key, email text, last_sign_in_at timestamptz);"));
  for (const f of fs.readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) {
    try { await db.exec(fs.readFileSync(path.join(MIG, f), "utf8").replace(/create extension if not exists \w+[^;]*;/gi, "")); }
    catch (e) { if (!/products_unit_type_check/.test(e.message)) throw new Error(`${f}: ${e.message}`); }
  }
});

async function company(n, { active = false } = {}) {
  await asBackend();
  const cid = U(n * 10 + 1);
  await q(`insert into auth.users(id,email) values ($1,$2)`, [cid, `o${n}@x.pe`]);
  await q(`insert into public.companies(id,owner_id,name) values ($1,$1,$2)`, [cid, `Emp ${n}`]);
  await q(`insert into public.users(id,company_id,name,email,role) values ($1,$1,'D','d@x.pe','owner')`, [cid]);
  if (active) await q(`insert into public.subscriptions(company_id,status,plan,paid_until) values ($1,'active','monthly', now() + interval '20 days')`, [cid]);
  else await q(`insert into public.subscriptions(company_id,status,plan) values ($1,'trial','trial')`, [cid]);
  return cid;
}
async function product(cid, stock) {
  await asBackend();
  return (await q(`insert into public.products(company_id,name,sku,price,stock) values ($1,'Arroz','A1',5,$2) returning id`, [cid, stock]))[0].id;
}
const cartOf = (pid, qty) => JSON.stringify([{ id: pid, name: "Arroz", sku: "A1", qty, presentationId: null }]);
const sell = (cid, pid, qty, reqId) => q(
  reqId === undefined
    ? `select public.record_sale($1,$2::jsonb,'Dueño','Cli','Efectivo',null) r`
    : `select public.record_sale($1,$2::jsonb,'Dueño','Cli','Efectivo',null,$3) r`,
  reqId === undefined ? [cid, cartOf(pid, qty)] : [cid, cartOf(pid, qty), reqId]);
const txCount = async (cid) => (await q(`select count(*)::int n from public.transactions where company_id=$1`, [cid]))[0].n;


const prod = async (cid, { stock = 100, presentations = [], name = "Arroz Costeño", sku = "ARR-1", price = 5, bypass = false } = {}) => {
  await asBackend();
  if (bypass) await db.exec("alter table public.products disable trigger products_validate_presentations");
  try {
    return (await q(`insert into public.products(company_id,name,sku,price,stock,presentations) values ($1,$2,$3,$4,$5,$6::jsonb) returning id`,
      [cid, name, sku, price, stock, JSON.stringify(presentations)]))[0].id;
  } finally {
    if (bypass) await db.exec("alter table public.products enable trigger products_validate_presentations");
  }
};
const sellItem = (cid, item) => q(`select public.record_sale($1,$2::jsonb,'Cajero','Cli','Efectivo',null) r`, [cid, JSON.stringify([item])]);
const txs = (cid) => q(`select product, sku, qty, unit_price, total, base_unit_name from public.transactions where company_id=$1 order by created_at`, [cid]);
const stockOf = async (pid) => Number((await q(`select stock from public.products where id=$1`, [pid]))[0].stock);

// ── M-01 ─────────────────────────────────────────────────────────────────────
test("M-01: nombre y SKU de la transacción salen de products aunque el carrito mande otros", async () => {
  const cid = await company(1, { active: true }), pid = await prod(cid);
  await asUser(cid);
  await sellItem(cid, { id: pid, name: "Ropa de lujo FALSA", sku: "HACK-999", qty: 2, presentationId: null, baseUnitName: "Inyectado" });
  const [t] = await txs(cid);
  assert.equal(t.product, "Arroz Costeño");
  assert.equal(t.sku, "ARR-1");
  assert.equal(t.base_unit_name, "");
  assert.equal(Number(t.total), 10);
});

test("M-01: carrito sin name ni sku también funciona (ya no dependen del cliente)", async () => {
  const cid = await company(2, { active: true }), pid = await prod(cid);
  await asUser(cid);
  await sellItem(cid, { id: pid, qty: 1 });
  const [t] = await txs(cid);
  assert.equal(t.product, "Arroz Costeño"); assert.equal(t.sku, "ARR-1");
});

test("M-01: con la presentación elegida también se usa el nombre real; el mensaje de stock usa el nombre real", async () => {
  const cid = await company(3, { active: true });
  const pid = await prod(cid, { stock: 10, presentations: [{ id: "p1", name: "Unidad", multiplier: 1, price: 5 }, { id: "p6", name: "Pack x6", multiplier: 6, price: 27 }] });
  await asUser(cid);
  await sellItem(cid, { id: pid, name: "OTRO", sku: "X", qty: 1, presentationId: "p6" });
  const [t] = await txs(cid);
  assert.equal(t.product, "Arroz Costeño");
  await assert.rejects(sellItem(cid, { id: pid, name: "OTRO", qty: 5, presentationId: "p6" }), /Stock insuficiente para "Arroz Costeño"/);
});

// ── M-02 ─────────────────────────────────────────────────────────────────────
test("M-02: pack válido se cobra como pack (precio del pack × cantidad) y descuenta multiplicador × cantidad", async () => {
  const cid = await company(4, { active: true });
  const pid = await prod(cid, { stock: 20, presentations: [{ id: "p1", name: "Unidad", multiplier: 1, price: 5 }, { id: "p6", name: "Pack x6", multiplier: 6, price: "27.5" }] });
  await asUser(cid);
  await sellItem(cid, { id: pid, qty: 2, presentationId: "p6" });
  const [t] = await txs(cid);
  assert.equal(Number(t.total), 55); assert.equal(Number(t.qty), 12);
  assert.equal(await stockOf(pid), 8);
});

test("M-02: presentación SIN precio en la base (dato viejo) → la venta falla y no cambia stock ni crea transacciones", async () => {
  const cid = await company(5, { active: true });
  const pid = await prod(cid, { stock: 20, bypass: true, presentations: [{ id: "p1", name: "Unidad", multiplier: 1, price: 5 }, { id: "p6", name: "Pack x6", multiplier: 6 }] });
  await asUser(cid);
  await assert.rejects(sellItem(cid, { id: pid, qty: 1, presentationId: "p6" }), /no tiene un precio válido/);
  assert.equal(await stockOf(pid), 20);
  assert.equal((await txs(cid)).length, 0);
  await sellItem(cid, { id: pid, qty: 1, presentationId: "p1" });          // la unidad sigue vendiéndose
  assert.equal(await stockOf(pid), 19);
});

test("M-02: precio 0 / texto raro o multiplicador faltante/0 en la base → la venta falla", async () => {
  const cid = await company(6, { active: true });
  for (const [i, bad] of [{ price: 0, multiplier: 6 }, { price: "abc", multiplier: 6 }, { price: 9, multiplier: 0 }, { price: 9 }].entries()) {
    const pid = await prod(cid, { sku: "S" + i, bypass: true, presentations: [{ id: "pk", name: "Pack", ...bad }] });
    await asUser(cid);
    await assert.rejects(sellItem(cid, { id: pid, qty: 1, presentationId: "pk" }), /precio válido|multiplicador inválido/);
  }
  assert.equal((await txs(cid)).length, 0);
});

test("M-02: el trigger rechaza al insertar o cambiar presentaciones inválidas", async () => {
  const cid = await company(7, { active: true });
  await assert.rejects(prod(cid, { presentations: [{ id: "x", name: "Pack", multiplier: 6 }] }), /precio y un multiplicador/);
  await assert.rejects(prod(cid, { presentations: [{ id: "x", name: "Pack", multiplier: 0, price: 3 }] }), /precio y un multiplicador/);
  await assert.rejects(prod(cid, { presentations: [{ id: "x", name: "Pack", multiplier: 6, price: -1 }] }), /precio y un multiplicador/);
  const pid = await prod(cid, { presentations: [{ id: "p1", name: "Unidad", multiplier: 1, price: 5 }] });
  await assert.rejects(q(`update public.products set presentations = $2::jsonb where id=$1`, [pid, JSON.stringify([{ id: "p1", multiplier: 1 }])]), /precio y un multiplicador/);
  await q(`update public.products set presentations = $2::jsonb where id=$1`, [pid, JSON.stringify([{ id: "p1", name: "Unidad", multiplier: 1, price: "6.25" }])]);
});

test("M-02: el trigger NO bloquea actualizaciones que no tocan presentations (productos con datos viejos siguen operando)", async () => {
  const cid = await company(8, { active: true });
  const pid = await prod(cid, { stock: 5, bypass: true, presentations: [{ id: "p6", name: "Pack", multiplier: 6 }] });
  await q(`update public.products set stock = 3, name = 'Renombrado' where id=$1`, [pid]);
  assert.equal(await stockOf(pid), 3);
});

test("M-02: presentations_valid — casos límite", async () => {
  const v = async (x) => (await q(`select public.presentations_valid($1::jsonb) ok`, [JSON.stringify(x)]))[0].ok;
  assert.equal(await v([]), true);
  assert.equal(await v([{ multiplier: 1, price: 5 }, { multiplier: "6", price: "27.50" }]), true);
  assert.equal(await v({}), false);
  assert.equal(await v(["x"]), false);
  assert.equal(await v([{ multiplier: 1, price: null }]), false);
  assert.equal(await v([{ multiplier: 1, price: "1e3" }]), false);
});

test("0054 se puede ejecutar dos veces (idempotente) y la idempotencia de 0052 sigue activa", async () => {
  await db.exec(fs.readFileSync(path.join(MIG, "0054_record_sale_server_truth.sql"), "utf8"));
  const cid = await company(9, { active: true }), pid = await prod(cid, { stock: 10 });
  await asUser(cid);
  const call = () => q(`select public.record_sale($1,$2::jsonb,'C','Cli','Efectivo',null,'33333333-3333-4333-8333-333333333333') r`, [cid, JSON.stringify([{ id: pid, qty: 3 }])]);
  const a = (await call())[0].r, b = (await call())[0].r;
  assert.deepEqual(a, b); assert.equal(await stockOf(pid), 7);
});
