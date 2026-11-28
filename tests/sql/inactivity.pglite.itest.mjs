// ─────────────────────────────────────────────────────────────────────────────
// Prueba de la limpieza por inactividad contra un POSTGRES REAL (PGlite, en
// memoria, sin instalar nada) usando el esquema verdadero: migraciones 0001–0035.
//
//   npm i -D @electric-sql/pglite
//   node --test tests/sql/inactivity.pglite.itest.mjs
//
// Lo central que demuestra: borrar la empresa A no toca ni una fila de las demás.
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
const BACKEND = ["companies", "subscriptions", "company_activity", "account_deletion_log", "subscription_audit", "subscription_payments", "users"];

let db;
const q = async (s, p) => (await db.query(s, p)).rows;
const asBackend = () => db.exec(`select set_config('request.jwt.claim.sub','',false)`);   // auth.uid() = NULL (service_role)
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

// ── utilidades de siembra genéricas (guiadas por el esquema real) ─────────────
async function seed(n, name, { employee = true, sub = { status: "trial", plan: "trial" } } = {}) {
  const cid = U(n * 10 + 1), emp = U(n * 10 + 2);
  await q(`insert into auth.users(id,email) values ($1,$2)`, [cid, `d${n}@x.pe`]);
  await q(`insert into public.companies(id,owner_id,name) values ($1,$1,$2)`, [cid, name]);
  await q(`insert into public.users(id,company_id,name,email,role) values ($1,$1,'D','d@x.pe','owner')`, [cid]);
  if (employee) {
    await q(`insert into auth.users(id,email) values ($1,$2)`, [emp, `e${n}@x.pe`]);
    await q(`insert into public.users(id,company_id,name,email,role) values ($1,$2,'E','e@x.pe','empleado')`, [emp, cid]);
  }
  await q(`insert into public.subscriptions(company_id,status,plan,paid_until) values ($1,$2,$3,$4)`, [cid, sub.status, sub.plan, sub.paid_until ?? null]);

  const tabs = (await q(`select table_name from information_schema.columns where table_schema='public' and column_name='company_id'`)).map((r) => r.table_name).filter((t) => !BACKEND.includes(t));
  const fks = await q(`select conrelid::regclass::text t, a.attname col, confrelid::regclass::text ref from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=any(c.conkey) where contype='f' and connamespace='public'::regnamespace`);
  const ordered = [], seen = new Set();
  const visit = (t) => { if (seen.has(t) || !tabs.includes(t)) return; seen.add(t); fks.filter((f) => f.t === t && f.ref !== "companies" && f.ref !== "auth.users").forEach((f) => visit(f.ref)); ordered.push(t); };
  tabs.forEach(visit);
  const last = {}, ov = { type: "venta", status: "En Stock", kind: "entrada", action: "entrada", payment_method: "efectivo", catalog: "almacen" };
  for (const t of ordered) {
    const cols = await q(`select column_name c, data_type d from information_schema.columns where table_schema='public' and table_name=$1 and is_nullable='NO' and column_default is null and is_generated='NEVER'`, [t]);
    const names = [], vals = [];
    for (const { c, d } of cols) {
      const fk = fks.find((f) => f.t === t && f.col === c);
      let v;
      if (c === "company_id") v = cid;
      else if (fk && last[fk.ref]) v = last[fk.ref];
      else if (c === "id" && /char|text/.test(d)) v = `id-${cid}-${t}`;
      else if (t === "electronic_documents" && c === "tipo_doc") v = "03";
      else if (t === "electronic_documents" && c === "status") v = "pending";
      else if (c in ov) v = ov[c];
      else if (d === "uuid") v = U(900000 + Math.floor(Math.random() * 1e6));
      else if (/char|text/.test(d)) v = "x";
      else if (/numeric|integer|double|real|bigint|smallint/.test(d)) v = 1;
      else if (d === "date") v = "2030-01-01";
      else if (/timestamp/.test(d)) v = new Date().toISOString();
      else if (d === "boolean") v = false;
      else if (/json/.test(d)) v = "{}";
      else v = null;
      names.push(`"${c}"`); vals.push(v);
    }
    const hasId = (await q(`select 1 from information_schema.columns where table_schema='public' and table_name=$1 and column_name='id'`, [t])).length > 0;
    last[t] = (await q(`insert into public.${t} (${names.join(",")}) values (${vals.map((_, i) => `$${i + 1}`).join(",")}) returning ${hasId ? "id" : "company_id"} k`, vals))[0].k;
  }
  await ageData(cid);
  return { cid, emp, tabs: tabs.length };
}
// los datos sembrados nacen "hoy": se envejecen para que solo cuenten las señales que cada caso defina
async function ageData(cid, days = 60) {
  const t = await q(`select table_name, array_agg(column_name) cols from information_schema.columns where table_schema='public' and column_name in ('created_at','updated_at') and table_name in (select table_name from information_schema.columns where table_schema='public' and column_name='company_id') group by 1`);
  for (const { table_name, cols } of t) {
    if (BACKEND.includes(table_name)) continue;
    await q(`update public.${table_name} set ${cols.map((c) => `${c} = now() - interval '${days} days'`).join(",")} where company_id=$1`, [cid]);
  }
  await q(`update public.companies set created_at = now() - interval '${days + 30} days' where id=$1`, [cid]);
}
const setActivity = (cid, daysAgo, n23HoursAgo = null) => q(
  `insert into public.company_activity(company_id,last_active_at,notice_23_at) values ($1, now() - ($2 || ' days')::interval, ${n23HoursAgo === null ? "null" : "now() - ($3 || ' hours')::interval"})
   on conflict (company_id) do update set last_active_at=excluded.last_active_at, notice_23_at=excluded.notice_23_at, notice_15_at=null`,
  n23HoursAgo === null ? [cid, String(daysAgo)] : [cid, String(daysAgo), String(n23HoursAgo)]);
