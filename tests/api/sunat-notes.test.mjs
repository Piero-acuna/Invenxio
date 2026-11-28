import test from "node:test";
import assert from "node:assert/strict";
import forge from "node-forge";
import { zipSync, strToU8 } from "fflate";
import { XMLValidator } from "fast-xml-parser";
import { buildNoteXml, buildVoidedXml, buildSummaryXml, summaryId } from "../../api/_ublDocs.js";
import { loadPfx, signUbl, verifySignature } from "../../api/_sign.js";
import { interpretTicket, interpretStatus } from "../../api/_sunatSoap.js";
import { buildInvoicePayload } from "../../api/_sunatPayload.js";
import { renderDirectPdf } from "../../api/_sunatPdf.js";
import { createHandler } from "../../api/sunat.js";
import { CID, makeRes, makeReq } from "./helpers.mjs";

const RUC = "20123456786";
const NOW = new Date("2026-11-14T15:00:00Z");
const CO = { ruc: RUC, razonSocial: "MI & EMPRESA <SAC>", nombreComercial: "MI", address: { ubigeo: "150101", departamento: "LIMA", provincia: "LIMA", distrito: "LIMA", urbanizacion: "-", direccion: "Av. 1", codLocal: "0000" } };
const CLIENT_F = { tipoDoc: "6", numDoc: "20100070970", rznSocial: "ACME SAC", address: { direccion: "Av. 1" } };
const CLIENT_B = { tipoDoc: "1", numDoc: "12345678", rznSocial: "JUAN PEREZ", address: { direccion: "-" } };
const TX = [{ product: 'Aceite "1L" & más', sku: "A1", qty: 2, total: 23.6 }, { product: "Arroz", sku: null, qty: 3, total: 30 }];
const base = (tipoDoc, client) => buildInvoicePayload({
  settings: { ruc: RUC, razon_social: CO.razonSocial, ubigeo: "150101", igv_included: true }, tipoDoc,
  serie: tipoDoc === "01" ? "F001" : "B001", correlativo: 7, transactions: TX, client, now: NOW,
});
const notePayload = (tipoDoc = "07", ref = { tipoDoc: "01", numDoc: "F001-00000007" }) => {
  const b = base("01", CLIENT_F);
  return { ...b.payload, tipoDoc, serie: tipoDoc === "07" ? "FC01" : "FD01", correlativo: "3", company: CO, ref, motivo: { code: "01", desc: "Anulación de la operación" } };
};

let keys;
function pfx() {
  keys ||= forge.pki.rsa.generateKeyPair(2048);
  const c = forge.pki.createCertificate(); c.publicKey = keys.publicKey; c.serialNumber = "01";
  c.validity.notBefore = new Date(Date.now() - 86400e3); c.validity.notAfter = new Date(Date.now() + 86400e3 * 30);
  c.setSubject([{ name: "commonName", value: "T" }]); c.setIssuer([{ name: "commonName", value: "T" }]); c.sign(keys.privateKey, forge.md.sha256.create());
  const der = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [c], "pw", { algorithm: "3des" })).getBytes();
  return loadPfx(forge.util.encode64(der), "pw");
}

// ── XML ────────────────────────────────────────────────────────────────────
test("nota de crédito y débito: XML bien formado, referencia/motivo, escapes y firma válida", () => {
  for (const t of ["07", "08"]) {
    const xml = buildNoteXml(notePayload(t));
    assert.equal(XMLValidator.validate(xml), true);
    assert.match(xml, t === "07" ? /<CreditNote / : /<DebitNote /);
    assert.match(xml, /<cbc:ID>(FC01|FD01)-3<\/cbc:ID>/);
    assert.match(xml, /<cbc:ReferenceID>F001-00000007<\/cbc:ReferenceID>/);
    assert.match(xml, /<cbc:ResponseCode[^>]*>01<\/cbc:ResponseCode>/);
    assert.match(xml, /<cbc:DocumentTypeCode[^>]*>01<\/cbc:DocumentTypeCode>/);
    assert.equal(XMLValidator.validate(xml), true, "razón social con <> no rompe el XML");
    const p = pfx(); const signed = signUbl(xml, p);
    assert.equal(verifySignature(signed.xml, p.certPem), true);
    assert.equal(verifySignature(signed.xml.replace("53.60", "99.99"), p.certPem), false);
  }
  assert.throws(() => buildNoteXml({ ...notePayload(), tipoDoc: "01" }));
});

