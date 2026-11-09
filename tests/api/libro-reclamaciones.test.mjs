import test from "node:test";
import assert from "node:assert/strict";
import { createHandler, validateComplaint } from "../../api/libro-reclamaciones.js";
import { makeRes, makeReq } from "./helpers.mjs";

const body = (o = {}) => ({
  kind: "reclamo", name: "Juan Pérez", docType: "DNI", docNumber: "12345678", address: "Av. Siempre Viva 123",
  phone: "999888777", email: "juan@example.com", itemType: "servicio", itemDescription: "Suscripción mensual",
  claimedCurrency: "PEN", detail: "El servicio no funcionó como se esperaba durante la semana.", request: "Solicito la devolución.",
  responseChannel: "email", acceptsTerms: true, ...o,
});

function setup({ mailLimited = false, globalLimited = false } = {}) {
  const calls = []; const emails = []; const logs = { warn: [] };
  const admin = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "rate_limit_hit") {
        const limited = args.p_key === "complaints:global" ? globalLimited : mailLimited;
        return { data: { limited }, error: null };
      }
      if (name === "register_complaint") return { data: [{ id: "c1", number: "000001-2026", due_at: "2026-12-01", created_at: "2026-11-09T00:00:00Z" }], error: null };
      return { data: null, error: null };
    },
    from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }),
  };
  const handler = createHandler({
    getAdmin: () => admin, limit: async () => false,
    log: { warn: (...a) => logs.warn.push(a), error() {}, info() {} }, alert: async () => {},
    sendEmail: async (m) => { emails.push(m); return true; },
  });
  return { handler, calls, emails, logs };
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
