// ─────────────────────────────────────────────────────────────────────────────
// Pruebas (Postgres real en memoria, PGlite) de los planes Básico / Completo (migración 0058).
//   node --test tests/sql/plans.pglite.itest.mjs
// ─────────────────────────────────────────────────────────────────────────────
import test, { before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PLANS } from "../../src/config/plans.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const MIG = path.resolve(here, "../../supabase/migrations");
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let db;
const q = async (s, p) => (await db.query(s, p)).rows;
const fails = async (fn, re) => { await assert.rejects(fn, re); };

before(async () => {
  db = new PGlite();
  await db.exec(fs.readFileSync(path.join(here, "stubs.sql"), "utf8")
    .replace("create table auth.users(id uuid primary key, email text);",
      "create table auth.users(id uuid primary key, email text, last_sign_in_at timestamptz, encrypted_password text, raw_user_meta_data jsonb default '{}'::jsonb);")
    .replace("create table auth.users(id uuid primary key, email text, last_sign_in_at timestamptz);",
      "create table auth.users(id uuid primary key, email text, last_sign_in_at timestamptz, encrypted_password text, raw_user_meta_data jsonb default '{}'::jsonb);"));
  for (const f of fs.readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) {
    try { await db.exec(fs.readFileSync(path.join(MIG, f), "utf8").replace(/create extension if not exists \w+[^;]*;/gi, "")); }
    catch (e) { if (!/products_unit_type_check/.test(e.message)) throw new Error(`${f}: ${e.message}`); }
  }
  await db.exec(`select set_config('request.jwt.claim.sub','',false)`);   // como backend (service_role)
});

let seq = 0;
/** Empresa con Dueño y suscripción de prueba (tier por defecto). `tier` opcional la deja en ese plan. */
async function company(tier) {
  const n = ++seq, cid = U(n * 10 + 1);
  await q(`insert into auth.users(id,email) values ($1,$2)`, [cid, `o${n}@x.pe`]);
  await q(`insert into public.companies(id,owner_id,name) values ($1,$1,$2)`, [cid, `Emp ${n}`]);
  await q(`insert into public.users(id,company_id,name,email,role) values ($1,$1,'D','d@x.pe','owner')`, [cid]);
  await q(`insert into public.subscriptions(company_id,status,plan) values ($1,'trial','trial')`, [cid]);
  if (tier) await q(`update public.subscriptions set tier=$2 where company_id=$1`, [cid, tier]);
  return cid;
}
let empSeq = 0;
async function employee(cid, { active = true } = {}) {
  const id = U(500000 + ++empSeq);
  await q(`insert into auth.users(id,email) values ($1,$2)`, [id, `e${empSeq}@x.pe`]);
  await q(`insert into public.users(id,company_id,name,email,role,active) values ($1,$2,'E','e@x.pe','empleado',$3)`, [id, cid, active]);
  return id;
}
const addProducts = (cid, n) => q(`insert into public.products(company_id,name) select $1, 'P' || g from generate_series(1,$2::int) g`, [cid, n]);
const count = async (t, cid) => Number((await q(`select count(*)::int n from public.${t} where company_id=$1`, [cid]))[0].n);
const tierOf = async (cid) => (await q(`select tier from public.subscriptions where company_id=$1`, [cid]))[0].tier;
const pay = (cid, id, tier, extra = "") =>
  q(`select public.apply_subscription_payment($1,'culqi',$2,$3,'PEN',30,null,$4) r`, [cid, id, tier === "basico" ? 6299 : 7599, tier]);

test("plan_limit en SQL coincide con src/config/plans.js", async () => {
  for (const p of Object.values(PLANS)) {
    const sql = async (kind) => (await q(`select public.plan_limit($1,$2) v`, [p.id, kind]))[0].v;
    assert.equal(await sql("products"), p.maxProducts, `${p.id} productos`);
    assert.equal(await sql("locations"), p.maxLocations, `${p.id} ubicaciones`);
    assert.equal(await sql("employees"), p.maxEmployees, `${p.id} empleados`);
    assert.equal(await sql("suppliers"), p.suppliers ? null : 0, `${p.id} proveedores`);
    assert.equal(await sql("warehouse_products"), p.maxWarehouseProducts, `${p.id} productos de almacén`);
  }
  assert.equal((await q(`select public.plan_limit('raro','employees') v`))[0].v, PLANS.completo.maxEmployees, "plan desconocido = completo");
});

