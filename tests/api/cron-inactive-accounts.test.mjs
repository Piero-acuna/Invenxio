import test from "node:test";
import assert from "node:assert/strict";
import { createHandler, decideAction, DAYS } from "../../api/cron-inactive-accounts.js";
import { buildInactivityNotice } from "../../api/_inactivityEmail.js";
import { makeRes, makeReq } from "./helpers.mjs";

const SECRET = "s3cret";
const OWNER = "aaaaaaaa-0000-4000-8000-000000000001";
const EMP = "aaaaaaaa-0000-4000-8000-000000000002";
const CO = "cccccccc-0000-4000-8000-000000000001";
const HOUR = 3_600_000;
const NOW = Date.parse("2030-01-31T12:00:00Z");
const ago = (h) => new Date(NOW - h * HOUR).toISOString();

const row = (o = {}) => ({ company_id: CO, owner_id: OWNER, owner_email: "dueno@x.pe", company_name: "Bodega Pepe", days_inactive: 15, notice_15_at: null, notice_23_at: null, ...o });

// Directorio multi-empresa: cada empresa tiene sus miembros; el último de la lista es el dueño.
const OWNER_B = "bbbbbbbb-0000-4000-8000-000000000001", EMP_B = "bbbbbbbb-0000-4000-8000-000000000002", CO_B = "cccccccc-0000-4000-8000-0000000000b1";
const DIRECTORY = { [CO]: [EMP, OWNER], [CO_B]: [EMP_B, OWNER_B] };

function fakeAdmin({ rows = [row()], deletable = true, deleteUserError = null, directory = DIRECTORY, membersError = null, membersOverride = null } = {}) {
  const st = { rpc: [], deletedUsers: [], companyDeletes: [], logs: [] };
  return {
    st,
    rpc: async (name, args) => {
      st.rpc.push({ name, args });
      if (name === "inactive_company_candidates") return { data: rows, error: null };
      if (name === "company_still_deletable") return { data: typeof deletable === "function" ? deletable(args) : deletable, error: null };
      if (name === "mark_inactivity_notice") return { data: null, error: null };
      if (name === "company_deletion_members") {
        if (membersError) return { data: null, error: membersError };
        const ids = membersOverride ?? directory[args.p_company] ?? [];
        return { data: ids.map((user_id) => ({ user_id })), error: null };
      }
      throw new Error("rpc inesperada " + name);
    },
    from: (t) => ({
      delete: () => ({ eq: async (_k, v) => { st.companyDeletes.push(v); return { error: null }; } }),
      insert: async (r) => { st.logs.push({ t, r }); return { error: null }; },
    }),
    auth: { admin: { deleteUser: async (id) => { st.deletedUsers.push(id); return { error: deleteUserError }; } } },
  };
}

async function run({ admin = fakeAdmin(), env = {}, mail = true, sendOk = true, auth = `Bearer ${SECRET}`, method = "GET" } = {}) {
  const emails = [], alerts = [], logs = { info: [], warn: [], error: [] };
  const deps = {
    getAdmin: () => admin,
    env: { CRON_SECRET: SECRET, INACTIVITY_DRY_RUN: "false", APP_URL: "https://app.example.pe", ...env },
    emailReady: () => mail,
    sendEmail: async (m) => { emails.push(m); return sendOk; },
    alert: async (e, f) => { alerts.push({ e, f }); },
    log: { info: (...a) => logs.info.push(a), warn: (...a) => logs.warn.push(a), error: (...a) => logs.error.push(a) },
    now: () => NOW,
  };
  const res = makeRes();
  await createHandler(deps)(makeReq(undefined, method, { authorization: auth }), res);
  return { res, admin, emails, alerts, logs };
}