test("baja (RA) y resumen diario (RC): bien formados, firmados y con los datos de la línea", () => {
  const ra = buildVoidedXml({ id: "RA-20261114-1", referenceDate: "2026-11-13", issueDate: "2026-11-14", company: CO, lines: [{ tipoDoc: "01", serie: "F001", correlativo: 7, reason: "Error & <RUC>" }] });
  assert.equal(XMLValidator.validate(ra), true);
  assert.match(ra, /<VoidedDocuments /); assert.match(ra, /<cbc:ID>RA-20261114-1<\/cbc:ID>/);
  assert.match(ra, /<sac:DocumentSerialID>F001<\/sac:DocumentSerialID>/); assert.match(ra, /<sac:DocumentNumberID>7<\/sac:DocumentNumberID>/);
  assert.match(ra, /<!\[CDATA\[Error & <RUC>\]\]>/, "motivo dentro de CDATA");
  const rc = buildSummaryXml({ id: "RC-20261114-1", referenceDate: "2026-11-13", issueDate: "2026-11-14", company: CO, lines: [{ tipoDoc: "03", serie: "B001", correlativo: 7, client: CLIENT_B, status: 3, total: 53.6, valorGravado: 45.42, igv: 8.18 }] });
  assert.equal(XMLValidator.validate(rc), true);
  assert.match(rc, /<SummaryDocuments /); assert.match(rc, /<cbc:ID>B001-7<\/cbc:ID>/); assert.match(rc, /<cbc:ConditionCode>3<\/cbc:ConditionCode>/);
  const p = pfx();
  for (const x of [ra, rc]) assert.equal(verifySignature(signUbl(x, p).xml, p.certPem), true);
  assert.equal(summaryId("RA", "2026-11-14", 2), "RA-20261114-2");
});

// ── SOAP: ticket y estado ──────────────────────────────────────────────────
const env = (inner) => `<soap-env:Envelope xmlns:soap-env="http://schemas.xmlsoap.org/soap/envelope/"><soap-env:Body>${inner}</soap-env:Body></soap-env:Envelope>`;
const cdr = (code, desc) => Buffer.from(zipSync({ "R-x.xml": strToU8(`<?xml version="1.0"?><ar:ApplicationResponse xmlns:ar="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cac:DocumentResponse><cac:Response><cbc:ResponseCode>${code}</cbc:ResponseCode><cbc:Description>${desc}</cbc:Description></cac:Response></cac:DocumentResponse></ar:ApplicationResponse>`) })).toString("base64");

test("sendSummary: ticket → pendiente; fallas de SUNAT → error/rechazo", () => {
  assert.deepEqual(interpretTicket(200, env("<br:sendSummaryResponse xmlns:br=\"http://service.sunat.gob.pe\"><ticket>1700000001</ticket></br:sendSummaryResponse>")), { outcome: "pending", ticket: "1700000001" });
  assert.equal(interpretTicket(500, "x").outcome, "error");
  assert.equal(interpretTicket(200, "<basura").outcome, "error");
});

test("getStatus: 0 aceptado, 98 en proceso, 99 rechazado, CDR con código distinto de 0 → rechazado", () => {
  const st = (code, content = "") => env(`<br:getStatusResponse xmlns:br="http://service.sunat.gob.pe"><status><content>${content}</content><statusCode>${code}</statusCode></status></br:getStatusResponse>`);
  const ok = interpretStatus(200, st("0", cdr("0", "La Comunicación de baja ha sido aceptada")));
  assert.equal(ok.outcome, "accepted"); assert.match(ok.cdrXml, /ResponseCode/);
  assert.equal(interpretStatus(200, st("98")).outcome, "pending");
  assert.equal(interpretStatus(200, st("99", cdr("2324", "El comprobante ya fue dado de baja"))).outcome, "rejected");
  assert.equal(interpretStatus(200, st("0", cdr("2324", "ya dado de baja"))).outcome, "rejected");
  assert.equal(interpretStatus(503, "").outcome, "error");
});