test("las suscripciones existentes y las nuevas (prueba gratis) quedan en Completo", async () => {
  const cid = await company();
  assert.equal(await tierOf(cid), "completo");
  await fails(() => q(`update public.subscriptions set tier='gold' where company_id=$1`, [cid]), /subscriptions_tier_check/);
});

test("Básico: hasta 200 productos; el 201 se rechaza con mensaje claro. Completo no tiene tope", async () => {
  const b = await company("basico");
  await addProducts(b, 200);
  await fails(() => addProducts(b, 1), /Tu plan Básico permite hasta 200 productos/);
  assert.equal(await count("products", b), 200);
  const c = await company("completo");
  await addProducts(c, 250);
  assert.equal(await count("products", c), 250);
});

test("Básico: el módulo Almacén no está incluido (ubicaciones y productos de almacén se rechazan)", async () => {
  const b = await company("basico");
  await fails(() => q(`insert into public.warehouse_locations(company_id,name) values ($1,'Pasillo')`, [b]), /no incluye el módulo Almacén/);
  await fails(() => q(`insert into public.warehouse_products(company_id,name) values ($1,'Arroz')`, [b]), /no incluye el módulo Almacén/);
});

test("Completo: hasta 3 ubicaciones; la cuarta se rechaza", async () => {
  const c = await company("completo");
  for (const n of ["A", "B", "C"]) await q(`insert into public.warehouse_locations(company_id,name) values ($1,$2)`, [c, n]);
  await fails(() => q(`insert into public.warehouse_locations(company_id,name) values ($1,'D')`, [c]), /hasta 3 ubicaciones/);
  await q(`insert into public.warehouse_products(company_id,name) values ($1,'Arroz')`, [c]);   // el Almacén sí funciona
});

test("Básico: Dueño + 1 empleado (0062); el segundo se rechaza con mensaje claro; desactivar al actual libera el lugar", async () => {
  const b = await company("basico");
  const first = await employee(b);
  await fails(() => employee(b), /Tu plan Básico permite hasta 1 empleado activo \(2 usuarios contando al Dueño\)/);
  assert.equal(await count("users", b), 2);
  await q(`update public.users set active=false where id=$1`, [first]);
  await employee(b);                                       // ya hay lugar
  await fails(() => q(`update public.users set active=true where id=$1`, [first]), /hasta 1 empleado activo/);
});

test("Completo: Dueño + 4 empleados activos; el quinto se rechaza; desactivar uno libera el lugar; reactivar respeta el tope", async () => {
  const c = await company("completo");
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push(await employee(c));
  await fails(() => employee(c), /hasta 4 empleados activos \(5 usuarios contando al Dueño\)/);
  await q(`update public.users set active=false where id=$1`, [ids[0]]);
  const extra = await employee(c);                       // ya hay lugar
  await fails(() => q(`update public.users set active=true where id=$1`, [ids[0]]), /hasta 4 empleados activos/);
  await q(`update public.users set active=false where id=$1`, [extra]);
  await q(`update public.users set active=true where id=$1`, [ids[0]]);   // ahora sí
  assert.equal(await count("users", c), 1 + 5);
  // un empleado inactivo no ocupa lugar: se pueden crear inactivos aun con el cupo lleno
  await employee(c, { active: false });
});

test("clientes actuales por encima de los límites nuevos: conservan lo que tienen pero no pueden agregar más", async () => {
  const c = await company("completo");
  await q(`alter table public.users disable trigger users_max_employees`);
  for (let i = 0; i < 6; i++) await employee(c);          // 6 > 4: venían de antes de los planes
  await q(`alter table public.users enable trigger users_max_employees`);
  await fails(() => employee(c), /hasta 4 empleados activos/);
  // renovar el MISMO plan no se bloquea por exceder los límites
  const r = (await pay(c, "chg_grand_1", "completo"))[0].r;
  assert.equal(r.tier, "completo");
  assert.equal(await count("users", c), 1 + 6, "no se borra nada");
});

