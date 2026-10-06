// Integración REAL: módulo _rateLimit.js  +  función SQL public.rate_limit_hit (migración 0031).
// Requiere un Postgres LOCAL con las migraciones aplicadas y el paquete `pg`:
//   DATABASE_URL=postgres://postgres@localhost/tu_base_local node --test tests/api/rateLimit.pg.itest.mjs
// (con PGHOST=/ruta/al/socket también sirve). Se omite sola si no hay conexión configurada.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { rateLimited, __resetMemory } from "../../api/_rateLimit.js";
import { makeRes } from "./helpers.mjs";

const HAVE = process.env.DATABASE_URL || process.env.PGHOST;
const { default: pg } = HAVE ? await import("pg") : { default: null };
const pool = HAVE ? new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 25 }) : null;
after(() => pool?.end());

const admin = (p) => ({
  rpc: async (name, a) => {
    try {
      const r = await p.query("select public.rate_limit_hit($1,$2,$3) as r", [a.p_key, a.p_max, a.p_window_seconds]);
      return { data: r.rows[0].r, error: null };
    } catch (e) { return { data: null, error: { message: e.message } }; }
  },
});
const req = (ip) => ({ headers: { "x-real-ip": ip }, socket: {} });
const quiet = { error() {} };

test("60 peticiones SIMULTÁNEAS (cada una como si fuera otra instancia) con máximo 10 → pasan EXACTAMENTE 10", { skip: !HAVE }, async () => {
  const deps = { getAdmin: () => admin(pool), log: quiet };
  // misma clave para todas: el prefijo se fija una sola vez
  const prefix = `it-${Date.now()}-conc`;
  const results = await Promise.all(Array.from({ length: 60 }, () => { __resetMemory(); return rateLimited(req("8.8.4.4"), makeRes(), { maxHits: 10, windowMs: 60_000, keyPrefix: prefix }, deps); }));
  const allowed = results.filter((blocked) => !blocked).length;
  assert.equal(allowed, 10, `pasaron ${allowed}`);
  assert.equal(results.length - allowed, 50);
});

test("claves distintas no se pisan bajo concurrencia (3 IPs × 20 peticiones, máx 5 c/u → 15 pasan)", { skip: !HAVE }, async () => {
  const deps = { getAdmin: () => admin(pool), log: quiet };
  const prefix = `it-${Date.now()}-multi`;
  const jobs = [];
  for (const ip of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) for (let i = 0; i < 20; i++) jobs.push((__resetMemory(), rateLimited(req(ip), makeRes(), { maxHits: 5, windowMs: 60_000, keyPrefix: prefix }, deps)));
  const res = await Promise.all(jobs);
  assert.equal(res.filter((b) => !b).length, 15);
});

test("base inalcanzable: failOpen:false → 503; failOpen:true → pasa pero la memoria sigue limitando", { skip: !HAVE }, async () => {
  const dead = new pg.Pool({ host: "127.0.0.1", port: 1, connectionTimeoutMillis: 300 });
  const deps = { getAdmin: () => admin(dead), log: quiet };
  __resetMemory();
  const r1 = makeRes();
  assert.equal(await rateLimited(req("5.5.5.5"), r1, { maxHits: 2, windowMs: 60_000, keyPrefix: "dead-closed", failOpen: false }, deps), true);
  assert.equal(r1.statusCode, 503);
  const open = [];
  for (let i = 0; i < 4; i++) open.push(await rateLimited(req("6.6.6.6"), makeRes(), { maxHits: 2, windowMs: 60_000, keyPrefix: "dead-open" }, deps));
  assert.deepEqual(open, [false, false, true, true]);
  await dead.end().catch(() => {});
});