// ── decideAction (reglas 15 / 23 / 25) ────────────────────────────────────────
test("decideAction: antes del día 15 no hace nada", () => {
  assert.equal(decideAction(row({ days_inactive: 14 }), NOW), null);
});
test("decideAction: día 15 → aviso 1 (una sola vez)", () => {
  assert.equal(decideAction(row({ days_inactive: 15 }), NOW), "notice15");
  assert.equal(decideAction(row({ days_inactive: 18, notice_15_at: ago(72) }), NOW), null);
});
test("decideAction: día 23 → aviso 2 (una sola vez), aunque no se haya mandado el del 15", () => {
  assert.equal(decideAction(row({ days_inactive: 23, notice_15_at: ago(200) }), NOW), "notice23");
  assert.equal(decideAction(row({ days_inactive: 23 }), NOW), "notice23");
  assert.equal(decideAction(row({ days_inactive: 24, notice_23_at: ago(24) }), NOW), null);
});
test("decideAction: día 25 SIN aviso 2 → manda el aviso, nunca borra", () => {
  assert.equal(decideAction(row({ days_inactive: 25 }), NOW), "notice23");
  assert.equal(decideAction(row({ days_inactive: 40 }), NOW), "notice23");
});
test("decideAction: día 25 con aviso 2 de hace ≥ 24 h → borra; de hace menos → espera", () => {
  assert.equal(decideAction(row({ days_inactive: 25, notice_23_at: ago(48) }), NOW), "delete");
  assert.equal(decideAction(row({ days_inactive: 25, notice_23_at: ago(23) }), NOW), null);
});

// ── handler ───────────────────────────────────────────────────────────────────
test("sin CRON_SECRET configurado → 500 y no toca nada", async () => {
  const { res, admin } = await run({ env: { CRON_SECRET: "" } });
  assert.equal(res.statusCode, 500);
  assert.equal(admin.st.rpc.length, 0);
});
test("secreto incorrecto o ausente → 401", async () => {
  for (const auth of ["Bearer otro", "", `Bearer ${SECRET}x`]) {
    const { res, admin } = await run({ auth });
    assert.equal(res.statusCode, 401);
    assert.equal(admin.st.rpc.length, 0);
  }
});
test("método no permitido → 405", async () => {
  assert.equal((await run({ method: "DELETE" })).res.statusCode, 405);
});

test("SIMULACRO por defecto: no envía correos, no marca, no borra", async () => {
  const admin = fakeAdmin({ rows: [row({ days_inactive: 25, notice_23_at: ago(48) }), row({ company_id: "x", days_inactive: 15 })] });
  const { res, emails } = await run({ admin, env: { INACTIVITY_DRY_RUN: undefined } });
  assert.equal(res.body.dryRun, true);
  assert.equal(emails.length, 0);
  assert.equal(admin.st.deletedUsers.length, 0);
  assert.equal(admin.st.rpc.filter((r) => r.name === "mark_inactivity_notice").length, 0);
});

test("día 15: envía el aviso con 10 días restantes y lo marca", async () => {
  const { res, emails, admin } = await run();
  assert.equal(res.body.noticed15, 1);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, "dueno@x.pe");
  assert.match(emails[0].subject, /10 días/);
  assert.deepEqual(admin.st.rpc.find((r) => r.name === "mark_inactivity_notice").args, { p_company: CO, p_kind: 15 });
});

test("día 23: último aviso con 2 días restantes", async () => {
  const admin = fakeAdmin({ rows: [row({ days_inactive: 23, notice_15_at: ago(200) })] });
  const { res, emails } = await run({ admin });
  assert.equal(res.body.noticed23, 1);
  assert.match(emails[0].subject, /Último aviso/);
  assert.match(emails[0].subject, /2 días/);
});

test("si el correo no sale, NO se marca (se reintenta mañana)", async () => {
  const { res, admin } = await run({ sendOk: false });
  assert.equal(res.body.failed, 1);
  assert.equal(admin.st.rpc.filter((r) => r.name === "mark_inactivity_notice").length, 0);
});

test("día 25 con aviso previo: borra empleados y dueño (dueño al final) y deja bitácora", async () => {
  const admin = fakeAdmin({ rows: [row({ days_inactive: 25, notice_23_at: ago(48) })] });
  const { res } = await run({ admin });
  assert.equal(res.body.deleted, 1);
  assert.deepEqual(admin.st.deletedUsers, [EMP, OWNER]);
  assert.deepEqual(admin.st.rpc.find((r) => r.name === "company_deletion_members").args, { p_company: CO });
  assert.deepEqual(admin.st.companyDeletes, [CO]);
  assert.equal(admin.st.logs[0].r.company_id, CO);
  assert.equal(admin.st.logs[0].r.users_deleted, 2);
  assert.ok(!("owner_email" in admin.st.logs[0].r), "la bitácora no guarda datos personales");
});