test("plan_change_blockers: solo evalúa cuando el plan cambia y explica qué falta", async () => {
  const c = await company("completo");
  await addProducts(c, 250);
  await q(`insert into public.warehouse_locations(company_id,name) values ($1,'A')`, [c]);
  await employee(c); await employee(c);
  const b = (await q(`select public.plan_change_blockers($1,'basico') r`, [c]))[0].r;
  assert.deepEqual(b.map((x) => x.code).sort(), ["employees", "products", "warehouse"]);
  assert.match(b.find((x) => x.code === "products").message, /Tienes 250 productos y el plan Básico permite 200\. Elimina 50/);
  assert.match(b.find((x) => x.code === "employees").message, /Tienes 2 empleados activos y el plan Básico permite 1\. Desactiva 1 para poder cambiar/);
  assert.deepEqual((await q(`select public.plan_change_blockers($1,'completo') r`, [c]))[0].r, [], "mismo plan: nada que comprobar");
  await fails(() => q(`select public.plan_change_blockers($1,'oro')`, [c]), /Plan desconocido/);
});

test("apply_subscription_payment: guarda el plan pagado; bloquea bajar a Básico si no cumple; deja cambiar cuando cumple", async () => {
  const c = await company("completo");
  await addProducts(c, 201);
  await fails(() => pay(c, "chg_down_1", "basico"), /No se puede cambiar al plan Básico: Tienes 201 productos/);
  assert.equal(await tierOf(c), "completo", "no cambió nada");
  assert.equal(await count("subscription_payments", c), 0, "el rechazo no deja cobro a medias (la función corre en una transacción)");
  await q(`delete from public.products where company_id=$1 and name in ('P1')`, [c]);   // 200
  const r = (await pay(c, "chg_down_2", "basico"))[0].r;
  assert.equal(r.tier, "basico");
  assert.equal(await tierOf(c), "basico");
  // y ahora el tope de Básico rige
  await fails(() => addProducts(c, 1), /hasta 200 productos/);
  // volver a Completo siempre se puede; lo que quedaba de Básico se convierte a Completo (0059) y se suman los 30 días pagados
  const up = (await pay(c, "chg_up_1", "completo"))[0].r;
  assert.equal(up.tier, "completo");
  const days = (await q(`select extract(epoch from (paid_until - now()))/86400 d from public.subscriptions where company_id=$1`, [c]))[0].d;
  assert.ok(Math.abs(days - (30 * 6299 / 7599 + 30)) < 0.05, `30 días de Básico valen ~24.9 de Completo, más 30: ${days}`);
  const audit = (await q(`select details from public.subscription_audit where company_id=$1 and action='payment_applied' order by id`, [c])).map((r) => r.details);
  assert.deepEqual(audit.map((a) => [a.tier_before, a.tier_after]), [["completo", "basico"], ["basico", "completo"]]);
});

test("apply_subscription_payment: sin p_tier usa el plan guardado en el cobro; y es idempotente", async () => {
  const c = await company("completo");
  const [{ id }] = await q(`insert into public.subscription_payments(company_id,gateway,token_id,amount_cents,currency_code,status,tier)
                            values ($1,'culqi','tok1',6299,'PEN','charged','basico') returning id`, [c]);
  const r1 = (await q(`select public.apply_subscription_payment($1,'culqi','chg_row_1',6299,'PEN',30,$2) r`, [c, id]))[0].r;
  assert.equal(r1.tier, "basico");
  assert.equal(await tierOf(c), "basico");
  const r2 = (await q(`select public.apply_subscription_payment($1,'culqi','chg_row_1',6299,'PEN',30,$2) r`, [c, id]))[0].r;
  assert.equal(r2.already_applied, true);
  const d = (await q(`select extract(epoch from (paid_until - now()))/86400 d from public.subscriptions where company_id=$1`, [c]))[0].d;
  assert.ok(d > 29 && d < 31, "el reintento no regala días");
});

test("las llamadas antiguas (6 y 7 argumentos) siguen funcionando y no cambian el plan", async () => {
  const c = await company("basico");
  const r = (await q(`select public.apply_subscription_payment($1,'culqi','chg_old_1',6299,'PEN',30) r`, [c]))[0].r;
  assert.equal(r.tier, "basico");
  assert.equal(await tierOf(c), "basico");
});