const deletable = async (cid) => (await q(`select public.company_still_deletable($1,25,true,24) ok`, [cid]))[0].ok;
async function snapshot(cid) {
  const tabs = (await q(`select table_name from information_schema.columns where table_schema='public' and column_name='company_id' order by 1`)).map((r) => r.table_name);
  const out = {};
  for (const t of tabs) out[t] = (await q(`select count(*)::int n from public.${t} where company_id=$1`, [cid]))[0].n;
  out.auth_users = (await q(`select count(*)::int n from auth.users where id in (select id from public.users where company_id=$1)`, [cid]))[0].n;
  return out;
}
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

// ═════════════════════════════════════════════════════════════════════════════
test("la migración 0035 se puede ejecutar dos veces sin error (idempotente)", async () => {
  await db.exec(fs.readFileSync(path.join(MIG, "0035_inactivity_cleanup.sql"), "utf8"));
});

test("TODA tabla con company_id cuelga de companies con CASCADE (salvo las de contabilidad/bitácora a propósito)", async () => {
  const fks = await q(`select conrelid::regclass::text t from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=any(c.conkey) where contype='f' and confrelid='public.companies'::regclass and a.attname='company_id' and confdeltype='c'`);
  const casc = new Set(fks.map((r) => r.t));
  const tabs = (await q(`select table_name from information_schema.columns where table_schema='public' and column_name='company_id'`)).map((r) => r.table_name);
  const sinCascade = tabs.filter((t) => !casc.has(t)).sort();
  // Se conservan a propósito: pagos y auditoría de suscripción (contabilidad) y la bitácora de borrados.
  assert.deepEqual(sinCascade, ["account_deletion_log", "subscription_audit", "subscription_payments"]);
});

test("AISLAMIENTO REAL: borrar la empresa A no cambia NI UNA fila de B ni C", async () => {
  const A = await seed(1, "A"), B = await seed(2, "B"), C = await seed(3, "C");
  const [bB, bC] = [await snapshot(B.cid), await snapshot(C.cid)];
  assert.ok(sum(bB) > 10, "B tiene datos en todas sus tablas");

  await asBackend();
  const ids = (await q(`select user_id from public.company_deletion_members($1)`, [A.cid])).map((r) => r.user_id);
  assert.deepEqual(ids, [A.emp, A.cid]);                      // empleados primero, dueño al final, y SOLO los de A
  for (const id of ids) await q(`delete from auth.users where id=$1`, [id]);   // = auth.admin.deleteUser

  assert.equal(sum(await snapshot(A.cid)), 0, "A quedó totalmente vacía");
  assert.deepEqual(await snapshot(B.cid), bB);
  assert.deepEqual(await snapshot(C.cid), bC);
});

