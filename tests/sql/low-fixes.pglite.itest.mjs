// ─────────────────────────────────────────────────────────────────────────────
// Pruebas (Postgres real en memoria, PGlite) de las correcciones bajas de la auditoría:
//   L-01  0055 la marca "debe cambiar la contraseña" vive en el servidor y bloquea permisos
//   L-02  0056 numeración + inserción de comprobantes en una sola transacción (sin huecos)
//
//   node --test tests/sql/low-fixes.pglite.itest.mjs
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
const fails = async (fn, re) => { await assert.rejects(fn, re); };

before(async () => {
  db = new PGlite();
  // auth.users mínimo + las columnas de Supabase Auth que usa 0055 (hash de contraseña y metadatos).
  await db.exec(fs.readFileSync(path.join(here, "stubs.sql"), "utf8")
    .replace("create table auth.users(id uuid primary key, email text);",
      "create table auth.users(id uuid primary key, email text, last_sign_in_at timestamptz, encrypted_password text, raw_user_meta_data jsonb default '{}'::jsonb);")
    .replace("create table auth.users(id uuid primary key, email text, last_sign_in_at timestamptz);",
      "create table auth.users(id uuid primary key, email text, last_sign_in_at timestamptz, encrypted_password text, raw_user_meta_data jsonb default '{}'::jsonb);"));
  for (const f of fs.readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) {
    try { await db.exec(fs.readFileSync(path.join(MIG, f), "utf8").replace(/create extension if not exists \w+[^;]*;/gi, "")); }
    catch (e) { if (!/products_unit_type_check/.test(e.message)) throw new Error(`${f}: ${e.message}`); }
  }
});

async function company(n) {
  await asBackend();
  const cid = U(n * 10 + 1);
  await q(`insert into auth.users(id,email,encrypted_password) values ($1,$2,'owner-hash')`, [cid, `o${n}@x.pe`]);
  await q(`insert into public.companies(id,owner_id,name) values ($1,$1,$2)`, [cid, `Emp ${n}`]);
  await q(`insert into public.users(id,company_id,name,email,role) values ($1,$1,'D','d@x.pe','owner')`, [cid]);
  await q(`insert into public.subscriptions(company_id,status,plan) values ($1,'trial','trial')`, [cid]);
  return cid;
}
async function employee(cid, n, { hash = "temp-hash", meta = {} } = {}) {
  await asBackend();
  const id = U(9000 + n);   // fuera del rango de ids de empresas
  await q(`insert into auth.users(id,email,encrypted_password,raw_user_meta_data) values ($1,$2,$3,$4::jsonb)`, [id, `e${n}@x.pe`, hash, JSON.stringify(meta)]);
  await q(`insert into public.users(id,company_id,name,email,role,permissions) values ($1,$2,'Emp','e@x.pe','empleado',$3::jsonb)`, [id, cid, JSON.stringify({ ver_inventario: true })]);
  return id;
}
const hasPerm = async (uid, cid) => { await asUser(uid); const r = (await q(`select public.has_perm($1,'ver_inventario') ok`, [cid]))[0].ok; await asBackend(); return r; };
const flag = async (id) => (await q(`select must_change_password f from public.users where id=$1`, [id]))[0].f;

// ── L-01 ─────────────────────────────────────────────────────────────────────
test("L-01: require_password_change enciende la marca; mientras esté encendida el empleado NO tiene permisos", async () => {
  const cid = await company(1); const emp = await employee(cid, 11);
  assert.equal(await hasPerm(emp, cid), true, "sin marca, su permiso funciona");
  await asBackend(); await q(`select public.require_password_change($1)`, [emp]);
  assert.equal(await flag(emp), true);
  assert.equal(await hasPerm(emp, cid), false, "con la marca encendida no tiene ningún permiso (aunque use un cliente modificado)");
  assert.equal(await hasPerm(cid, cid), true, "el Dueño no se ve afectado");
});