test("PDF de nota de crédito se genera con referencia al comprobante", async () => {
  const buf = await renderDirectPdf({ payload: notePayload("07"), hash: "H==" });
  assert.equal(buf.subarray(0, 5).toString(), "%PDF-");
});

// ── Endpoint ───────────────────────────────────────────────────────────────
const SALE_ID = "eeeeeeee-0000-4000-8000-0000000000e1";
const SALE_PEND = "eeeeeeee-0000-4000-8000-0000000000e2";
const DOC_ID = "dddddddd-0000-4000-8000-0000000000f1";
const BOL_ID = "dddddddd-0000-4000-8000-0000000000f2";
function mkApi(o = {}) {
  const fac = base("01", CLIENT_F), bol = base("03", CLIENT_B);
  const db = {
    users: [{ id: CID, company_id: CID, role: o.role || "owner", active: true, permissions: o.perms || {} }],
    einvoice_settings: [{ company_id: CID, enabled: true, provider: o.provider || "sunat", environment: "beta", ruc: RUC, razon_social: "MI EMPRESA SAC", igv_included: true, serie_boleta: "B001", serie_factura: "F001", sol_user: "MODDATOS", sol_pass_enc: "v1:x", cert_pfx_enc: "v1:x", cert_pass_enc: "v1:x", api_token: "t" }],
    transactions: [],
    supplier_sales: [{ id: SALE_ID, company_id: CID, product: "Aceite", pack_name: "Caja x12", sku: "A1", qty: 2, total: 236, status: "Entregado" }, { id: SALE_PEND, company_id: CID, product: "Arroz", pack_name: null, sku: null, qty: 1, total: 50, status: "Pendiente" }],
    electronic_documents: [
      { id: DOC_ID, company_id: CID, sale_key: "aaaaaaaa-0000-4000-8000-0000000000f1", transaction_ids: [], tipo_doc: "01", serie: "F001", correlativo: 7, status: "accepted", provider: "sunat", client_tipo_doc: "6", client_num_doc: "20100070970", client_name: "ACME SAC", total: fac.total, igv: fac.igv, payload: { ...fac.payload, company: CO }, updated_at: NOW.toISOString() },
      { id: BOL_ID, company_id: CID, sale_key: "aaaaaaaa-0000-4000-8000-0000000000f2", transaction_ids: [], tipo_doc: "03", serie: "B001", correlativo: 4, status: "accepted", provider: "sunat", client_tipo_doc: "1", client_num_doc: "12345678", client_name: "JUAN PEREZ", total: bol.total, igv: bol.igv, payload: { ...bol.payload, company: CO }, updated_at: NOW.toISOString() },
    ],
  };
  const counters = {};
  class Q {
    constructor(t) { this.t = t; this.f = []; }
    select() { return this; } eq(k, v) { this.f.push((r) => r[k] === v); return this; } in(k, vs) { this.f.push((r) => vs.includes(r[k])); return this; }
    delete() { this.op = "d"; return this; }
    overlaps(k, vs) { this.f.push((r) => (r[k] || []).some((x) => vs.includes(x))); return this; }
    insert(row) { this.op = "i"; this.row = row; return this; } update(x) { this.op = "u"; this.obj = x; return this; }
    single() { this.one = true; return this; } maybeSingle() { this.one = true; return this; }
    then(a, b) { return this.run().then(a, b); }
    async run() {
      const rows = db[this.t];
      if (this.op === "i") {
        if (rows.some((r) => r.company_id === this.row.company_id && (r.sale_key === this.row.sale_key || (r.serie === this.row.serie && r.correlativo === this.row.correlativo)))) return { data: null, error: { code: "23505", message: "dup" } };
        const r = { id: "dddddddd-0000-4000-8000-" + String(100 + rows.length).padStart(12, "0"), updated_at: NOW.toISOString(), ...this.row };
        rows.push(r); return { data: r, error: null };
      }
      const m = rows.filter((r) => this.f.every((fn) => fn(r)));
      if (this.op === "d") { m.forEach((r) => rows.splice(rows.indexOf(r), 1)); return { data: null, error: null }; }
      if (this.op === "u") { m.forEach((r) => Object.assign(r, this.obj)); return { data: null, error: null }; }
      return { data: this.one ? (m[0] ?? null) : m, error: null };
    }
  }
  const admin = { from: (t) => new Q(t), async rpc(n, a) {
    if (n === "create_einvoice_document") {
      const f = a.p_fields, rows = db.electronic_documents;
      if (rows.some((r) => r.company_id === a.p_company && r.sale_key === f.sale_key)) return { data: null, error: { code: "23505", message: "dup" } };
      counters[a.p_serie] = (counters[a.p_serie] || 0) + 1;
      const r = { id: "dddddddd-0000-4000-8000-" + String(100 + rows.length).padStart(12, "0"), updated_at: NOW.toISOString(), company_id: a.p_company, serie: a.p_serie, correlativo: counters[a.p_serie], ...f };
      rows.push(r); return { data: r, error: null };
    }
    if (n === "next_einvoice_number") { counters[a.p_serie] = (counters[a.p_serie] || 0) + 1; return { data: counters[a.p_serie], error: null }; }
    return { data: true, error: null };
  } };
  const calls = { emit: [], submit: [], check: [] };
  const deps = {
    emitDirect: async ({ payload }) => { calls.emit.push(payload); return { outcome: o.emitOutcome || "accepted", code: "0", message: "ok", hash: "H", xml: "<x/>", cdrXml: "<c/>" }; },
    submitSummary: async ({ payload }) => { calls.submit.push(payload); return o.submit || { outcome: "pending", ticket: "T123", xml: "<x/>", hash: "H" }; },
    checkTicket: async ({ ticket }) => { calls.check.push(ticket); const q = o.checks || [{ outcome: "accepted", code: "0", message: "aceptada", cdrXml: "<c/>" }]; return q[Math.min(calls.check.length - 1, q.length - 1)]; },
    sleep: async () => {},
  };
  const handler = createHandler({ getAdmin: () => admin, verify: async () => ({ id: CID }), limit: async () => false, now: () => o.now || NOW, ...(o.clock ? { clock: o.clock } : {}), log: { info() {}, warn() {}, error() {} }, ...deps });
  return { db, calls, call: async (b) => { const res = makeRes(); await handler(makeReq(b, "POST"), res); return res; } };
}
const NOTE = (x = {}) => ({ action: "note", companyId: CID, kind: "07", documentId: DOC_ID, reasonCode: "01", reason: "Anulación", ...x });

