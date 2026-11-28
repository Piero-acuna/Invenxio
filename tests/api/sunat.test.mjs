import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../../api/sunat.js";
import { emitInvoice } from "../../api/_apisperu.js";
import { buildInvoicePayload, resolveClient, limaIso } from "../../api/_sunatPayload.js";
import { isRuc, isDni, lineAmounts, amountInWords } from "../../src/utils/sunatValidation.js";
import { encryptSecret, decryptSecret, secretAad } from "../../api/_crypto.js";
import { CID, OTHER, makeRes, makeReq } from "./helpers.mjs";

let prevKey;
before(() => { prevKey = process.env.EINVOICE_ENCRYPTION_KEY; process.env.EINVOICE_ENCRYPTION_KEY = "ab".repeat(32); });
after(() => { if (prevKey === undefined) delete process.env.EINVOICE_ENCRYPTION_KEY; else process.env.EINVOICE_ENCRYPTION_KEY = prevKey; });

const OWNER = CID;
const T1 = "aaaaaaaa-0000-4000-8000-000000000001";
const T2 = "aaaaaaaa-0000-4000-8000-000000000002";
const T3 = "aaaaaaaa-0000-4000-8000-000000000003";
const RUC_OK = "20123456786"; // dígito verificador válido (ver prueba)
const TOKEN = "tok_" + "x".repeat(30);

/** Base en memoria con el subconjunto de la API de supabase-js que usa api/sunat.js. */
function makeDb(o = {}) {
  const db = {
    users: o.users ?? [{ id: OWNER, company_id: CID, role: "owner", active: true, permissions: {} }],
    einvoice_settings: o.settings === null ? [] : [{
      company_id: CID, enabled: true, provider: "apisperu", environment: "beta", api_token: TOKEN, ruc: RUC_OK,
      razon_social: "MI EMPRESA SAC", serie_boleta: "B001", serie_factura: "F001", igv_included: true, ...(o.settings || {}),
    }],
    transactions: o.transactions ?? [
      { id: T1, company_id: CID, type: "venta", product: "Aceite 1L", sku: "ACE1", qty: 2, total: 23.6 },
      { id: T2, company_id: CID, type: "venta", product: "Arroz 5kg", sku: null, qty: 1, total: 30 },
      { id: T3, company_id: OTHER, type: "venta", product: "Ajeno", sku: null, qty: 1, total: 10 },
    ],
    electronic_documents: o.docs ?? [],
  };
  const counters = {};
  const stats = { rpc: [], upserts: [] };
  class Q {
    constructor(t) { this.t = t; this.f = []; }
    select() { return this; }
    eq(k, v) { this.f.push((r) => r[k] === v); return this; }
    in(k, vs) { this.f.push((r) => vs.includes(r[k])); return this; }
    overlaps(k, vs) { this.f.push((r) => (r[k] || []).some((x) => vs.includes(x))); return this; }
    insert(row) { this.op = "insert"; this.row = row; return this; }
    update(obj) { this.op = "update"; this.obj = obj; return this; }
    upsert(row) { this.op = "upsert"; this.row = row; return this; }
    single() { this.one = true; return this; }
    maybeSingle() { this.one = true; return this; }
    then(res, rej) { return this.run().then(res, rej); }
    async run() {
      const rows = db[this.t];
      if (this.op === "insert") {
        if (this.t === "electronic_documents") {
          const dup = rows.find((r) => r.company_id === this.row.company_id && (r.sale_key === this.row.sale_key || (r.serie === this.row.serie && r.correlativo === this.row.correlativo)));
          if (dup) return { data: null, error: { code: "23505", message: "duplicate" } };
        }
        const r = { id: "dddddddd-0000-4000-8000-" + String(rows.length + 1).padStart(12, "0"), updated_at: new Date().toISOString(), ...this.row };
        rows.push(r);
        return { data: r, error: null };
      }
      if (this.op === "upsert") {
        stats.upserts.push(this.row);
        const i = rows.findIndex((r) => r.company_id === this.row.company_id);
        if (i >= 0) rows[i] = { ...rows[i], ...this.row }; else rows.push(this.row);
        return { data: null, error: null };
      }
      const m = rows.filter((r) => this.f.every((fn) => fn(r)));
      if (this.op === "update") { m.forEach((r) => Object.assign(r, this.obj)); return { data: null, error: null }; }
      return { data: this.one ? (m[0] ?? null) : m, error: null };
    }
  }
  const admin = {
    from: (t) => new Q(t),
    async rpc(name, args) {
      stats.rpc.push([name, args]);
      if (name === "next_einvoice_number") {
        const k = `${args.p_company}|${args.p_serie}`; counters[k] = (counters[k] || 0) + 1;
        return { data: counters[k], error: null };
      }
      if (name === "create_einvoice_document") {
        // Como la función SQL: numera e inserta en una sola operación; si el insert choca, el contador NO avanza.
        const f = args.p_fields, rows = db.electronic_documents;
        if (o.failInsert) return { data: null, error: { code: o.failInsert, message: "falló el insert" } };
        if (rows.find((r) => r.company_id === args.p_company && r.sale_key === f.sale_key)) return { data: null, error: { code: "23505", message: "duplicate" } };
        const k = `${args.p_company}|${args.p_serie}`; counters[k] = (counters[k] || 0) + 1;
        const r = { id: "dddddddd-0000-4000-8000-" + String(rows.length + 1).padStart(12, "0"), updated_at: new Date().toISOString(), company_id: args.p_company, serie: args.p_serie, correlativo: counters[k], ...f };
        rows.push(r);
        return { data: r, error: null };
      }
      if (name === "is_subscription_active") return { data: o.subActive ?? true, error: null };
      return { data: null, error: { message: "rpc desconocida" } };
    },
  };
  return { db, admin, stats };
}

