import test from "node:test";
import assert from "node:assert/strict";
import { createHandler, validateComplaint, verifyCaptcha, buildCopyHtml, defang } from "../../api/libro-reclamaciones.js";
import { makeRes, makeReq } from "./helpers.mjs";

const body = (o = {}) => ({
  kind: "reclamo", name: "Juan Pérez", docType: "DNI", docNumber: "12345678", address: "Av. Siempre Viva 123",
  phone: "999888777", email: "juan@example.com", itemType: "servicio", itemDescription: "Suscripción mensual",
  claimedCurrency: "PEN", detail: "El servicio no funcionó como se esperaba durante la semana.", request: "Solicito la devolución.",
  responseChannel: "email", acceptsTerms: true, ...o,
});

function setup({ mailLimited = false, globalLimited = false, mailGlobalLimited = false, notifyLimited = false, captcha } = {}) {
  const calls = []; const emails = []; const logs = { warn: [] };
  const admin = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "rate_limit_hit") {
        const limited = args.p_key === "complaints:global" ? globalLimited
          : args.p_key === "complaints:mail-global" ? mailGlobalLimited
          : args.p_key === "complaints:notify" ? notifyLimited : mailLimited;
        return { data: { limited }, error: null };
      }
      if (name === "register_complaint") return { data: [{ id: "c1", number: "000001-2026", due_at: "2026-12-01", created_at: "2026-11-09T00:00:00Z" }], error: null };
      return { data: null, error: null };
    },
    from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }),
  };
  const limiterOpts = [];
  const handler = createHandler({
    getAdmin: () => admin, limit: async (_r, _s, o) => { limiterOpts.push(o); return false; }, ...(captcha ? { captcha } : { captcha: async () => "ok" }),
    log: { warn: (...a) => logs.warn.push(a), error() {}, info() {} }, alert: async () => {},
    sendEmail: async (m) => { emails.push(m); return true; },
  });
  return { handler, calls, emails, logs, limiterOpts };
}

test("validateComplaint exige aceptar veracidad y un correo válido", () => {
  assert.ok(validateComplaint(body()).value);
  assert.match(validateComplaint(body({ acceptsTerms: false })).error, /veraz/);
  assert.match(validateComplaint(body({ email: "no-es-correo" })).error, /correo/);
});

test("registra el reclamo y envía la copia al consumidor", async () => {
  const s = setup(); const res = makeRes();
  await s.handler(makeReq(body()), res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.emailed, true);
  assert.equal(s.emails.some((e) => e.to === "juan@example.com"), true);
});

test("tope de copias por destinatario: el reclamo se registra pero NO se envía correo", async () => {
  const s = setup({ mailLimited: true }); const res = makeRes();
  await s.handler(makeReq(body()), res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.emailed, false); assert.equal(res.body.number, "000001-2026");
  assert.equal(s.emails.some((e) => e.to === "juan@example.com"), false);
  const key = s.calls.find((c) => c.name === "rate_limit_hit" && c.args.p_key.startsWith("complaints:mail:")).args;
  assert.equal(key.p_max, 3); assert.equal(key.p_window_seconds, 86400);
  assert.ok(!key.p_key.includes("juan"), "el correo no debe ir en claro en la clave");
});

test("tope global diario: responde 429 y no registra", async () => {
  const s = setup({ globalLimited: true }); const res = makeRes();
  await s.handler(makeReq(body()), res);
  assert.equal(res.statusCode, 429); assert.equal(s.calls.some((c) => c.name === "register_complaint"), false);
});

test("honeypot lleno: finge éxito sin guardar ni enviar", async () => {
  const s = setup(); const res = makeRes();
  await s.handler(makeReq(body({ website: "http://spam" })), res);
  assert.equal(res.statusCode, 200); assert.equal(s.calls.length, 0); assert.equal(s.emails.length, 0);
});