test("empresa sin suscripción: el primer pago crea la fila con el plan pagado", async () => {
  const n = ++seq, cid = U(n * 10 + 1);
  await q(`insert into auth.users(id,email) values ($1,$2)`, [cid, `s${n}@x.pe`]);
  await q(`insert into public.companies(id,owner_id,name) values ($1,$1,'Sin sub')`, [cid]);
  const r = (await pay(cid, "chg_nosub", "basico"))[0].r;
  assert.equal(r.tier, "basico");
  assert.equal(await tierOf(cid), "basico");
});

const daysLeft = async (cid) => Number((await q(`select extract(epoch from (paid_until - now()))/86400 d from public.subscriptions where company_id=$1`, [cid]))[0].d);

test("0059: precios en SQL = src/config/plans.js", async () => {
  for (const p of Object.values(PLANS)) {
    assert.equal((await q(`select public.plan_price_cents($1) v`, [p.id]))[0].v, Math.round(p.amountSoles * 100), p.id);
  }
});

test("0059: prepagar varios meses de Básico y pagar UN mes de Completo ya no deja todo en Completo", async () => {
  const c = await company("completo");
  await pay(c, "pre_1", "basico"); await pay(c, "pre_2", "basico"); await pay(c, "pre_3", "basico");   // 90 días de Básico
  assert.ok(Math.abs(await daysLeft(c) - 90) < 0.05, "renovar el mismo plan suma sin convertir");
  await pay(c, "pre_up", "completo");
  const d = await daysLeft(c);
  const justo = 90 * 6299 / 7599 + 30;                  // ≈ 104.6, no 120
  assert.ok(Math.abs(d - justo) < 0.05, `esperaba ~${justo.toFixed(1)} y quedaron ${d.toFixed(1)}`);
  assert.ok(d < 110, "antes del arreglo habrían sido 120 días de Completo por S/ 252.96");
  const audit = (await q(`select details from public.subscription_audit where company_id=$1 and action='payment_applied' order by id`, [c])).map((r) => r.details.days_converted);
  assert.deepEqual(audit, [false, false, false, true], "solo el cambio de plan convierte");
});

test("0059: bajar a Básico convierte al revés (lo que queda de Completo rinde más días de Básico)", async () => {
  const c = await company("completo");
  await pay(c, "dn_1", "completo");
  await pay(c, "dn_2", "basico");
  const d = await daysLeft(c);
  assert.ok(Math.abs(d - (30 * 7599 / 6299 + 30)) < 0.05, `~66.2 días, quedaron ${d.toFixed(1)}`);
  assert.equal(await tierOf(c), "basico");
});

test("0059: pagar con la suscripción vencida o en prueba no convierte nada (no hay días que convertir)", async () => {
  const c = await company();                       // prueba gratis
  await pay(c, "tr_1", "basico");
  assert.ok(Math.abs(await daysLeft(c) - 30) < 0.05);
  await q(`update public.subscriptions set paid_until = now() - interval '2 days', status='active' where company_id=$1`, [c]);
  await pay(c, "tr_2", "completo");
  assert.ok(Math.abs(await daysLeft(c) - 30) < 0.05, "vencida: empieza hoy, sin crédito");
});

test("0060: Básico no puede crear proveedores ni ventas a proveedor; Completo sí; los datos previos se conservan", async () => {
  const mkSupplier = (cid) => q(`insert into public.suppliers(company_id,name) values ($1,'Prov')`, [cid]);
  const mkSale = (cid) => q(`insert into public.supplier_sales(company_id,supplier,product,qty) values ($1,'Prov','X',1)`, [cid]);
  const c = await company("completo");
  await mkSupplier(c); await mkSale(c);                       // Completo: permitido
  await pay(c, "sup_down", "basico");                          // bajar a Básico no se bloquea por tener proveedores
  assert.equal(await count("suppliers", c), 1, "conserva lo que tenía");
  await fails(() => mkSupplier(c), /no incluye el módulo Proveedores/);
  await fails(() => mkSale(c), /no incluye el módulo Proveedores/);
  assert.equal(await count("suppliers", c), 1);
  await pay(c, "sup_up", "completo");
  await mkSupplier(c);                                         // al volver a Completo, de nuevo
  assert.equal(await count("suppliers", c), 2);
});