const ACCEPTED = { outcome: "accepted", code: "0", message: "La Boleta numero B001-1, ha sido aceptada", hash: "HASH==", notes: [] };

function setup(o = {}) {
  const ctx = makeDb(o);
  const calls = { emit: [], pdf: [] };
  const handler = createHandler({
    getAdmin: () => ctx.admin,
    verify: async () => ({ id: o.uid ?? OWNER }),
    limit: async () => false,
    emit: async (a) => { calls.emit.push(a); return typeof o.emitResult === "function" ? o.emitResult(calls.emit.length) : (o.emitResult ?? ACCEPTED); },
    pdf: async (a) => { calls.pdf.push(a); return o.pdfBuf === undefined ? Buffer.from("%PDF-1.4") : o.pdfBuf; },
    now: () => new Date("2026-11-14T15:00:00Z"),
    log: { info() {}, warn() {}, error() {} },
  });
  const call = async (body, method = "POST") => { const res = makeRes(); await handler(makeReq(body, method), res); return res; };
  return { ...ctx, calls, call };
}
const emitBody = (x = {}) => ({ action: "emit", companyId: CID, tipoDoc: "03", transactionIds: [T2, T1], client: {}, ...x });

// ── Validaciones puras ─────────────────────────────────────────────────────
test("RUC: verifica longitud, prefijo y dígito verificador; DNI: 8 dígitos", () => {
  assert.equal(isRuc(RUC_OK), true);
  assert.equal(isRuc("20123456787"), false, "dígito verificador mal");
  assert.equal(isRuc("30123456786"), false, "prefijo inexistente");
  assert.equal(isRuc("2012345678"), false);
  assert.equal(isRuc("10000000001"), false);
  assert.equal(isDni("12345678"), true);
  assert.equal(isDni("1234567"), false);
  assert.equal(isDni("1234567a"), false);
});

