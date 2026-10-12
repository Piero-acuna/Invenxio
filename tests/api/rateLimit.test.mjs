import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rateLimited, clientIp, __resetMemory, __memoryStats } from "../../api/_rateLimit.js";
import { makeRes } from "./helpers.mjs";

/** Contador "compartido" con la MISMA semántica que public.rate_limit_hit (ventana fija). */
function sharedStore(opts = {}) {
  const rows = new Map();
  const calls = [];
  return {
    rows, calls,
    getAdmin: () => ({
      rpc: async (name, a) => {
        calls.push({ name, ...a });
        if (opts.fail) return { data: null, error: { message: "db down" } };
        const t = (opts.clock ?? Date.now)();
        let r = rows.get(a.p_key);
        if (!r || t - r.start >= a.p_window_seconds * 1000) r = { start: t, hits: 0 };
        r.hits++; rows.set(a.p_key, r);
        return { data: { limited: r.hits > a.p_max, remaining: Math.max(a.p_max - r.hits, 0), retry_after: Math.max(Math.ceil((r.start + a.p_window_seconds * 1000 - t) / 1000), 1) }, error: null };
      },
    }),
  };
}
const logs = () => { const e = []; return { error: (...a) => e.push(a), e }; };
const req = (headers = {}) => ({ headers, socket: { remoteAddress: "10.0.0.9" } });
const opts = (o = {}) => ({ maxHits: 3, windowMs: 60_000, keyPrefix: "t", ...o });
beforeEach(() => __resetMemory());

test("permite hasta el máximo y luego responde 429 con Retry-After y X-RateLimit-Remaining", async () => {
  const st = sharedStore(); const deps = { getAdmin: st.getAdmin, log: logs() };
  const rs = [];
  for (let i = 0; i < 4; i++) { const res = makeRes(); const blocked = await rateLimited(req({ "x-real-ip": "1.1.1.1" }), res, opts(), deps); rs.push({ blocked, res }); }
  assert.deepEqual(rs.map((r) => r.blocked), [false, false, false, true]);
  assert.equal(rs[2].res.headers["X-RateLimit-Remaining"], "0");
  assert.equal(rs[3].res.statusCode, 429);
  assert.ok(Number(rs[3].res.headers["Retry-After"]) >= 1);
  assert.match(rs[3].res.body.error, /Demasiados intentos/);
});

test("el contador es COMPARTIDO entre instancias (antes cada instancia tenía el suyo)", async () => {
  const st = sharedStore(); const deps = { getAdmin: st.getAdmin, log: logs() };
  const hit = async () => rateLimited(req({ "x-real-ip": "2.2.2.2" }), makeRes(), opts(), deps);
  assert.equal(await hit(), false); assert.equal(await hit(), false);   // instancia A: 2 de 3
  __resetMemory();                                                       // instancia B arranca en frío
  assert.equal(await hit(), false);                                      // 3 de 3 en total
  assert.equal(await hit(), true, "con memoria vacía, la base ya sabe que se agotó el cupo");
});

test("la clave NO contiene la IP ni el uid en claro", async () => {
  const st = sharedStore(); const deps = { getAdmin: st.getAdmin, log: logs() };
  await rateLimited(req({ "x-real-ip": "203.0.113.77" }), makeRes(), opts({ keyPrefix: "pay" }), deps);
  await rateLimited(req(), makeRes(), opts({ keyPrefix: "pay", identity: "user-secret-uuid" }), deps);
  for (const c of st.calls) { assert.ok(c.p_key.startsWith("pay:")); assert.ok(!/203\.0\.113|user-secret/.test(c.p_key)); assert.ok(c.p_key.length <= 200); }
});

test("identity: el mismo usuario desde IPs distintas comparte contador; usuarios distintos desde una IP, no", async () => {
  const st = sharedStore(); const deps = { getAdmin: st.getAdmin, log: logs() };
  const as = (user, ip) => rateLimited(req({ "x-real-ip": ip }), makeRes(), opts({ identity: user }), deps);
  assert.equal(await as("ana", "1.1.1.1"), false);
  assert.equal(await as("ana", "2.2.2.2"), false);
  assert.equal(await as("ana", "3.3.3.3"), false);
  assert.equal(await as("ana", "4.4.4.4"), true, "rotar de IP no libera a 'ana'");
  assert.equal(await as("beto", "1.1.1.1"), false, "otro usuario, otro contador");
});