test("L-01: complete_password_change exige que la contraseña haya cambiado DE VERDAD", async () => {
  const cid = await company(2); const emp = await employee(cid, 21);
  await asBackend(); await q(`select public.require_password_change($1)`, [emp]);
  await asUser(emp);
  await fails(() => q(`select public.complete_password_change()`), /Todavía no cambiaste/);
  await asBackend();
  assert.equal(await flag(emp), true, "sigue encendida: la contraseña es la misma");
  // Supabase Auth guarda el hash nuevo al hacer updateUser({password}).
  await q(`update auth.users set encrypted_password='hash-nuevo' where id=$1`, [emp]);
  await asUser(emp);
  assert.equal((await q(`select public.complete_password_change() ok`))[0].ok, true);
  await asBackend();
  assert.equal(await flag(emp), false);
  assert.equal(await hasPerm(emp, cid), true, "recupera sus permisos");
  assert.equal((await q(`select count(*)::int n from public.pending_password_changes where user_id=$1`, [emp]))[0].n, 0);
});

test("L-01: complete_password_change sin marca pendiente (p. ej. recuperación de contraseña) devuelve false y no rompe", async () => {
  const cid = await company(3); const emp = await employee(cid, 31);
  await asUser(emp);
  assert.equal((await q(`select public.complete_password_change() ok`))[0].ok, false);
  await asBackend();
  await fails(() => q(`select public.complete_password_change()`), /No autorizado/);   // sin sesión
});

test("L-01: nadie puede escribir la marca por la vía normal de UPDATE (ni el Dueño) ni apagarla editando metadatos", async () => {
  const cid = await company(4); const emp = await employee(cid, 41);
  await asBackend(); await q(`select public.require_password_change($1)`, [emp]);
  await asUser(cid);                                           // el Dueño
  await fails(() => q(`update public.users set must_change_password=false where id=$1`, [emp]), /no se puede modificar/);
  await asBackend();
  await q(`update auth.users set raw_user_meta_data = '{"must_change_password": false}'::jsonb where id=$1`, [emp]);   // lo que podría hacer el usuario
  assert.equal(await flag(emp), true, "editar user_metadata no cambia nada");
  assert.equal(await hasPerm(emp, cid), false);
  await q(`update public.users set active = active where id=$1`, [emp]);   // otros updates legítimos siguen funcionando
});

test("L-01: la tabla de huellas no es accesible para authenticated/anon (sin privilegios)", async () => {
  const r = await q(`select has_table_privilege('authenticated','public.pending_password_changes','select') s, has_table_privilege('anon','public.pending_password_changes','select') a`);
  assert.deepEqual(r[0], { s: false, a: false });
});

test("L-01: cuentas que ya tenían la marca antigua en user_metadata se migran (y la migración es idempotente)", async () => {
  const cid = await company(5);
  const pend = await employee(cid, 51, { meta: { must_change_password: true } });
  const normal = await employee(cid, 52, { meta: { must_change_password: false } });
  await asBackend();
  await db.exec(fs.readFileSync(path.join(MIG, "0055_must_change_password_server_side.sql"), "utf8"));
  assert.equal(await flag(pend), true);
  assert.equal(await flag(normal), false);
  assert.equal(await hasPerm(pend, cid), false);
  await db.exec(fs.readFileSync(path.join(MIG, "0055_must_change_password_server_side.sql"), "utf8"));   // otra vez: sin errores
  assert.equal(await flag(pend), true);
});

// ── L-02 ─────────────────────────────────────────────────────────────────────
const fields = (saleKey, extra = {}) => JSON.stringify({ sale_key: saleKey, transaction_ids: [saleKey], tipo_doc: "03", status: "pending", environment: "beta", provider: "sunat", ...extra });