test("IGV: precio con IGV incluido se desglosa; 118 → base 100 + IGV 18", () => {
  const a = lineAmounts({ qty: 1, price: 118 });
  assert.equal(a.mtoValorVenta, 100); assert.equal(a.igv, 18); assert.equal(a.total, 118);
  const b = lineAmounts({ qty: 2, total: 23.6 });
  assert.equal(b.mtoValorVenta, 20); assert.equal(b.igv, 3.6); assert.equal(b.mtoValorUnitario, 10);
  const c = lineAmounts({ qty: 1, price: 100, igvIncluded: false });
  assert.equal(c.total, 118); assert.equal(c.mtoValorVenta, 100);
  for (const total of [0.1, 3.33, 19.99, 1234.56]) {
    const x = lineAmounts({ qty: 1, total });
    assert.equal(Math.round((x.mtoValorVenta + x.igv) * 100), Math.round(x.total * 100), `valor+igv = total para ${total}`);
  }
});

test("monto en letras (leyenda 1000)", () => {
  assert.equal(amountInWords(53.6), "CINCUENTA Y TRES CON 60/100 SOLES");
  assert.equal(amountInWords(100), "CIEN CON 00/100 SOLES");
  assert.equal(amountInWords(1234.5), "MIL DOSCIENTOS TREINTA Y CUATRO CON 50/100 SOLES");
  assert.equal(amountInWords(21000), "VEINTIUN MIL CON 00/100 SOLES");
  assert.equal(amountInWords(0.5), "CERO CON 50/100 SOLES");
});

test("hora de emisión en Lima (UTC-5)", () => {
  assert.equal(limaIso(new Date("2026-11-14T15:00:00Z")), "2026-11-14T10:00:00-05:00");
  assert.equal(limaIso(new Date("2026-11-15T02:00:00Z")), "2026-11-14T21:00:00-05:00");
});

test("cliente: factura exige RUC+razón social; boleta ≥ S/700 exige documento; boleta chica = clientes varios", () => {
  assert.equal(resolveClient({ tipoDoc: "01", client: { numDoc: "12345678", name: "X" }, total: 10 }).ok, false);
  assert.equal(resolveClient({ tipoDoc: "01", client: { numDoc: RUC_OK, name: "" }, total: 10 }).ok, false);
  const f = resolveClient({ tipoDoc: "01", client: { numDoc: RUC_OK, name: "ACME SAC" }, total: 10 });
  assert.equal(f.client.tipoDoc, "6");
  assert.equal(resolveClient({ tipoDoc: "03", client: {}, total: 700 }).ok, false);
  const v = resolveClient({ tipoDoc: "03", client: {}, total: 699.99 });
  assert.deepEqual([v.client.tipoDoc, v.client.numDoc, v.client.rznSocial], ["0", "0", "CLIENTES VARIOS"]);
  assert.equal(resolveClient({ tipoDoc: "03", client: { numDoc: "12345678", name: "Ana" }, total: 800 }).client.tipoDoc, "1");
  assert.equal(resolveClient({ tipoDoc: "03", client: { numDoc: "123" }, total: 5 }).ok, false);
});

test("payload: totales consistentes y estructura UBL", () => {
  const { payload, total, igv } = buildInvoicePayload({
    settings: { ruc: RUC_OK, razon_social: "MI EMPRESA SAC", igv_included: true }, tipoDoc: "03", serie: "B001", correlativo: 7,
    transactions: [{ product: "Aceite", sku: "A1", qty: 2, total: 23.6 }, { product: "Arroz", sku: null, qty: 1, total: 30 }],
    client: { tipoDoc: "0", numDoc: "0", rznSocial: "CLIENTES VARIOS", address: { direccion: "-" } }, now: new Date("2026-11-14T15:00:00Z"),
  });
  assert.equal(total, 53.6); assert.equal(payload.mtoImpVenta, 53.6);
  assert.equal(Math.round((payload.mtoOperGravadas + payload.mtoIGV) * 100), 5360);
  assert.equal(igv, payload.mtoIGV);
  assert.equal(payload.correlativo, "7"); assert.equal(payload.details.length, 2);
  assert.equal(payload.details[1].codProducto, "P002");
  assert.equal(payload.legends[0].code, "1000");
  assert.ok(payload.details.every((d) => d.tipAfeIgv === 10 && d.unidad === "NIU" && !("_total" in d)));
});

