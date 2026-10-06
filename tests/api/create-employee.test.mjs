// Requiere: node --experimental-test-module-mocks --test tests/api/
import test, { mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { CID, makeRes, makeReq } from "./helpers.mjs";

const OWNER = CID;
let created, inserted, limiterCalls, createUserResult;
const admin = {
  from: (t) => {
    const q = { filters: {} };
    q.select = () => q; q.eq = (k, v) => { q.filters[k] = v; return q; }; q.update = () => q;
    q.insert = async (row) => { inserted.push({ t, row }); return { error: null }; };
    q.maybeSingle = async () => (t === "users"
      ? { data: { role: "owner", company_id: OWNER, active: true }, error: null }
      : { data: { status: "trial", trial_ends_at: new Date(Date.now() + 864e5).toISOString() }, error: null });
    q.then = (res) => res({ error: null });
    return q;
  },
  auth: { admin: { createUser: async (a) => { created.push(a); return createUserResult(a); }, deleteUser: async () => ({}) } },
};
mock.module(new URL("../../api/_supabaseAdmin.js", import.meta.url).href, { namedExports: { supabaseAdmin: () => admin, verifyBearerToken: async () => ({ id: OWNER }) } });
mock.module(new URL("../../api/_rateLimit.js", import.meta.url).href, { namedExports: { rateLimited: async (req, res, o) => { limiterCalls.push(o); return false; } } });
const { default: handler } = await import("../../api/create-employee.js");

const body = (o = {}) => ({ email: "pedro.rios@tienda.pe", password: "Tomate azul bajo la lluvia 77", name: "Pedro Ríos", companyId: OWNER, permissions: { ver_inventario: true }, ...o });
async function call(b) { const res = makeRes(); await handler(makeReq(b), res); return res; }
beforeEach(() => { created = []; inserted = []; limiterCalls = []; createUserResult = (a) => ({ data: { user: { id: "new-uid" } }, error: null }); });

test("contraseña de 6 caracteres (lo que antes pasaba) → 400 y NO se crea la cuenta", async () => {
  const res = await call(body({ password: "123456" }));
  assert.equal(res.statusCode, 400); assert.match(res.body.error, /Mínimo 10/); assert.equal(created.length, 0);
});

test("contraseña común, derivada del correo/nombre, o repetida → 400 sin crear cuenta", async () => {
  for (const [password, re] of [["Password123!", /común/], ["pedro.rios@tienda.pe", /correo ni tu nombre/], ["PedroRios#2024z", /correo ni tu nombre/], ["aaaaaaaaaaaa", /repeticiones/], ["1234567890", /números/]]) {
    const res = await call(body({ password }));
    assert.equal(res.statusCode, 400, password); assert.match(res.body.error, re, password);
  }
  assert.equal(created.length, 0);
});

test("contraseña que no es string → 400", async () => {
  for (const password of [123456789012, ["a"], {}, true]) assert.equal((await call(body({ password }))).statusCode, 400);
  assert.equal(created.length, 0);
});

test("contraseña válida: se crea el usuario con must_change_password=true (cambio forzado en el primer ingreso)", async () => {
  const res = await call(body());
  assert.equal(res.statusCode, 200); assert.equal(res.body.ok, true);
  assert.equal(created.length, 1);
  assert.equal(created[0].password, "Tomate azul bajo la lluvia 77");
  assert.deepEqual(created[0].user_metadata, { name: "Pedro Ríos", must_change_password: true });
  assert.equal(created[0].email_confirm, true);
});

test("rate limit: por IP y por usuario verificado, ambos failOpen:false", async () => {
  await call(body());
  assert.deepEqual(limiterCalls.map((c) => c.keyPrefix), ["create-employee:ip", "create-employee:user"]);
  assert.equal(limiterCalls[1].identity, OWNER); assert.equal(limiterCalls[0].failOpen, false); assert.equal(limiterCalls[1].failOpen, false);
});

test("error de Auth 'weak_password' (ajuste del servidor más estricto) → mensaje claro, sin texto interno", async () => {
  createUserResult = () => ({ data: null, error: { code: "weak_password", message: "Password should contain at least one character of each: abc..." } });
  const res = await call(body());
  assert.equal(res.statusCode, 400); assert.match(res.body.error, /demasiado débil/); assert.ok(!/abc/.test(res.body.error));
});

test("correo ya registrado → 409 con mensaje propio", async () => {
  createUserResult = () => ({ data: null, error: { code: "email_exists", message: "A user with this email address has already been registered" } });
  const res = await call(body());
  assert.equal(res.statusCode, 409); assert.equal(res.body.error, "Ese correo ya está registrado.");
});

test("error desconocido de Auth → mensaje GENÉRICO (antes se devolvía error.message crudo)", async () => {
  createUserResult = () => ({ data: null, error: { code: "unexpected_failure", message: "internal: gotrue db password=SECRETO host=10.0.0.5" } });
  const res = await call(body());
  assert.equal(res.statusCode, 400); assert.equal(res.body.error, "No se pudo crear la cuenta.");
  assert.ok(!JSON.stringify(res.body).includes("SECRETO"));
});