test("quién es borrable: solo la verdaderamente inactiva y avisada; el resto, protegido", async () => {
  const S = {
    A: await seed(11, "A inactiva 26d + aviso"),
    B: await seed(12, "B activa hoy"),
    C: await seed(13, "C inactiva 10d"),
    D: await seed(14, "D 30d pero con suscripción vigente", { sub: { status: "active", plan: "monthly", paid_until: new Date(Date.now() + 10 * 864e5).toISOString() } }),
    E: await seed(15, "E dueña admin de plataforma"),
    F: await seed(16, "F 30d en tabla pero un empleado inició sesión ayer"),
    G: await seed(17, "G 30d en tabla pero registró ventas ayer"),
    H: await seed(18, "H avisada pero volvió"),
    I: await seed(19, "I aviso VIEJO (anterior a su última actividad)"),
    J: await seed(20, "J aviso de hace 10 h (aún no pasan 24 h)"),
  };
  await setActivity(S.A.cid, 26, 48);
  await setActivity(S.B.cid, 0);
  await setActivity(S.C.cid, 10);
  await setActivity(S.D.cid, 30, 48);
  await q(`insert into public.platform_admins(user_id,note) values ($1,'soporte')`, [S.E.cid]); await setActivity(S.E.cid, 30, 48);
  await setActivity(S.F.cid, 30, 48); await q(`update auth.users set last_sign_in_at = now() - interval '1 day' where id=$1`, [S.F.emp]);
  await setActivity(S.G.cid, 30, 48); await q(`update public.transactions set created_at = now() - interval '1 day' where company_id=$1`, [S.G.cid]);
  await setActivity(S.H.cid, 30, 48);
  await q(`update public.company_activity set notice_23_at = now() - interval '40 days' where company_id=$1`, [S.I.cid]); await setActivity(S.I.cid, 30); await q(`update public.company_activity set notice_23_at = now() - interval '40 days' where company_id=$1`, [S.I.cid]);
  await setActivity(S.J.cid, 30, 10);

  await asUser(S.H.cid); await q(`select public.touch_company_activity()`); await asBackend();   // H vuelve a abrir la app

  const result = Object.fromEntries(await Promise.all(Object.entries(S).map(async ([k, s]) => [k, await deletable(s.cid)])));
  assert.deepEqual(result, { A: true, B: false, C: false, D: false, E: false, F: false, G: false, H: false, I: false, J: false });

  // el aviso viejo (I) no cuenta como aviso: la lista de candidatas lo muestra SIN aviso 23, así recibirá uno nuevo
  const cand = await q(`select company_name, notice_23_at is not null n23 from public.inactive_company_candidates(15,true)`);
  assert.equal(cand.find((r) => r.company_name.startsWith("I "))?.n23, false);
  assert.ok(!cand.some((r) => r.company_name.startsWith("B ") || r.company_name.startsWith("C ")));
});

test("latido: el empleado actualiza SU empresa y ninguna otra; usuarios inactivos o desconocidos no hacen nada", async () => {
  const A = await seed(31, "A"), B = await seed(32, "B");
  await setActivity(A.cid, 20); await setActivity(B.cid, 20);
  await q(`update public.company_activity set notice_15_at = now() - interval '2 days' where company_id=$1`, [A.cid]);

  await asUser(A.emp); await q(`select public.touch_company_activity()`);
  const a = (await q(`select (now() - last_active_at) < interval '1 minute' fresh, notice_15_at from public.company_activity where company_id=$1`, [A.cid]))[0];
  const b = (await q(`select (now() - last_active_at) > interval '19 days' old from public.company_activity where company_id=$1`, [B.cid]))[0];
  assert.equal(a.fresh, true); assert.equal(a.notice_15_at, null, "volver reinicia los avisos");
  assert.equal(b.old, true, "la otra empresa no se actualizó");

  await q(`update public.users set active=false where id=$1`, [B.emp]);
  await asUser(B.emp); await q(`select public.touch_company_activity()`);
  await asUser(U(999999)); await q(`select public.touch_company_activity()`);
  await asBackend();
  assert.equal((await q(`select (now() - last_active_at) > interval '19 days' old from public.company_activity where company_id=$1`, [B.cid]))[0].old, true);
});