test("nota de crédito por anulación: copia completa, serie FC01, referencia y estado aceptado", async () => {
  const a = mkApi(); const r = await a.call(NOTE());
  assert.equal(r.body.ok, true); assert.equal(r.body.document.number, "FC01-00000001"); assert.equal(r.body.document.refNumber, "F001-00000007");
  const p = a.calls.emit[0];
  assert.equal(p.tipoDoc, "07"); assert.deepEqual(p.ref, { tipoDoc: "01", numDoc: "F001-00000007" }); assert.equal(p.motivo.code, "01");
  assert.equal(p.mtoImpVenta, a.db.electronic_documents[0].total); assert.equal(p.details.length, 2);
  const row = a.db.electronic_documents[2];
  assert.equal(row.ref_document_id, DOC_ID); assert.equal(row.reason_code, "01"); assert.equal(row.client_num_doc, "20100070970");
});

test("nota sobre boleta usa BC01; débito usa FD01 y exige ítems", async () => {
  const a = mkApi();
  assert.equal((await a.call(NOTE({ documentId: BOL_ID }))).body.document.number, "BC01-00000001");
  const d1 = await a.call({ ...NOTE({ kind: "08", reasonCode: "02" }) });
  assert.equal(d1.statusCode, 400); assert.match(d1.body.error, /ítems/);
  const d2 = await a.call({ ...NOTE({ kind: "08", reasonCode: "02" }), items: [{ description: "Intereses", qty: 1, total: 11.8 }] });
  assert.equal(d2.body.document.number, "FD01-00000001"); assert.equal(a.calls.emit.at(-1).mtoImpVenta, 11.8);
});