// ── Cliente del proveedor ──────────────────────────────────────────────────
const resp = (status, body) => ({ status, ok: status < 400, json: async () => body });
test("proveedor: aceptado / rechazado por SUNAT / token inválido / 5xx / caída", async () => {
  process.env.APISPERU_BASE_URL = "https://proveedor.test/v1/";
  let seen;
  const f = (r) => async (url, init) => { seen = { url, init }; if (r instanceof Error) throw r; return r; };
  const ok = await emitInvoice({ token: "T", payload: { a: 1 }, fetchFn: f(resp(200, { sunatResponse: { success: true, cdrResponse: { code: "0", description: "ok", notes: ["obs"] } }, hash: "H" })) });
  assert.deepEqual([ok.outcome, ok.code, ok.hash, ok.notes], ["accepted", "0", "H", ["obs"]]);
  assert.equal(seen.url, "https://proveedor.test/v1/invoice/send");
  assert.equal(seen.init.headers.Authorization, "Bearer T");
  const rej = await emitInvoice({ token: "T", payload: {}, fetchFn: f(resp(200, { sunatResponse: { success: false, error: { code: "2800", message: "RUC no existe" } } })) });
  assert.deepEqual([rej.outcome, rej.code], ["rejected", "2800"]);
  assert.equal((await emitInvoice({ token: "T", payload: {}, fetchFn: f(resp(401, {})) })).outcome, "error");
  assert.equal((await emitInvoice({ token: "T", payload: {}, fetchFn: f(resp(502, {})) })).outcome, "error");
  assert.equal((await emitInvoice({ token: "T", payload: {}, fetchFn: f(new Error("net")) })).outcome, "error");
  assert.equal((await emitInvoice({ token: "T", payload: {}, fetchFn: f(resp(422, { message: "campo inválido" })) })).outcome, "rejected");
  delete process.env.APISPERU_BASE_URL;
});

// ── Endpoint ───────────────────────────────────────────────────────────────
test("emitir boleta: 200, correlativo 1 serie B001, guarda el resultado y manda el token al proveedor", async () => {
  const s = setup();
  const res = await s.call(emitBody());
  assert.equal(res.statusCode, 200); assert.equal(res.body.ok, true);
  assert.equal(res.body.document.number, "B001-00000001");
  assert.equal(res.body.document.total, 53.6);
  assert.equal(s.calls.emit.length, 1); assert.equal(s.calls.emit[0].token, TOKEN);
  const doc = s.db.electronic_documents[0];
  assert.equal(doc.status, "accepted"); assert.equal(doc.hash, "HASH=="); assert.equal(doc.sale_key, T1);
  assert.equal(doc.payload.serie, "B001");
  assert.equal(JSON.stringify(res.body).includes(TOKEN), false, "el token jamás sale en la respuesta");
});

test("idempotente: volver a emitir una venta aceptada devuelve el mismo comprobante sin llamar al proveedor", async () => {
  const s = setup();
  await s.call(emitBody());
  const again = await s.call(emitBody());
  assert.equal(again.body.already, true); assert.equal(again.body.document.number, "B001-00000001");
  assert.equal(s.calls.emit.length, 1);
});

test("factura usa serie F001 y contador independiente", async () => {
  const s = setup();
  const res = await s.call(emitBody({ tipoDoc: "01", client: { numDoc: RUC_OK, name: "ACME SAC" } }));
  assert.equal(res.body.document.number, "F001-00000001");
  assert.equal(s.calls.emit[0].payload.client.tipoDoc, "6");
});