test("latido: llamadas seguidas (<30 min) no reescriben la fila", async () => {
  const A = await seed(41, "A"); await setActivity(A.cid, 0);
  const t1 = (await q(`select updated_at from public.company_activity where company_id=$1`, [A.cid]))[0].updated_at;
  await asUser(A.cid); await q(`select public.touch_company_activity()`); await asBackend();
  const t2 = (await q(`select updated_at from public.company_activity where company_id=$1`, [A.cid]))[0].updated_at;
  assert.equal(new Date(t1).getTime(), new Date(t2).getTime());
});

test("company_deletion_members se niega si hay un admin de plataforma o el dueño de otra empresa entre los miembros", async () => {
  const A = await seed(51, "A"), B = await seed(52, "B");
  await q(`insert into public.platform_admins(user_id,note) values ($1,'soporte')`, [A.emp]);
  await assert.rejects(q(`select * from public.company_deletion_members($1)`, [A.cid]), /administrador de plataforma/);
  await q(`delete from public.platform_admins where user_id=$1`, [A.emp]);

  // Un miembro de A que además es dueño de B. La base YA lo impide (trigger "No se puede mover un
  // usuario a otra empresa"); para probar nuestra segunda guardia se desactivan los triggers solo aquí.
  await assert.rejects(q(`update public.users set company_id=$1 where id=$2`, [A.cid, B.cid]), /No se puede mover un usuario/);
  await db.exec(`set session_replication_role = replica`);
  await q(`update public.users set company_id=$1 where id=$2`, [A.cid, B.cid]);
  await db.exec(`set session_replication_role = origin`);
  await assert.rejects(q(`select * from public.company_deletion_members($1)`, [A.cid]), /dueño de otra empresa/);
  await db.exec(`set session_replication_role = replica`);
  await q(`update public.users set company_id=$1 where id=$1`, [B.cid]);
  await db.exec(`set session_replication_role = origin`);
  await assert.rejects(q(`select * from public.company_deletion_members($1)`, [U(777777)]), /no existe/);
});

test("permisos: anon y authenticated NO pueden ejecutar nada de lo destructivo; authenticated sí el latido", async () => {
  const fns = ["inactive_company_candidates(15,true)", `mark_inactivity_notice('${U(1)}',15)`, `company_still_deletable('${U(1)}',25,true,24)`, `company_deletion_members('${U(1)}')`, `company_last_seen('${U(1)}')`];
  for (const role of ["anon", "authenticated"]) {
    for (const f of fns) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query(`select * from public.${f}`), /permission denied/, `${role} no debe poder ${f}`);
      await db.exec(`reset role`);
    }
  }
  await db.exec(`set role anon`);
  await assert.rejects(db.query(`select public.touch_company_activity()`), /permission denied/);
  await db.exec(`reset role; set role authenticated`);
  await db.query(`select public.touch_company_activity()`);
  await db.exec(`reset role`);
  // y las tablas nuevas son invisibles para el cliente
  await db.exec(`set role authenticated`);
  await assert.rejects(db.query(`select * from public.company_activity`), /permission denied/);
  await assert.rejects(db.query(`select * from public.account_deletion_log`), /permission denied/);
  await db.exec(`reset role`);
});