test("0061: los días de prueba que quedan se suman al primer pago (en cualquier plan)", async () => {
  for (const plan of ["completo", "basico"]) {
    const c = await company();
    await q(`update public.subscriptions set trial_ends_at = now() + interval '5 days' where company_id=$1`, [c]);
    await pay(c, `trial_${plan}`, plan);
    const d = await daysLeft(c);
    assert.ok(Math.abs(d - 35) < 0.05, `${plan}: 5 de prueba + 30 pagados, quedaron ${d.toFixed(2)}`);
    const flag = (await q(`select details->>'trial_days_added' f from public.subscription_audit where company_id=$1 and action='payment_applied'`, [c]))[0].f;
    assert.equal(flag, "true");
  }
});

test("0061: una prueba ya vencida no suma, y a partir del segundo pago no se vuelve a sumar", async () => {
  const c = await company();
  await q(`update public.subscriptions set trial_ends_at = now() - interval '3 days' where company_id=$1`, [c]);
  await pay(c, "tv_1", "completo");
  assert.ok(Math.abs(await daysLeft(c) - 30) < 0.05, "prueba vencida: solo los 30 pagados");
  const c2 = await company();
  await q(`update public.subscriptions set trial_ends_at = now() + interval '5 days' where company_id=$1`, [c2]);
  await pay(c2, "tv_2a", "completo"); await pay(c2, "tv_2b", "completo");
  assert.ok(Math.abs(await daysLeft(c2) - 65) < 0.05, "5 + 30 + 30, la prueba se cuenta una sola vez");
});

test("seguridad: toda tabla pública tiene RLS y ninguna función SECURITY DEFINER la puede ejecutar anon", async () => {
  const noRls = await q(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
                         where n.nspname='public' and c.relkind='r' and not c.relrowsecurity`);
  assert.deepEqual(noRls, [], "tablas sin RLS");
  const anon = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                        where n.nspname='public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')`);
  assert.deepEqual(anon, [], "funciones SECURITY DEFINER ejecutables por anon");
  const noPath = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                          where n.nspname='public' and p.prosecdef
                            and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')`);
  assert.deepEqual(noPath, [], "SECURITY DEFINER sin search_path fijo");
});

test("0063: Almacén admite hasta 300 productos; el 301 se rechaza; eliminar uno libera el lugar; el tope es por empresa", async () => {
  const c = await company("completo");
  const other = await company("completo");
  await q(`insert into public.warehouse_products(company_id,name) select $1, 'P'||g from generate_series(1,300) g`, [c]);
  assert.equal(await count("warehouse_products", c), 300);
  await fails(() => q(`insert into public.warehouse_products(company_id,name) values ($1,'P301')`, [c]), /hasta 300 productos en el Almacén/);
  await q(`insert into public.warehouse_products(company_id,name) values ($1,'Otra empresa')`, [other]);   // otra empresa, sin efecto
  await q(`delete from public.warehouse_products where id = (select id from public.warehouse_products where company_id=$1 limit 1)`, [c]);
  await q(`insert into public.warehouse_products(company_id,name) values ($1,'P301')`, [c]);
  assert.equal(await count("warehouse_products", c), 300);
});

test("0063: quien ya tenía más de 300 en el Almacén los conserva y puede renovar, pero no agregar", async () => {
  const c = await company("completo");
  await q(`alter table public.warehouse_products disable trigger warehouse_products_plan_limit`);
  await q(`insert into public.warehouse_products(company_id,name) select $1, 'P'||g from generate_series(1,320) g`, [c]);
  await q(`alter table public.warehouse_products enable trigger warehouse_products_plan_limit`);
  await fails(() => q(`insert into public.warehouse_products(company_id,name) values ($1,'Nuevo')`, [c]), /hasta 300 productos/);
  assert.equal((await pay(c, "wh_renew", "completo"))[0].r.tier, "completo");
  assert.equal(await count("warehouse_products", c), 320, "no se borra nada");
});