test("error del proveedor: ok:false retryable; el reintento reutiliza el MISMO correlativo (sin huecos)", async () => {
  const s = setup({ emitResult: (n) => (n === 1 ? { outcome: "error", message: "El proveedor no respondió a tiempo." } : ACCEPTED) });
  const r1 = await s.call(emitBody());
  assert.equal(r1.body.ok, false); assert.equal(r1.body.retryable, true); assert.equal(r1.body.document.number, "B001-00000001");
  assert.equal(s.db.electronic_documents[0].status, "error");
  const r2 = await s.call(emitBody());
  assert.equal(r2.body.ok, true); assert.equal(r2.body.document.number, "B001-00000001");
  assert.equal(s.stats.rpc.filter(([n]) => n === "create_einvoice_document").length, 1, "un solo correlativo consumido");
  assert.equal(s.db.electronic_documents.length, 1);
});

test("rechazo de SUNAT: se guarda el motivo y no es reintentable a ciegas", async () => {
  const s = setup({ emitResult: { outcome: "rejected", code: "2800", message: "RUC del receptor no existe" } });
  const res = await s.call(emitBody({ tipoDoc: "01", client: { numDoc: RUC_OK, name: "ACME" } }));
  assert.equal(res.body.ok, false); assert.equal(res.body.retryable, false); assert.match(res.body.error, /RUC del receptor/);
  assert.equal(s.db.electronic_documents[0].status, "rejected");
});

test("emisión en curso (pending reciente) → 409; pending viejo se puede retomar", async () => {
  const fresh = new Date("2026-11-14T14:59:30Z").toISOString(), stale = new Date("2026-11-14T14:50:00Z").toISOString();
  const mk = (updated_at) => [{ id: "dddddddd-0000-4000-8000-0000000000aa", company_id: CID, sale_key: T1, transaction_ids: [T1, T2], tipo_doc: "03", serie: "B001", correlativo: 5, status: "pending", updated_at, total: 0, igv: 0 }];
  const a = setup({ docs: mk(fresh) });
  assert.equal((await a.call(emitBody())).statusCode, 409); assert.equal(a.calls.emit.length, 0);
  const b = setup({ docs: mk(stale) });
  const res = await b.call(emitBody());
  assert.equal(res.body.document.number, "B001-00000005"); assert.equal(b.calls.emit.length, 1);
});

test("no se factura dos veces la misma línea (solapamiento con otro comprobante)", async () => {
  const s = setup({ docs: [{ id: "dddddddd-0000-4000-8000-0000000000bb", company_id: CID, sale_key: T2, transaction_ids: [T2], tipo_doc: "03", serie: "B001", correlativo: 1, status: "accepted", updated_at: new Date().toISOString(), total: 30, igv: 4.58 }] });
  const res = await s.call(emitBody());
  assert.equal(res.statusCode, 409); assert.equal(s.calls.emit.length, 0);
});

test("seguridad: líneas de otra empresa, no-ventas, sin sesión de la empresa, rol sin permiso", async () => {
  const s1 = setup();
  assert.equal((await s1.call(emitBody({ transactionIds: [T1, T3] }))).statusCode, 404, "T3 es de otra empresa");
  const s2 = setup({ transactions: [{ id: T1, company_id: CID, type: "compra", product: "x", qty: 1, total: 5 }] });
  assert.equal((await s2.call(emitBody({ transactionIds: [T1] }))).statusCode, 400);
  const s3 = setup();
  assert.equal((await s3.call(emitBody({ companyId: OTHER }))).statusCode, 403, "su perfil es de otra empresa");
  const EMP = "99999999-0000-4000-8000-000000000009";
  const s4 = setup({ uid: EMP, users: [{ id: EMP, company_id: CID, role: "employee", active: true, permissions: { registrar_ventas: false } }] });
  assert.equal((await s4.call(emitBody())).statusCode, 403);
  const s5 = setup({ uid: EMP, users: [{ id: EMP, company_id: CID, role: "employee", active: true, permissions: { registrar_ventas: true } }] });
  assert.equal((await s5.call(emitBody())).statusCode, 200, "un cajero con registrar_ventas sí emite");
  const s6 = setup({ uid: EMP, users: [{ id: EMP, company_id: CID, role: "employee", active: false, permissions: { registrar_ventas: true } }] });
  assert.equal((await s6.call(emitBody())).statusCode, 403, "usuario desactivado");
});