test("nota de crédito parcial por ítems; el acumulado no puede superar el original", async () => {
  const a = mkApi(); // total original 53.60
  const ok = await a.call(NOTE({ reasonCode: "07", items: [{ description: "Aceite devuelto", qty: 1, total: 11.8 }] }));
  assert.equal(ok.body.ok, true); assert.equal(a.calls.emit[0].mtoImpVenta, 11.8);
  const mucho = await a.call(NOTE({ reasonCode: "07", items: [{ description: "Otro", qty: 1, total: 50 }] }));
  assert.equal(mucho.statusCode, 400); assert.match(mucho.body.error, /no pueden superar/);
  assert.equal((await a.call(NOTE({ reasonCode: "07", items: [{ description: "Resto", qty: 1, total: 41.8 }] }))).body.ok, true);
});

test("notas: validaciones (motivo, tipo, referencia no aceptada, solo emisor directo, solo Dueño)", async () => {
  const a = mkApi();
  assert.equal((await a.call(NOTE({ kind: "01" }))).statusCode, 400);
  assert.equal((await a.call(NOTE({ reasonCode: "99" }))).statusCode, 400);
  assert.equal((await a.call(NOTE({ documentId: "no" }))).statusCode, 400);
  assert.equal((await a.call(NOTE({ reasonCode: "07" }))).statusCode, 400, "motivo parcial sin ítems");
  a.db.electronic_documents[0].status = "rejected";
  assert.equal((await a.call(NOTE())).statusCode, 409);
  assert.equal((await mkApi({ provider: "apisperu" }).call(NOTE())).statusCode, 400);
  assert.equal((await mkApi({ role: "employee" }).call(NOTE())).statusCode, 403);
});

test("nota: idempotente por requestId y el rechazo de SUNAT se informa sin perder el documento", async () => {
  const a = mkApi(); const rid = "bbbbbbbb-0000-4000-8000-000000000001";
  const r1 = await a.call(NOTE({ requestId: rid })); const r2 = await a.call(NOTE({ requestId: rid }));
  assert.equal(r2.body.already, true); assert.equal(a.calls.emit.length, 1); assert.equal(r1.body.document.id, r2.body.document.id);
  const b = mkApi({ emitOutcome: "rejected" }); const r = await b.call(NOTE());
  assert.equal(r.body.ok, false); assert.equal(b.db.electronic_documents[2].status, "rejected");
});

test("baja de factura: RA con ticket, consulta inline y marca el original como dado de baja", async () => {
  const a = mkApi(); const r = await a.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "Error en el RUC" });
  assert.equal(r.body.ok, true); assert.equal(r.body.document.status, "accepted"); assert.equal(r.body.document.number, "RA-20261114-1");
  const p = a.calls.submit[0]; assert.equal(p.kind, "RA"); assert.equal(p.id, "RA-20261114-1");
  assert.equal(p.referenceDate, "2026-11-14"); assert.deepEqual(p.lines[0], { tipoDoc: "01", serie: "F001", correlativo: 7, reason: "Error en el RUC" });
  assert.equal(a.db.electronic_documents[0].status, "voided"); assert.equal(a.db.electronic_documents[2].ticket, "T123");
  assert.equal((await a.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "x" })).statusCode, 409, "ya dado de baja");
});

test("anulación de boleta: RC con ConditionCode 3 y datos de la boleta", async () => {
  const a = mkApi(); const r = await a.call({ action: "void", companyId: CID, documentId: BOL_ID, reason: "Venta cancelada" });
  assert.equal(r.body.ok, true); assert.equal(r.body.document.number, "RC-20261114-1");
  const l = a.calls.submit[0].lines[0];
  assert.equal(a.calls.submit[0].kind, "RC"); assert.equal(l.status, 3); assert.equal(l.tipoDoc, "03"); assert.equal(l.client.numDoc, "12345678");
  assert.equal(l.total, a.db.electronic_documents[1].total); assert.equal(a.db.electronic_documents[1].status, "voided");
});