test("L-02: create_einvoice_document numera e inserta; devuelve la fila con su correlativo", async () => {
  const cid = await company(6); await asBackend();
  const a = (await q(`select public.create_einvoice_document($1,'B001',$2::jsonb) d`, [cid, fields(U(601))]))[0].d;
  const b = (await q(`select public.create_einvoice_document($1,'B001',$2::jsonb) d`, [cid, fields(U(602))]))[0].d;
  assert.equal(a.correlativo, 1); assert.equal(b.correlativo, 2);
  assert.equal(a.serie, "B001"); assert.equal(a.status, "pending"); assert.equal(a.provider, "sunat");
  assert.deepEqual(a.transaction_ids, [U(601)]);
  assert.ok(a.id && a.created_at);
});

test("L-02: si el insert falla (sale_key repetido) el correlativo NO se gasta: no queda hueco", async () => {
  const cid = await company(7); await asBackend();
  await q(`select public.create_einvoice_document($1,'B001',$2::jsonb)`, [cid, fields(U(701))]);              // 1
  await fails(() => q(`select public.create_einvoice_document($1,'B001',$2::jsonb)`, [cid, fields(U(701))]), /duplicate|unique|único/i);
  const c = (await q(`select public.create_einvoice_document($1,'B001',$2::jsonb) d`, [cid, fields(U(702))]))[0].d;
  assert.equal(c.correlativo, 2, "antes de 0056 habría sido 3 (el 2 se perdía)");
  assert.equal((await q(`select last_number from public.einvoice_counters where company_id=$1 and serie='B001'`, [cid]))[0].last_number, 2);
});

test("L-02: una nota de crédito con referencia y motivo se inserta con sus datos", async () => {
  const cid = await company(8); await asBackend();
  const inv = (await q(`select public.create_einvoice_document($1,'F001',$2::jsonb) d`, [cid, fields(U(801), { tipo_doc: "01" })]))[0].d;
  const nc = (await q(`select public.create_einvoice_document($1,'FC01',$2::jsonb) d`, [cid, JSON.stringify({
    sale_key: U(802), transaction_ids: [], tipo_doc: "07", provider: "sunat", ref_document_id: inv.id, ref_number: "F001-1", reason_code: "01", reason: "Anulación",
  })]))[0].d;
  assert.equal(nc.correlativo, 1); assert.equal(nc.ref_document_id, inv.id); assert.equal(nc.reason_code, "01"); assert.deepEqual(nc.transaction_ids, []);
});

// ── L-05 ─────────────────────────────────────────────────────────────────────
test("L-05: respaldo duro en la base: no se pueden crear más de 200 perfiles de empleado por empresa (activos o no)", async () => {
  // Desde 0058 los empleados ACTIVOS los limita el plan (Completo: 4); el tope duro de 200 sigue valiendo para el total,
  // así que se llena con empleados INACTIVOS, que no ocupan lugar del plan.
  const cid = await company(9); await asBackend();
  await q(`insert into auth.users(id,email) select ('00000000-0000-4000-8000-' || lpad((20000 + g)::text, 12, '0'))::uuid, 'm' || g || '@x.pe' from generate_series(1, 201) g`);
  await q(`insert into public.users(id,company_id,name,email,role,active)
           select ('00000000-0000-4000-8000-' || lpad((20000 + g)::text, 12, '0'))::uuid, $1, 'E' || g, 'm' || g || '@x.pe', 'empleado', false from generate_series(1, 200) g`, [cid]);
  await fails(() => q(`insert into public.users(id,company_id,name,email,role,active) values ('00000000-0000-4000-8000-000000020201', $1, 'E201', 'm201@x.pe', 'empleado', false)`, [cid]), /máximo de empleados por empresa/);
  // otra empresa no se ve afectada, y el Dueño (role owner) no cuenta como empleado
  const cid2 = await company(10);
  await q(`insert into public.users(id,company_id,name,email,role) values ('00000000-0000-4000-8000-000000020201', $1, 'E', 'm201@x.pe', 'empleado')`, [cid2]);
});