// ═════════════════════════════════════════════════════════════════════════════
// DE PUNTA A PUNTA: el handler real del cron + el SQL real, con varias empresas.
test("E2E: un cron real avisa a la de 15 d, avisa a la de 23 d, borra SOLO a la de 25 d y no toca a las activas", async () => {
  const { createHandler } = await import("../../api/cron-inactive-accounts.js");

  // adaptador mínimo cliente-Supabase → PGlite (rpc + auth.admin.deleteUser + companies.delete + insert de bitácora)
  const admin = {
    rpc: async (fn, args = {}) => {
      const keys = Object.keys(args);
      try {
        const r = await db.query(`select * from public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")})`, keys.map((k) => args[k]));
        const scalar = r.fields.length === 1 && r.fields[0].name === fn;
        return { data: scalar ? r.rows[0][fn] : r.rows, error: null };
      } catch (e) { return { data: null, error: { message: e.message } }; }
    },
    auth: { admin: { deleteUser: async (id) => { await db.query(`delete from auth.users where id=$1`, [id]); return { error: null }; } } },
    from: (t) => ({
      delete: () => ({ eq: async (c, v) => { await db.query(`delete from public.${t} where ${c}=$1`, [v]); return { error: null }; } }),
      insert: async (row) => { const k = Object.keys(row); await db.query(`insert into public.${t}(${k.join(",")}) values (${k.map((_, i) => `$${i + 1}`).join(",")})`, k.map((x) => row[x])); return { error: null }; },
    }),
  };

  await asBackend(); await q(`delete from auth.users`);     // base limpia: las empresas de las pruebas anteriores también serían candidatas
  const D15 = await seed(61, "Empresa 15 días"), D23 = await seed(62, "Empresa 23 días"), D25 = await seed(63, "Empresa 25 días");
  const ACT = await seed(64, "Empresa activa"), NEW = await seed(65, "Empresa recién creada");
  await setActivity(D15.cid, 15); await setActivity(D23.cid, 23); await setActivity(D25.cid, 27, 50);
  await setActivity(ACT.cid, 0);  await setActivity(NEW.cid, 1);
  const before = { act: await snapshot(ACT.cid), neu: await snapshot(NEW.cid), d15: await snapshot(D15.cid), d23: await snapshot(D23.cid) };

  const emails = [];
  const mk = () => createHandler({
    getAdmin: () => admin,
    env: { CRON_SECRET: "k", INACTIVITY_DRY_RUN: "false", APP_URL: "https://app.example.pe" },
    emailReady: () => true,
    sendEmail: async (m) => { emails.push(m); return true; },
    alert: async () => {}, log: { info() {}, warn() {}, error() {} },
  });
  const call = async () => { const res = { body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} }; await mk()({ method: "GET", headers: { authorization: "Bearer k" } }, res); return res.body; };

  const r1 = await call();
  assert.deepEqual([r1.noticed15, r1.noticed23, r1.deleted, r1.failed], [1, 1, 1, 0]);
  assert.equal(emails.length, 2);
  assert.ok(emails.some((m) => /10 días/.test(m.subject)), "aviso del día 15: quedan 10 días");
  assert.ok(emails.some((m) => /Último aviso.*2 días/.test(m.subject)), "aviso del día 23: quedan 2 días");

  // Lo único que queda de la empresa borrada es su fila de bitácora (sin datos personales), a propósito.
  const left = Object.entries(await snapshot(D25.cid)).filter(([, n]) => n > 0);
  assert.deepEqual(left, [["account_deletion_log", 1]], "la de 25 días se borró por completo; solo queda la bitácora");
  assert.deepEqual(await snapshot(ACT.cid), before.act, "la activa quedó idéntica");
  assert.deepEqual(await snapshot(NEW.cid), before.neu, "la nueva quedó idéntica");
  assert.deepEqual(await snapshot(D15.cid), before.d15, "la de 15 días conserva TODOS sus datos (solo recibió aviso)");
  assert.deepEqual(await snapshot(D23.cid), before.d23, "la de 23 días conserva TODOS sus datos (solo recibió aviso)");
  assert.equal((await q(`select count(*)::int n from public.account_deletion_log where company_id=$1`, [D25.cid]))[0].n, 1);

  // Segunda ejecución el mismo día: no repite avisos ni borra nada más.
  const r2 = await call();
  assert.deepEqual([r2.noticed15, r2.noticed23, r2.deleted], [0, 0, 0]);
  assert.equal(emails.length, 2);
});