test("la comprobación final dice que ya no es borrable (volvió) → NO borra", async () => {
  const admin = fakeAdmin({ rows: [row({ days_inactive: 25, notice_23_at: ago(48) })], deletable: false });
  const { res } = await run({ admin });
  assert.equal(res.body.deleted, 0);
  assert.equal(admin.st.deletedUsers.length, 0);
});

test("sin correo configurado: no avisa ni borra a nadie y alerta", async () => {
  const admin = fakeAdmin({ rows: [row({ days_inactive: 25, notice_23_at: ago(48) })] });
  const { res, alerts } = await run({ admin, mail: false });
  assert.equal(res.body.ok, false);
  assert.equal(admin.st.deletedUsers.length, 0);
  assert.equal(alerts.length, 1);
});

test("si falla el borrado de un usuario, la empresa NO se da por borrada y se alerta", async () => {
  const admin = fakeAdmin({ rows: [row({ days_inactive: 25, notice_23_at: ago(48) })], deleteUserError: { message: "boom" } });
  const { res, alerts } = await run({ admin });
  assert.equal(res.body.deleted, 0);
  assert.equal(res.body.failed, 1);
  assert.equal(admin.st.logs.length, 0);
  assert.equal(alerts.length, 1);
});

test("INACTIVITY_PROTECT_PAID se propaga a la base (por defecto protege)", async () => {
  const a = fakeAdmin({ rows: [] });
  await run({ admin: a });
  assert.equal(a.st.rpc[0].args.p_protect_paid, true);
  const b = fakeAdmin({ rows: [] });
  await run({ admin: b, env: { INACTIVITY_PROTECT_PAID: "false" } });
  assert.equal(b.st.rpc[0].args.p_protect_paid, false);
});

// ── plantilla ────────────────────────────────────────────────────────────────
test("plantilla: escapa HTML y solo enlaza URLs http(s)", () => {
  const { html } = buildInactivityNotice({ kind: 15, companyName: '<img src=x onerror=alert(1)>', daysLeft: 10, deleteAfterDays: DAYS.delete, appUrl: "javascript:alert(1)" });
  assert.ok(!html.includes("<img"));
  assert.ok(!html.includes("javascript:"));
});

// ── AISLAMIENTO ENTRE EMPRESAS ────────────────────────────────────────────────
test("AISLAMIENTO: si solo A está inactiva, los usuarios y la fila de B NUNCA se tocan", async () => {
  // B existe en el directorio (tiene usuarios) pero no aparece como candidata: está activa.
  const admin = fakeAdmin({ rows: [row({ days_inactive: 25, notice_23_at: ago(48) })] });
  await run({ admin });
  assert.deepEqual(admin.st.deletedUsers, [EMP, OWNER]);
  assert.ok(!admin.st.deletedUsers.includes(EMP_B) && !admin.st.deletedUsers.includes(OWNER_B));
  assert.deepEqual(admin.st.companyDeletes, [CO]);
  assert.ok(admin.st.rpc.filter((r) => r.name === "company_deletion_members").every((r) => r.args.p_company === CO));
});

test("AISLAMIENTO: con dos candidatas, cada una borra solo SUS usuarios", async () => {
  const rowB = row({ company_id: CO_B, owner_id: OWNER_B, days_inactive: 27, notice_23_at: ago(60) });
  const admin = fakeAdmin({ rows: [row({ days_inactive: 25, notice_23_at: ago(48) }), rowB] });
  const { res } = await run({ admin });
  assert.equal(res.body.deleted, 2);
  assert.deepEqual(admin.st.deletedUsers, [EMP, OWNER, EMP_B, OWNER_B]);
  assert.deepEqual(admin.st.companyDeletes, [CO, CO_B]);
});