test("baja: ventana de 7 días, motivo obligatorio y solo comprobantes aceptados", async () => {
  const late = mkApi({ now: new Date("2026-11-22T15:00:00Z") });
  const r = await late.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "x" });
  assert.equal(r.statusCode, 409); assert.match(r.body.error, /nota de crédito/);
  const a = mkApi();
  assert.equal((await a.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "  " })).statusCode, 400);
  a.db.electronic_documents[0].status = "error";
  assert.equal((await a.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "x" })).statusCode, 409);
});

test("baja pendiente en SUNAT: queda con ticket y check_status la resuelve", async () => {
  const a = mkApi({ checks: [{ outcome: "pending" }, { outcome: "pending" }, { outcome: "pending" }, { outcome: "accepted", code: "0", message: "ok", cdrXml: "<c/>" }] });
  const r = await a.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "x" });
  assert.equal(r.body.ok, true); assert.equal(r.body.pending, true); assert.equal(a.calls.check.length, 3);
  assert.equal(a.db.electronic_documents[0].status, "accepted", "el original aún no se marca");
  const ra = a.db.electronic_documents[2];
  const c = await a.call({ action: "check_status", companyId: CID, documentId: ra.id });
  assert.equal(c.body.document.status, "accepted"); assert.equal(a.db.electronic_documents[0].status, "voided");
  assert.equal(a.db.electronic_documents[2].cdr_xml, "<c/>");
});

test("baja rechazada o con error de envío: informa el motivo y no toca el original", async () => {
  const rej = mkApi({ checks: [{ outcome: "rejected", code: "2324", message: "ya dado de baja" }] });
  const r = await rej.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "x" });
  assert.equal(r.body.ok, false); assert.equal(r.body.document.status, "rejected"); assert.equal(rej.db.electronic_documents[0].status, "accepted");
  const err = mkApi({ submit: { outcome: "error", message: "SUNAT no disponible" } });
  const e = await err.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "x" });
  assert.equal(e.body.ok, false); assert.equal(e.body.retryable, true); assert.equal(err.db.electronic_documents[0].status, "accepted");
});

test("PDF no aplica a bajas/resúmenes y check_status exige ticket", async () => {
  const a = mkApi(); await a.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "x" });
  const ra = a.db.electronic_documents[2];
  assert.equal((await a.call({ action: "pdf", companyId: CID, documentId: ra.id })).statusCode, 400);
  assert.equal((await a.call({ action: "check_status", companyId: CID, documentId: DOC_ID })).statusCode, 400);
});

test("emitir sobre una venta cuyo comprobante ya fue dado de baja: 409, no reutiliza el número", async () => {
  const a = mkApi();
  const tx = "aaaaaaaa-0000-4000-8000-0000000000f1";
  a.db.electronic_documents[0].status = "voided"; a.db.electronic_documents[0].transaction_ids = [tx];
  a.db.transactions.push({ id: tx, company_id: CID, type: "venta", product: "X", sku: "X", qty: 1, total: 10 });
  const r = await a.call({ action: "emit", companyId: CID, tipoDoc: "01", transactionIds: [tx], client: { numDoc: "20100070970", name: "ACME SAC" } });
  assert.equal(r.statusCode, 409); assert.match(r.body.error, /dado de baja/); assert.equal(a.calls.emit.length, 0);
});

test("settings_delete: borra la configuración (credenciales) sin tocar comprobantes; solo Dueño", async () => {
  const a = mkApi();
  const r = await a.call({ action: "settings_delete", companyId: CID });
  assert.equal(r.body.ok, true); assert.equal(r.body.settings.hasCertificate, false); assert.equal(r.body.settings.ruc, "");
  assert.equal(a.db.einvoice_settings.length, 0); assert.equal(a.db.electronic_documents.length, 2, "los comprobantes se conservan");
  assert.equal((await mkApi({ role: "employee" }).call({ action: "settings_delete", companyId: CID })).statusCode, 403);
});

const SUP = (x = {}) => ({ action: "emit", companyId: CID, source: "supplier_sale", saleId: SALE_ID, tipoDoc: "01", client: { numDoc: "20100070970", name: "PROVEEDOR SAC", address: "Av. 1" }, ...x });