test("suscripción vencida → 402; facturación sin configurar → 400; boleta ≥ 700 sin DNI → 400", async () => {
  assert.equal((await setup({ subActive: false }).call(emitBody())).statusCode, 402);
  assert.equal((await setup({ settings: null }).call(emitBody())).statusCode, 400);
  assert.equal((await setup({ settings: { enabled: false } }).call(emitBody())).statusCode, 400);
  const big = setup({ transactions: [{ id: T1, company_id: CID, type: "venta", product: "TV", qty: 1, total: 900 }] });
  const res = await big.call(emitBody({ transactionIds: [T1] }));
  assert.equal(res.statusCode, 400); assert.match(res.body.error, /DNI/); assert.equal(big.calls.emit.length, 0);
});

test("entradas inválidas: método, acción, companyId, ids", async () => {
  const s = setup();
  assert.equal((await s.call({}, "GET")).statusCode, 405);
  assert.equal((await s.call({ action: "x", companyId: CID })).statusCode, 400);
  assert.equal((await s.call({ action: "emit", companyId: "no-uuid" })).statusCode, 400);
  assert.equal((await s.call(emitBody({ transactionIds: [] }))).statusCode, 400);
  assert.equal((await s.call(emitBody({ transactionIds: ["x"] }))).statusCode, 400);
  assert.equal((await s.call(emitBody({ tipoDoc: "07" }))).statusCode, 400);
});

test("configuración: solo Dueño; no devuelve el token; conserva el token si no se manda uno nuevo", async () => {
  const s = setup({ settings: null });
  const save = await s.call({ action: "settings_save", companyId: CID, enabled: true, apiToken: TOKEN, ruc: RUC_OK, razonSocial: "MI EMPRESA SAC", serieBoleta: "b002", serieFactura: "F002" });
  assert.equal(save.statusCode, 200); assert.equal(save.body.settings.hasToken, true); assert.equal(save.body.settings.serieBoleta, "B002");
  assert.equal(JSON.stringify(save.body).includes(TOKEN), false);
  const get = await s.call({ action: "settings_get", companyId: CID });
  assert.equal(get.body.settings.hasToken, true); assert.equal("apiToken" in get.body.settings, false);
  const stored = s.db.einvoice_settings[0].api_token;
  assert.match(stored, /^v2:k1:/, "M-03: el token se guarda cifrado");
  assert.equal(stored.includes(TOKEN), false);
  assert.equal(decryptSecret(stored, secretAad(CID, "api_token")), TOKEN);
  const again = await s.call({ action: "settings_save", companyId: CID, enabled: true, ruc: RUC_OK, razonSocial: "NUEVA SAC" });
  assert.equal(again.statusCode, 200); assert.equal(s.db.einvoice_settings[0].api_token, stored, "token intacto");
  const EMP = "99999999-0000-4000-8000-000000000009";
  const emp = setup({ uid: EMP, users: [{ id: EMP, company_id: CID, role: "employee", active: true, permissions: { registrar_ventas: true } }] });
  assert.equal((await emp.call({ action: "settings_get", companyId: CID })).statusCode, 403);
  assert.equal((await emp.call({ action: "settings_save", companyId: CID, enabled: true })).statusCode, 403);
});