test("AISLAMIENTO: una candidata que falla no impide ni contamina a la siguiente", async () => {
  const rowB = row({ company_id: CO_B, owner_id: OWNER_B, days_inactive: 27, notice_23_at: ago(60) });
  const admin = fakeAdmin({
    rows: [row({ days_inactive: 25, notice_23_at: ago(48) }), rowB],
    membersError: null,
    directory: { [CO]: [EMP, OWNER], [CO_B]: [EMP_B, OWNER_B] },
  });
  const orig = admin.rpc;
  admin.rpc = async (n, a) => (n === "company_deletion_members" && a.p_company === CO ? { data: null, error: { message: "miembro admin" } } : orig(n, a));
  const { res } = await run({ admin });
  assert.equal(res.body.failed, 1);
  assert.equal(res.body.deleted, 1);
  assert.deepEqual(admin.st.deletedUsers, [EMP_B, OWNER_B]);   // A no se tocó; B sí, solo lo suyo
});

test("si la lista de miembros es sospechosa (el dueño no va al final / está vacía) → no se borra nada", async () => {
  for (const membersOverride of [[OWNER, EMP], [], ["no-es-uuid", OWNER]]) {
    const admin = fakeAdmin({ rows: [row({ days_inactive: 25, notice_23_at: ago(48) })], membersOverride });
    const { res } = await run({ admin });
    assert.equal(res.body.deleted, 0);
    assert.equal(admin.st.deletedUsers.length, 0);
    assert.equal(res.body.failed, 1);
  }
});

test("ids de empresa inválidos en la fila → se ignora, sin llamar a la base de borrado", async () => {
  const admin = fakeAdmin({ rows: [row({ company_id: undefined, days_inactive: 25, notice_23_at: ago(48) }), row({ owner_id: "x", days_inactive: 25, notice_23_at: ago(48) })] });
  const { res } = await run({ admin });
  assert.equal(res.body.deleted, 0);
  assert.equal(admin.st.deletedUsers.length, 0);
  assert.equal(admin.st.rpc.filter((r) => r.name === "company_deletion_members").length, 0);
});

// ── INTERRUPTOR DE EMERGENCIA ─────────────────────────────────────────────────
const many = (n) => Array.from({ length: n }, (_, i) => row({ company_id: `cccccccc-0000-4000-8000-${String(i + 100).padStart(12, "0")}`, days_inactive: 30, notice_23_at: ago(72) }));

test("EMERGENCIA: más de 10 borrados en una ejecución → NO se borra a nadie y se alerta", async () => {
  const admin = fakeAdmin({ rows: many(11), directory: new Proxy({}, { get: () => [EMP, OWNER] }) });
  const { res, alerts } = await run({ admin });
  assert.equal(res.body.deleted, 0);
  assert.equal(res.body.blocked, 11);
  assert.equal(admin.st.deletedUsers.length, 0);
  assert.equal(alerts.length >= 1, true);
});
test("EMERGENCIA: exactamente 10 sí se procesan", async () => {
  const rows = many(10).map((r) => ({ ...r, owner_id: OWNER }));
  const admin = fakeAdmin({ rows, directory: new Proxy({}, { get: () => [EMP, OWNER] }) });
  assert.equal((await run({ admin })).res.body.deleted, 10);
});
test("EMERGENCIA: el límite es configurable y un valor vacío/ inválido usa el valor por defecto", async () => {
  const dir = new Proxy({}, { get: () => [EMP, OWNER] });
  assert.equal((await run({ admin: fakeAdmin({ rows: many(3), directory: dir }), env: { INACTIVITY_MAX_DELETES: "2" } })).res.body.blocked, 3);
  assert.equal((await run({ admin: fakeAdmin({ rows: many(3), directory: dir }), env: { INACTIVITY_MAX_DELETES: "" } })).res.body.deleted, 3);
  assert.equal((await run({ admin: fakeAdmin({ rows: many(3), directory: dir }), env: { INACTIVITY_MAX_DELETES: "abc" } })).res.body.deleted, 3);
});
test("EMERGENCIA: los avisos (no borrados) siguen funcionando aunque el interruptor se active", async () => {
  const rows = [...many(11), row({ company_id: CO_B, owner_id: OWNER_B, days_inactive: 15 })];
  const admin = fakeAdmin({ rows, directory: new Proxy({}, { get: () => [EMP, OWNER] }) });
  const { res } = await run({ admin });
  assert.equal(res.body.noticed15, 1);
  assert.equal(res.body.deleted, 0);
});