test("anti-spoofing: con x-vercel-forwarded-for presente, rotar X-Forwarded-For NO evade el límite", async () => {
  const st = sharedStore(); const deps = { getAdmin: st.getAdmin, log: logs() };
  const out = [];
  for (let i = 0; i < 5; i++) out.push(await rateLimited(req({ "x-vercel-forwarded-for": "9.9.9.9", "x-forwarded-for": `66.66.66.${i}, 9.9.9.9` }), makeRes(), opts(), deps));
  assert.deepEqual(out, [false, false, false, true, true]);
  assert.equal(clientIp(req({ "x-vercel-forwarded-for": "9.9.9.9", "x-real-ip": "8.8.8.8", "x-forwarded-for": "7.7.7.7" })), "9.9.9.9");
  assert.equal(clientIp(req({ "x-forwarded-for": "7.7.7.7, 6.6.6.6" })), "7.7.7.7");
  assert.equal(clientIp(req()), "10.0.0.9");
});

test("una vez bloqueado en memoria NO se vuelve a consultar la base (protege al contador)", async () => {
  const st = sharedStore(); const deps = { getAdmin: st.getAdmin, log: logs() };
  for (let i = 0; i < 10; i++) await rateLimited(req({ "x-real-ip": "5.5.5.5" }), makeRes(), opts(), deps);
  assert.equal(st.calls.length, 3, "solo las 3 primeras llegaron a la base; las demás se cortaron en memoria");
});

test("failOpen (por defecto): si la base falla se deja pasar, se registra, y la memoria SIGUE limitando", async () => {
  const st = sharedStore({ fail: true }); const l = logs(); const deps = { getAdmin: st.getAdmin, log: l };
  const out = [];
  for (let i = 0; i < 5; i++) out.push(await rateLimited(req({ "x-real-ip": "6.6.6.6" }), makeRes(), opts(), deps));
  assert.deepEqual(out, [false, false, false, true, true], "con la base caída aún hay tope por instancia");
  assert.ok(l.e.length >= 3);
});

test("failOpen:false: si la base falla responde 503 con Retry-After en vez de dejar pasar", async () => {
  const st = sharedStore({ fail: true }); const deps = { getAdmin: st.getAdmin, log: logs() };
  const res = makeRes();
  const blocked = await rateLimited(req({ "x-real-ip": "7.7.7.7" }), res, opts({ failOpen: false }), deps);
  assert.equal(blocked, true); assert.equal(res.statusCode, 503); assert.equal(res.headers["Retry-After"], "5");
});

test("la memoria está ACOTADA: 6000 claves distintas no la hacen crecer sin límite (antes sí)", async () => {
  const st = sharedStore(); const deps = { getAdmin: st.getAdmin, log: logs() };
  for (let i = 0; i < 6000; i++) await rateLimited(req({ "x-real-ip": `ip-${i}` }), makeRes(), opts(), deps);
  assert.ok(__memoryStats().size <= __memoryStats().max, `tamaño=${__memoryStats().size}`);
});

test("la ventana en memoria se reinicia al vencer", async () => {
  const st = sharedStore(); let t = 1_000_000; const deps = { getAdmin: st.getAdmin, log: logs(), now: () => t };
  const hit = () => rateLimited(req({ "x-real-ip": "4.4.4.4" }), makeRes(), opts({ maxHits: 1, windowMs: 1000 }), deps);
  assert.equal(await hit(), false); assert.equal(await hit(), true);
  t += 1001; st.rows.clear();
  assert.equal(await hit(), false);
});

test("parámetros enviados a la base: ventana en segundos (redondeo hacia arriba) y máximo", async () => {
  const st = sharedStore(); const deps = { getAdmin: st.getAdmin, log: logs() };
  await rateLimited(req({ "x-real-ip": "3.3.3.3" }), makeRes(), opts({ maxHits: 7, windowMs: 1500 }), deps);
  assert.equal(st.calls[0].name, "rate_limit_hit"); assert.equal(st.calls[0].p_window_seconds, 2); assert.equal(st.calls[0].p_max, 7);
});

test("failOpen:false: si el contador compartido cae, se ALERTA (dinero/administración sin límite no puede pasar inadvertido)", async () => {
  const st = sharedStore({ fail: true }); const alerts = [];
  const deps = { getAdmin: st.getAdmin, log: logs(), alert: async (e, f) => alerts.push({ e, f }) };
  await rateLimited(req({ "x-real-ip": "7.7.7.8" }), makeRes(), opts({ failOpen: false, keyPrefix: "culqi-charge:user" }), deps);
  assert.equal(alerts.length, 1); assert.equal(alerts[0].e, "ratelimit.store_unavailable"); assert.equal(alerts[0].f.prefix, "culqi-charge:user");
});

test("failOpen (por defecto): si el contador cae NO se alerta en cada petición (solo se registra)", async () => {
  const st = sharedStore({ fail: true }); const alerts = [];
  const deps = { getAdmin: st.getAdmin, log: logs(), alert: async (e, f) => alerts.push({ e, f }) };
  for (let i = 0; i < 3; i++) await rateLimited(req({ "x-real-ip": "7.7.7.9" }), makeRes(), opts(), deps);
  assert.equal(alerts.length, 0);
});