test("configuración: valida RUC, series, ubigeo y exige token/RUC/razón social para activar", async () => {
  const s = setup({ settings: null });
  const base = { action: "settings_save", companyId: CID, apiToken: TOKEN, ruc: RUC_OK, razonSocial: "X SAC" };
  assert.equal((await s.call({ ...base, ruc: "20123456787" })).statusCode, 400);
  assert.equal((await s.call({ ...base, serieBoleta: "F001" })).statusCode, 400);
  assert.equal((await s.call({ ...base, serieFactura: "B001" })).statusCode, 400);
  assert.equal((await s.call({ ...base, ubigeo: "123" })).statusCode, 400);
  assert.equal((await s.call({ ...base, apiToken: "corto" })).statusCode, 400);
  assert.equal((await s.call({ action: "settings_save", companyId: CID, enabled: true, ruc: RUC_OK, razonSocial: "X" })).statusCode, 400, "activar sin token");
  assert.equal((await s.call({ ...base, enabled: true })).statusCode, 200);
});

test("PDF: lo pide al proveedor con el JSON guardado; 404 si no existe; 502 si el proveedor falla", async () => {
  const s = setup();
  await s.call(emitBody());
  const id = s.db.electronic_documents[0].id;
  const res = makeRes(); await createHandler({ getAdmin: () => s.admin, verify: async () => ({ id: OWNER }), limit: async () => false, pdf: async (a) => { s.calls.pdf.push(a); return Buffer.from("%PDF"); }, log: { info() {}, warn() {}, error() {} } })(makeReq({ action: "pdf", companyId: CID, documentId: id }), res);
  assert.equal(res.statusCode, 200); assert.equal(res.headers["Content-Type"], "application/pdf");
  assert.equal(s.calls.pdf[0].payload.serie, "B001");
  assert.equal((await s.call({ action: "pdf", companyId: CID, documentId: "dddddddd-0000-4000-8000-0000000000ff" })).statusCode, 404);
  const bad = setup({ pdfBuf: null }); await bad.call(emitBody());
  assert.equal((await bad.call({ action: "pdf", companyId: CID, documentId: bad.db.electronic_documents[0].id })).statusCode, 502);
});

test("status: el cajero ve solo si está activa; sin permiso → 403; sin configurar → false", async () => {
  const EMP = "99999999-0000-4000-8000-000000000009";
  const mkEmp = (perm) => ({ uid: EMP, users: [{ id: EMP, company_id: CID, role: "employee", active: true, permissions: { registrar_ventas: perm } }] });
  const on = await setup(mkEmp(true)).call({ action: "status", companyId: CID });
  assert.deepEqual(on.body, { ok: true, enabled: true, environment: "beta" });
  assert.equal(JSON.stringify(on.body).includes(TOKEN), false);
  assert.equal((await setup(mkEmp(false)).call({ action: "status", companyId: CID })).statusCode, 403);
  assert.equal((await setup({ settings: null }).call({ action: "status", companyId: CID })).body.enabled, false);
});