test("venta a proveedor: factura con una línea, sale_key = id de la venta y número correlativo", async () => {
  const a = mkApi(); const r = await a.call(SUP());
  assert.equal(r.body.ok, true); assert.equal(r.body.document.number, "F001-00000001");
  const p = a.calls.emit[0];
  assert.equal(p.details.length, 1); assert.equal(p.details[0].descripcion, "Aceite — Caja x12");
  assert.equal(p.mtoImpVenta, 236); assert.equal(p.client.numDoc, "20100070970");
  const row = a.db.electronic_documents.at(-1);
  assert.equal(row.sale_key, SALE_ID); assert.deepEqual(row.transaction_ids, [SALE_ID]);
  const again = await a.call(SUP()); assert.equal(again.body.already, true); assert.equal(a.calls.emit.length, 1);
});

test("venta a proveedor: pendiente → 409; inexistente → 404; cliente inválido → 400", async () => {
  const a = mkApi();
  assert.equal((await a.call(SUP({ saleId: SALE_PEND }))).statusCode, 409);
  assert.equal((await a.call(SUP({ saleId: "eeeeeeee-0000-4000-8000-0000000000ff" }))).statusCode, 404);
  assert.equal((await a.call(SUP({ client: { numDoc: "123", name: "X" } }))).statusCode, 400);
  assert.equal(a.calls.emit.length, 0);
});

test("permisos: facturar venta a proveedor exige gestionar_proveedores; ventas de tienda, registrar_ventas", async () => {
  const sup = mkApi({ role: "employee", perms: { gestionar_proveedores: true } });
  assert.equal((await sup.call(SUP())).body.ok, true);
  assert.equal((await sup.call({ action: "status", companyId: CID })).statusCode, 200);
  const store = mkApi({ role: "employee", perms: { registrar_ventas: true } });
  assert.equal((await store.call(SUP())).statusCode, 403);
  const none = mkApi({ role: "employee", perms: {} });
  assert.equal((await none.call(SUP())).statusCode, 403);
  assert.equal((await none.call({ action: "status", companyId: CID })).statusCode, 403);
});

// ── M-04: presupuesto de tiempo de la baja ────────────────────────────────────
test("M-04: si el envío de la baja tardó casi todo el tiempo, no se consulta el ticket inline: queda pendiente con ticket guardado", async () => {
  let t = 0; const clock = () => t;
  const a = mkApi({ clock, checks: [{ outcome: "accepted", code: "0", message: "ok", cdrXml: "<c/>" }] });
  // simula un envío lento a SUNAT (30 s)
  const orig = a.calls.submit.push.bind(a.calls.submit); a.calls.submit.push = (x) => { t += 30_000; return orig(x); };
  const r = await a.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "x" });
  assert.equal(r.statusCode, 200); assert.equal(r.body.pending, true);
  assert.equal(a.calls.check.length, 0, "no se consultó el ticket");
  assert.equal(a.db.electronic_documents[2].ticket, "T123", "el ticket quedó guardado");
  assert.equal(a.db.electronic_documents[2].status, "pending");
  assert.equal(a.db.electronic_documents[0].status, "accepted");
  const c = await a.call({ action: "check_status", companyId: CID, documentId: a.db.electronic_documents[2].id });
  assert.equal(c.body.document.status, "accepted"); assert.equal(a.db.electronic_documents[0].status, "voided");
});

test("M-04: las consultas inline se detienen cuando ya no cabe otra llamada completa dentro del presupuesto", async () => {
  let t = 0; const clock = () => t;
  const a = mkApi({ clock, submit: { outcome: "pending", ticket: "T9", xml: "<x/>", hash: "H" }, checks: [{ outcome: "pending" }] });
  const orig = a.calls.check.push.bind(a.calls.check); a.calls.check.push = (x) => { t += 12_000; return orig(x); };
  const r = await a.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "x" });
  assert.equal(r.body.pending, true);
  assert.ok(a.calls.check.length >= 1 && a.calls.check.length < 3, `consultas: ${a.calls.check.length}`);
});

test("M-04: con SUNAT rápido sigue resolviendo la baja en la misma llamada", async () => {
  const a = mkApi({ clock: () => 0 });
  const r = await a.call({ action: "void", companyId: CID, documentId: DOC_ID, reason: "x" });
  assert.equal(r.body.ok, true); assert.equal(r.body.document.status, "accepted");
});