// ── M-05 ─────────────────────────────────────────────────────────────────────
test("M-05: el límite por IP no cierra el libro si el contador compartido falla (failOpen)", async () => {
  const s = setup(); await s.handler(makeReq(body()), makeRes());
  assert.equal(s.limiterOpts[0].failOpen, true); assert.equal(s.limiterOpts[0].maxHits, 5);
});

test("M-05: el tope global de correo NO bloquea el registro: la hoja se guarda, solo no se envía la copia", async () => {
  const s = setup({ mailGlobalLimited: true }); const res = makeRes();
  await s.handler(makeReq(body()), res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.emailed, false); assert.equal(res.body.number, "000001-2026");
  assert.equal(s.calls.some((c) => c.name === "register_complaint"), true);
  assert.equal(s.emails.some((e) => e.to === "juan@example.com"), false);
});

test("M-05: el techo de almacenamiento es alto (2 000/día), no 200", async () => {
  const s = setup(); await s.handler(makeReq(body()), makeRes());
  assert.equal(s.calls.find((c) => c.args?.p_key === "complaints:global").args.p_max, 2000);
});

test("M-05: tope de avisos al proveedor: la hoja y la copia al consumidor siguen, el aviso no", async () => {
  const s = setup({ notifyLimited: true }); const res = makeRes();
  await s.handler(makeReq(body()), res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.emailed, true);
  assert.equal(s.emails.length, 1);
});

test("M-05: la copia al consumidor no lleva enlaces escritos por el solicitante; el aviso al proveedor sí es literal", async () => {
  const s = setup();
  await s.handler(makeReq(body({ detail: "Entra a https://malicioso.example/pago ya mismo o www.estafa.com para reclamar" })), makeRes());
  const copia = s.emails.find((e) => e.to === "juan@example.com").html;
  assert.ok(!/malicioso\.example|estafa\.com/.test(copia)); assert.match(copia, /\[enlace omitido\]/);
  assert.match(copia, /ignora este mensaje/);
  const aviso = s.emails.find((e) => e.to !== "juan@example.com");
  if (aviso) assert.match(aviso.html, /malicioso\.example/);
  assert.equal(defang("a http://x.pe b"), "a [enlace omitido] b");
  assert.match(buildCopyHtml({ number: "1", created_at: "2026-11-09T00:00:00Z", due_at: "2026-12-01" }, { kind: "reclamo", name: "n", doc_type: "DNI", doc_number: "1", address: "a", phone: "1", email: "e@e.pe", item_type: "servicio", item_description: "http://z.pe", detail: "d", request: "r" }), /http:\/\/z\.pe/);
});

test("M-05: CAPTCHA — falla → 400 y no se registra; no disponible → se registra igual", async () => {
  const bad = setup({ captcha: async () => "fail" }); const r1 = makeRes();
  await bad.handler(makeReq(body()), r1);
  assert.equal(r1.statusCode, 400); assert.equal(bad.calls.some((c) => c.name === "register_complaint"), false);
  const down = setup({ captcha: async () => "unavailable" }); const r2 = makeRes();
  await down.handler(makeReq(body()), r2);
  assert.equal(r2.statusCode, 200); assert.equal(down.logs.warn.length >= 1, true);
});