test("api/_sunatValidation.js es copia exacta de src/utils/sunatValidation.js (api no importa fuera de api/)", async () => {
  const { readFileSync } = await import("node:fs");
  const strip = (s) => s.split("\n").filter((l) => !l.startsWith("// COPIA de") && !l.startsWith("// (no importar")).join("\n");
  assert.equal(strip(readFileSync(new URL("../../api/_sunatValidation.js", import.meta.url), "utf8")), readFileSync(new URL("../../src/utils/sunatValidation.js", import.meta.url), "utf8"));
  for (const f of ["sunat.js", "_sunatPayload.js", "_sunatPdf.js", "_ubl.js", "_ublDocs.js"]) {
    assert.doesNotMatch(readFileSync(new URL(`../../api/${f}`, import.meta.url), "utf8"), /from "\.\.\/src\//, `${f} importa de src/`);
  }
});

// ── M-03: token del proveedor cifrado ─────────────────────────────────────────
test("M-03: con el token cifrado en la base, al emitir se usa el token en claro (y legado en texto plano también)", async () => {
  const enc = encryptSecret(TOKEN, secretAad(CID, "api_token"));
  const s = setup({ settings: { ...setup({}).db.einvoice_settings[0], api_token: enc } });
  const res = await s.call(emitBody({}));
  assert.equal(res.statusCode, 200);
  assert.equal(s.calls.emit[0].token, TOKEN);
  assert.equal(JSON.stringify(res.body).includes(TOKEN), false);
});

test("M-03: un token cifrado para OTRA empresa o campo no se descifra (AAD)", async () => {
  const enc = encryptSecret(TOKEN, secretAad(OTHER, "api_token"));
  const s = setup({ settings: { ...setup({}).db.einvoice_settings[0], api_token: enc } });
  const res = await s.call(emitBody({}));
  assert.notEqual(res.statusCode, 200);
  assert.equal(s.calls.emit.length, 0, "no se llamó al proveedor");
});

test("M-03: guardar un token sin clave de cifrado en el servidor responde 503 y no guarda nada", async () => {
  const s = setup({ settings: null });
  process.env.EINVOICE_ENCRYPTION_KEY = "";
  const r = await s.call({ action: "settings_save", companyId: CID, enabled: true, apiToken: TOKEN, ruc: RUC_OK, razonSocial: "X SAC" });
  process.env.EINVOICE_ENCRYPTION_KEY = "ab".repeat(32);
  assert.equal(r.statusCode, 503); assert.match(r.body.error, /EINVOICE_ENCRYPTION_KEY/);
  assert.equal(s.db.einvoice_settings.length, 0);
});

// ── L-02: numeración atómica ───────────────────────────────────────────────
test("L-02: la emisión numera e inserta con UNA sola llamada atómica (ya no next_einvoice_number + insert)", async () => {
  const s = setup();
  const res = await s.call(emitBody());
  assert.equal(res.body.ok, true);
  assert.deepEqual(s.stats.rpc.map(([n]) => n).filter((n) => /einvoice/.test(n)), ["create_einvoice_document"]);
  const [, args] = s.stats.rpc.find(([n]) => n === "create_einvoice_document");
  assert.equal(args.p_serie, "B001");
  assert.deepEqual(args.p_fields.transaction_ids, [T1, T2].sort());
  assert.equal(args.p_fields.status, "pending");
});

test("L-02: si el insert falla, no se gasta el correlativo ni queda un documento a medias", async () => {
  const s = setup({ failInsert: "XX000" });
  const res = await s.call(emitBody());
  assert.equal(res.statusCode, 500);
  assert.equal(s.db.electronic_documents.length, 0);
});

// ── L-03: el comprobante existente debe cubrir las MISMAS líneas ───────────
test("L-03: mismo primer id pero otras líneas → 409, NO se devuelve el comprobante de otra selección", async () => {
  const s = setup();
  const first = await s.call(emitBody({ transactionIds: [T1, T2] }));
  assert.equal(first.body.ok, true);
  const ids = [T1, T2].sort();
  // Otra selección que comparte la primera línea (la que usa como sale_key) pero no la segunda.
  const other = ids[0] === T1 ? [T1] : [T2];
  const res = await s.call(emitBody({ transactionIds: other }));
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /otras líneas/);
  assert.equal(s.db.electronic_documents.length, 1);
});

test("L-03: el reintento con las mismas líneas (en otro orden) sigue devolviendo el comprobante ya emitido", async () => {
  const s = setup();
  await s.call(emitBody({ transactionIds: [T1, T2] }));
  const again = await s.call(emitBody({ transactionIds: [T2, T1] }));
  assert.equal(again.body.ok, true); assert.equal(again.body.already, true);
});
