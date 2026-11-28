// ─────────────────────────────────────────────────────────────────────────────
// Pruebas (Postgres real en memoria, PGlite) de las correcciones de la auditoría:
//   H-01  0052 record_sale idempotente (p_request_id)
//   H-03  0053 el borrado por inactividad no destruye CPE SUNAT de producción
//
//   node --test tests/sql/high-fixes.pglite.itest.mjs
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
const REQ1 = "11111111-1111-4111-8111-111111111111";
const REQ2 = "22222222-2222-4222-8222-222222222222";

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
const stockOf = async (pid) => Number((await q(`select stock from public.products where id=$1`, [pid]))[0].stock);
const txCount = async (cid) => (await q(`select count(*)::int n from public.transactions where company_id=$1`, [cid]))[0].n;

// ── H-01 ─────────────────────────────────────────────────────────────────────
test("H-01: la misma request_id devuelve las MISMAS transacciones y descuenta stock una sola vez", async () => {
  const cid = await company(1, { active: true }), pid = await product(cid, 10);
  await asUser(cid);
  const a = (await sell(cid, pid, 3, REQ1))[0].r;
  const b = (await sell(cid, pid, 3, REQ1))[0].r;
  assert.deepEqual(b, a);
  assert.equal(a.length, 1);
  assert.equal(await stockOf(pid), 7);
  assert.equal(await txCount(cid), 1);
});

test("H-01: request_id distinta = otra venta (se descuenta de nuevo)", async () => {
  const cid = await company(2, { active: true }), pid = await product(cid, 10);
  await asUser(cid);
  await sell(cid, pid, 2, REQ1);
  await sell(cid, pid, 2, REQ2);
  assert.equal(await stockOf(pid), 6);
  assert.equal(await txCount(cid), 2);
});

test("H-01: la misma request_id en OTRA empresa no colisiona", async () => {
  const c1 = await company(3, { active: true }), c2 = await company(4, { active: true });
  const p1 = await product(c1, 5), p2 = await product(c2, 5);
  await asUser(c1); await sell(c1, p1, 1, REQ1);
  await asUser(c2); await sell(c2, p2, 1, REQ1);
  assert.equal(await stockOf(p1), 4);
  assert.equal(await stockOf(p2), 4);
});

test("H-01: cliente antiguo (6 argumentos, sin request_id) sigue funcionando", async () => {
  const cid = await company(5, { active: true }), pid = await product(cid, 10);
  await asUser(cid);
  await sell(cid, pid, 1);
  await sell(cid, pid, 1);
  assert.equal(await stockOf(pid), 8);
  assert.equal(await txCount(cid), 2);
});

test("H-01: una venta fallida (stock insuficiente) NO consume la request_id: el reintento corregido procede", async () => {
  const cid = await company(6, { active: true }), pid = await product(cid, 2);
  await asUser(cid);
  await assert.rejects(sell(cid, pid, 5, REQ1), /Stock insuficiente/);
  assert.equal((await q(`select count(*)::int n from public.sale_requests where company_id=$1`, [cid]))[0].n, 0);
  await sell(cid, pid, 2, REQ1);
  assert.equal(await stockOf(pid), 0);
});

test("H-01: authenticated no puede leer ni escribir sale_requests directamente", async () => {
  const cid = await company(7, { active: true });
  const r = await q(`select has_table_privilege('authenticated','public.sale_requests','select') s, has_table_privilege('authenticated','public.sale_requests','insert') i, has_table_privilege('anon','public.sale_requests','select') a`);
  assert.deepEqual(r[0], { s: false, i: false, a: false });
  assert.ok(cid);
});

test("H-01: 0052 se puede ejecutar dos veces (idempotente)", async () => {
  await db.exec(fs.readFileSync(path.join(MIG, "0052_record_sale_idempotent.sql"), "utf8"));
});

// ── H-03 ─────────────────────────────────────────────────────────────────────
async function cpe(cid, { environment = "produccion", status = "accepted", n = 1 } = {}) {
  await q(`insert into public.electronic_documents(company_id,sale_key,tipo_doc,serie,correlativo,status,environment)
           values ($1,gen_random_uuid(),'03','B001',$2,$3,$4)`, [cid, n, status, environment]);
}
async function makeStale(cid) {
  await q(`insert into public.company_activity(company_id,last_active_at,notice_23_at) values ($1, now() - interval '60 days', now() - interval '48 hours')
           on conflict (company_id) do update set last_active_at=excluded.last_active_at, notice_23_at=excluded.notice_23_at, notice_15_at=null`, [cid]);
  await q(`update public.companies set created_at = now() - interval '90 days' where id=$1`, [cid]);
}
const deletable = async (cid) => (await q(`select public.company_still_deletable($1,25,true,24) ok`, [cid]))[0].ok;
const isCandidate = async (cid) => (await q(`select 1 from public.inactive_company_candidates(15,true) where company_id=$1`, [cid])).length > 0;

test("H-03: sin comprobantes, la empresa inactiva sigue siendo candidata y borrable (comportamiento previo intacto)", async () => {
  const cid = await company(11); await makeStale(cid); await asBackend();
  assert.equal(await isCandidate(cid), true);
  assert.equal(await deletable(cid), true);
  assert.equal((await q(`select count(*)::int n from public.company_deletion_members($1)`, [cid]))[0].n, 1);
});

for (const status of ["accepted", "voided", "pending"]) {
  test(`H-03: CPE de producción en estado ${status} → ni candidata, ni borrable, ni miembros`, async () => {
    const cid = await company(status === "accepted" ? 12 : status === "voided" ? 13 : 14);
    await cpe(cid, { status }); await makeStale(cid); await asBackend();
    assert.equal(await isCandidate(cid), false);
    assert.equal(await deletable(cid), false);
    await assert.rejects(q(`select * from public.company_deletion_members($1)`, [cid]), /comprobantes electrónicos/);
  });
}

test("H-03: CPE solo de pruebas (beta) o rechazados/con error NO bloquean el borrado", async () => {
  const cid = await company(15);
  await cpe(cid, { environment: "beta", status: "accepted", n: 1 });
  await cpe(cid, { environment: "produccion", status: "rejected", n: 2 });
  await cpe(cid, { environment: "produccion", status: "error", n: 3 });
  await makeStale(cid); await asBackend();
  assert.equal(await isCandidate(cid), true);
  assert.equal(await deletable(cid), true);
});

test("H-03: la protección es por empresa (otra empresa inactiva sin CPE sigue siendo borrable)", async () => {
  const a = await company(16), b = await company(17);
  await cpe(a); await makeStale(a); await makeStale(b); await asBackend();
  assert.equal(await deletable(a), false);
  assert.equal(await deletable(b), true);
});

test("H-03: permisos intactos (solo service_role)", async () => {
  const r = await q(`select
    has_function_privilege('authenticated','public.inactive_company_candidates(integer,boolean)','execute') a,
    has_function_privilege('anon','public.company_still_deletable(uuid,integer,boolean,integer)','execute') b,
    has_function_privilege('authenticated','public.company_deletion_members(uuid)','execute') c`);
  assert.deepEqual(r[0], { a: false, b: false, c: false });
});

test("H-03: 0053 se puede ejecutar dos veces (idempotente)", async () => {
  await db.exec(fs.readFileSync(path.join(MIG, "0053_inactivity_protect_cpe.sql"), "utf8"));
});