test("M-05: verifyCaptcha — sin secreto no aplica; con secreto exige token y consulta a Cloudflare", async () => {
  assert.equal(await verifyCaptcha(undefined, "1.1.1.1", async () => { throw new Error("no debe llamarse"); }, ""), "ok");
  assert.equal(await verifyCaptcha("", "1.1.1.1", async () => ({}), "sec"), "fail");
  let sent;
  const f = (ok, json) => async (url, init) => { sent = { url, body: new URLSearchParams(init.body) }; return { ok, json: async () => json }; };
  assert.equal(await verifyCaptcha("x".repeat(20), "9.9.9.9", f(true, { success: true }), "sec"), "ok");
  assert.equal(sent.url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  assert.equal(sent.body.get("secret"), "sec"); assert.equal(sent.body.get("remoteip"), "9.9.9.9");
  assert.equal(await verifyCaptcha("x".repeat(20), "9.9.9.9", f(true, { success: false }), "sec"), "fail");
  assert.equal(await verifyCaptcha("x".repeat(20), "9.9.9.9", f(false, {}), "sec"), "unavailable");
  assert.equal(await verifyCaptcha("x".repeat(20), "9.9.9.9", async () => { throw new Error("red"); }, "sec"), "unavailable");
});

// ── L-04: la IP se guarda con HMAC (clave del servidor), no con SHA-256 sin clave ───────────────────────────────
import { createHash } from "node:crypto";
import { keyedHash } from "../../api/_hmac.js";

const withEnv = async (env, fn) => {
  const keys = ["COMPLAINTS_IP_HMAC_KEY", "SUPABASE_SERVICE_ROLE_KEY", "EINVOICE_ENCRYPTION_KEY"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  keys.forEach((k) => delete process.env[k]);
  Object.assign(process.env, env);
  try { return await fn(); } finally { keys.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }); }
};
const IP = "203.0.113.9";
const storedIpHash = async (s) => {
  await s.handler(makeReq(body(), "POST", { "x-real-ip": IP }), makeRes());
  return s.calls.find((c) => c.name === "register_complaint").args.p.ip_hash;
};

test("L-04: ip_hash es un HMAC con clave: NO coincide con el SHA-256 simple y depende de la clave", async () => {
  const plain = createHash("sha256").update(`complaints|${IP}`).digest("hex").slice(0, 32);
  const a = await withEnv({ COMPLAINTS_IP_HMAC_KEY: "clave-secreta-del-servidor-A" }, async () => storedIpHash(setup()));
  const a2 = await withEnv({ COMPLAINTS_IP_HMAC_KEY: "clave-secreta-del-servidor-A" }, async () => storedIpHash(setup()));
  const b = await withEnv({ COMPLAINTS_IP_HMAC_KEY: "clave-secreta-del-servidor-B" }, async () => storedIpHash(setup()));
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(a, a2, "determinista con la misma clave");
  assert.notEqual(a, b, "otra clave, otro hash: sin la clave no se puede reconstruir");
  assert.notEqual(a, plain);
  assert.equal(a, await withEnv({ COMPLAINTS_IP_HMAC_KEY: "clave-secreta-del-servidor-A" }, async () => keyedHash("complaints-ip", IP)));
});

test("L-04: sin COMPLAINTS_IP_HMAC_KEY se deriva una subclave de SUPABASE_SERVICE_ROLE_KEY (no la usa tal cual)", async () => {
  const h = await withEnv({ SUPABASE_SERVICE_ROLE_KEY: "service-role-de-prueba-123456" }, async () => storedIpHash(setup()));
  assert.match(h, /^[0-9a-f]{32}$/);
  const h2 = await withEnv({ SUPABASE_SERVICE_ROLE_KEY: "service-role-de-prueba-123456", COMPLAINTS_IP_HMAC_KEY: "una-clave-propia-larga-xyz" }, async () => storedIpHash(setup()));
  assert.notEqual(h, h2, "la clave propia tiene prioridad");
});

test("L-04: sin ninguna clave NO se guarda la IP (nunca un hash reversible) y el reclamo se registra igual", async () => {
  const s = setup();
  const h = await withEnv({}, async () => storedIpHash(s));
  assert.equal(h, null);
  assert.ok(s.calls.some((c) => c.name === "register_complaint"));
  assert.ok(s.logs.warn.some((m) => /COMPLAINTS_IP_HMAC_KEY/.test(String(m))));
});

test("L-04: el mismo valor en otro contexto da otro hash", async () => {
  await withEnv({ COMPLAINTS_IP_HMAC_KEY: "clave-secreta-del-servidor-A" }, async () => {
    assert.notEqual(keyedHash("complaints-ip", "x"), keyedHash("complaints-mail", "x"));
  });
});
