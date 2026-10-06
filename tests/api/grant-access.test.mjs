import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../../api/grant-access.js";
import { CID, OTHER, makeRes, makeReq, makeDeps } from "./helpers.mjs";

const ADMIN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const good = () => ({ companyId: CID, dias: 7, motivo: "Compensación por caída" });
async function run(o = {}, b = good(), method = "POST") {
  const ctx = makeDeps({ verify: async () => ({ id: ADMIN_ID, email: "soporte@x.pe" }), ...o });
  const res = makeRes();
  await createHandler(ctx.deps)(makeReq(b, method), res);
  return { ...ctx, res };
}

test("administrador válido: concede, y el actor y el motivo viajan al RPC (para la bitácora)", async () => {
  const { res, admin } = await run({ adminOpts: { isAdmin: true } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, companyId: CID, dias: 7, plan: "cortesia", paidUntil: "2030-02-01T00:00:00Z", grantedBy: ADMIN_ID });
  assert.deepEqual(admin.st.rpc[0], {
    name: "grant_subscription_days",
    args: { p_company: CID, p_days: 7, p_actor: ADMIN_ID, p_reason: "Compensación por caída" },
  });
});

test("el actor sale de la SESIÓN, nunca del body (no se puede atribuir a otro)", async () => {
  const { admin } = await run({ adminOpts: { isAdmin: true } }, { ...good(), actor: OTHER, grantedBy: OTHER, p_actor: OTHER });
  assert.equal(admin.st.rpc[0].args.p_actor, ADMIN_ID);
});

test("el antiguo ADMIN_SECRET compartido YA NO sirve", async () => {
  process.env.ADMIN_SECRET = "secreto-viejo-compartido";
  const ctx = makeDeps({ verify: async () => { throw Object.assign(new Error("jwt malformed"), { status: 401 }); }, adminOpts: { isAdmin: true } });
  const res = makeRes();
  await createHandler(ctx.deps)({ ...makeReq(good()), headers: { authorization: "Bearer secreto-viejo-compartido" } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(ctx.admin.st.rpc.length, 0);
  delete process.env.ADMIN_SECRET;
});

test("sin sesión → 401 sin tocar la base", async () => {
  const { res, admin } = await run({ verify: async () => { throw Object.assign(new Error("x"), { status: 401 }); }, adminOpts: { isAdmin: true } });
  assert.equal(res.statusCode, 401);
  assert.equal(admin.st.rpc.length, 0);
});

test("usuario autenticado que NO está en platform_admins → 403", async () => {
  const { res, admin, logs } = await run({ adminOpts: { isAdmin: false } });
  assert.equal(res.statusCode, 403);
  assert.equal(admin.st.rpc.length, 0);
  assert.ok(logs.warn.length === 1, "el intento queda en logs");
});

test("un usuario no autorizado no averigua nada de la validación (403 antes que 400)", async () => {
  const { res } = await run({ adminOpts: { isAdmin: false } }, { companyId: "x", dias: -1 });
  assert.equal(res.statusCode, 403);
});

test("validaciones: companyId, días (0, 366, 1.5, texto) y motivo", async () => {
  const cases = [
    [{ ...good(), companyId: "abc" }, /UUID/],
    [{ ...good(), dias: 0 }, /entre 1 y 365/],
    [{ ...good(), dias: 366 }, /entre 1 y 365/],
    [{ ...good(), dias: 1.5 }, /entre 1 y 365/],
    [{ ...good(), dias: "mucho" }, /entre 1 y 365/],
    [{ ...good(), motivo: "" }, /motivo/],
    [{ ...good(), motivo: "ab" }, /motivo/],
    [{ ...good(), motivo: "x".repeat(201) }, /motivo/],
  ];
  for (const [b, re] of cases) {
    const { res, admin } = await run({ adminOpts: { isAdmin: true } }, b);
    assert.equal(res.statusCode, 400, JSON.stringify(b).slice(0, 60));
    assert.match(res.body.error, re);
    assert.equal(admin.st.rpc.length, 0);
  }
});

test("body como string JSON válido funciona; JSON roto → 400", async () => {
  const ok = await run({ adminOpts: { isAdmin: true } }, JSON.stringify(good()));
  assert.equal(ok.res.statusCode, 200);
  const bad = await run({ adminOpts: { isAdmin: true } }, "{no json");
  assert.equal(bad.res.statusCode, 400);
});

test("empresa sin suscripción (P0002) → 404", async () => {
  const { res } = await run({ adminOpts: { isAdmin: true, grant: () => ({ error: { code: "P0002", message: "x" } }) } });
  assert.equal(res.statusCode, 404);
});

test("error interno del RPC → 500 GENÉRICO, sin filtrar el detalle (antes devolvía error.message)", async () => {
  const { res, logs } = await run({ adminOpts: { isAdmin: true, grant: () => ({ error: { code: "XX000", message: "relation \"subscriptions\" secret detail" } }) } });
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, "Error interno al otorgar el acceso.");
  assert.ok(!JSON.stringify(res.body).includes("secret detail"));
  assert.ok(logs.error.length >= 1);
});

test("si no se puede verificar la lista de administradores → 500 y NO concede", async () => {
  const { res, admin } = await run({ adminOpts: { adminError: { message: "db down" } } });
  assert.equal(res.statusCode, 500);
  assert.equal(admin.st.rpc.length, 0);
});

test("método GET → 405", async () => {
  const { res } = await run({ adminOpts: { isAdmin: true } }, undefined, "GET");
  assert.equal(res.statusCode, 405);
});

test("rate limit: por IP y por usuario verificado; si bloquea, no se concede", async () => {
  const calls = [];
  const ctx = makeDeps({ verify: async () => ({ id: ADMIN_ID }), adminOpts: { isAdmin: true } });
  ctx.deps.limit = async (req, res, o) => { calls.push(o); if (o.identity) { res.status(429).json({ ok: false }); return true; } return false; };
  const res = makeRes();
  await createHandler(ctx.deps)(makeReq(good()), res);
  assert.deepEqual(calls.map((c) => c.keyPrefix), ["grant-access:ip", "grant-access:user"]);
  assert.equal(calls[1].identity, ADMIN_ID);
  assert.equal(res.statusCode, 429);
  assert.equal(ctx.admin.st.rpc.length, 0);
});
