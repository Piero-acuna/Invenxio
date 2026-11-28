import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import forge from "node-forge";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { XMLValidator } from "fast-xml-parser";
import { encryptSecret, decryptSecret, encryptionConfigured } from "../../api/_crypto.js";
import { buildInvoiceXml, fileBaseName } from "../../api/_ubl.js";
import { loadPfx, signUbl, verifySignature } from "../../api/_sign.js";
import { buildZip, buildSendBillEnvelope, interpretResponse, parseCdr, endpointFor } from "../../api/_sunatSoap.js";
import { emitDirect } from "../../api/_sunatDirect.js";
import { renderDirectPdf, qrText } from "../../api/_sunatPdf.js";
import { buildInvoicePayload } from "../../api/_sunatPayload.js";
import { createHandler } from "../../api/sunat.js";
import { CID, makeRes, makeReq } from "./helpers.mjs";

const KEY = "ab".repeat(32);
let prevKey;
before(() => { prevKey = process.env.EINVOICE_ENCRYPTION_KEY; process.env.EINVOICE_ENCRYPTION_KEY = KEY; });
after(() => { if (prevKey === undefined) delete process.env.EINVOICE_ENCRYPTION_KEY; else process.env.EINVOICE_ENCRYPTION_KEY = prevKey; });

let cachedKeys;
function makePfx({ pass = "pw", notAfterDays = 365 } = {}) {
  cachedKeys ||= forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = cachedKeys.publicKey; cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 400 * 86400e3);
  cert.validity.notAfter = new Date(Date.now() + notAfterDays * 86400e3);
  cert.setSubject([{ name: "commonName", value: "MI EMPRESA SAC" }]); cert.setIssuer([{ name: "commonName", value: "AC TEST" }]);
  cert.sign(cachedKeys.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(cachedKeys.privateKey, [cert], pass, { algorithm: "3des" });
  return forge.util.encode64(forge.asn1.toDer(p12).getBytes());
}

const RUC = "20123456786";
const NOW = new Date("2026-11-14T15:00:00Z");
function sample({ tipoDoc = "01", client } = {}) {
  return buildInvoicePayload({
    settings: { ruc: RUC, razon_social: "MI & EMPRESA <SAC>", ubigeo: "150101", igv_included: true }, tipoDoc, serie: tipoDoc === "01" ? "F001" : "B001", correlativo: 7,
    transactions: [{ product: 'Aceite "1L" & más', sku: "A1", qty: 2, total: 23.6 }, { product: "Arroz", sku: null, qty: 3, total: 30 }],
    client: client || (tipoDoc === "01" ? { tipoDoc: "6", numDoc: "20100070970", rznSocial: "ACME SAC", address: { direccion: "Av. 1" } } : { tipoDoc: "0", numDoc: "0", rznSocial: "CLIENTES VARIOS", address: { direccion: "-" } }),
    now: NOW,
  }).payload;
}
const cdrZipB64 = (code, desc, notes = []) => {
  const xml = `<?xml version="1.0"?><ar:ApplicationResponse xmlns:ar="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">${notes.map((n) => `<cbc:Note>${n}</cbc:Note>`).join("")}<cac:DocumentResponse><cac:Response><cbc:ResponseCode>${code}</cbc:ResponseCode><cbc:Description>${desc}</cbc:Description></cac:Response></cac:DocumentResponse></ar:ApplicationResponse>`;
  return Buffer.from(zipSync({ "R-20123456786-01-F001-7.xml": strToU8(xml) })).toString("base64");
};
const okEnvelope = (b64) => `<soap-env:Envelope xmlns:soap-env="http://schemas.xmlsoap.org/soap/envelope/"><soap-env:Body><br:sendBillResponse xmlns:br="http://service.sunat.gob.pe"><applicationResponse>${b64}</applicationResponse></br:sendBillResponse></soap-env:Body></soap-env:Envelope>`;
const fault = (code, msg) => `<soap-env:Envelope xmlns:soap-env="http://schemas.xmlsoap.org/soap/envelope/"><soap-env:Body><soap-env:Fault><faultcode>${code}</faultcode><faultstring>${msg}</faultstring></soap-env:Fault></soap-env:Body></soap-env:Envelope>`;

// ── Cifrado ────────────────────────────────────────────────────────────────
test("cifrado AES-GCM: ida y vuelta, IV distinto cada vez, manipulación detectada, exige clave", () => {
  const a = encryptSecret("clave-sol"), b = encryptSecret("clave-sol");
  assert.notEqual(a, b); assert.equal(a.includes("clave-sol"), false);
  assert.equal(decryptSecret(a), "clave-sol");
  assert.equal(decryptSecret(encryptSecret("")), "");
  const parts = a.split(":"); parts[4] = Buffer.from("x" + Buffer.from(parts[4], "base64").toString("latin1")).toString("base64");
  assert.throws(() => decryptSecret(parts.join(":")));
  assert.throws(() => decryptSecret("basura"));
  process.env.EINVOICE_ENCRYPTION_KEY = "corta";
  assert.equal(encryptionConfigured(), false); assert.throws(() => encryptSecret("x"), /EINVOICE_ENCRYPTION_KEY/);
  process.env.EINVOICE_ENCRYPTION_KEY = KEY;
  assert.throws(() => decryptSecret(a.replace(/^v2/, "v9")));
});

// ── Certificado y firma ────────────────────────────────────────────────────
test("certificado: abre el .pfx; contraseña mala, archivo basura y certificado vencido dan mensajes claros", () => {
  const pfx = loadPfx(makePfx(), "pw");
  assert.equal(pfx.subject, "MI EMPRESA SAC"); assert.match(pfx.privateKeyPem, /PRIVATE KEY/); assert.ok(pfx.notAfter > new Date());
  assert.throws(() => loadPfx(makePfx(), "otra"), /contraseña/);
  assert.throws(() => loadPfx("AAAA", "pw"), /no es un \.pfx/);
  assert.throws(() => loadPfx(makePfx({ notAfterDays: -1 }), "pw"), /venció/);
});

test("firma XMLDSig: válida, dentro de ExtensionContent, con X509 y se rompe si se altera el comprobante", () => {
  const pfx = loadPfx(makePfx(), "pw");
  const { xml, digest } = signUbl(buildInvoiceXml(sample()), pfx);
  assert.match(xml, /<ext:ExtensionContent><ds:Signature Id="SignatureSP"/);
  assert.match(xml, /<ds:Reference URI="">/); assert.match(xml, /rsa-sha1/); assert.match(xml, /<ds:X509Certificate>/);
  assert.ok(digest && digest.length > 20);
  assert.equal(verifySignature(xml, pfx.certPem), true);
  assert.equal(verifySignature(xml.replace("<cbc:ID>F001-7<", "<cbc:ID>F001-8<"), pfx.certPem), false);
  assert.equal(verifySignature(xml.replace(/<cbc:PayableAmount currencyID="PEN">[\d.]+/, '<cbc:PayableAmount currencyID="PEN">1.00'), pfx.certPem), false);
});

// ── UBL ────────────────────────────────────────────────────────────────────
test("UBL factura: XML bien formado, orden del esquema, importes, escapes y forma de pago", () => {
  const xml = buildInvoiceXml(sample());
  assert.equal(XMLValidator.validate(xml), true);
  const order = ["UBLExtensions", "UBLVersionID", "CustomizationID", "<cbc:ID>F001-7", "IssueDate", "IssueTime", "InvoiceTypeCode", "Note", "DocumentCurrencyCode", "LineCountNumeric", "<cac:Signature>", "AccountingSupplierParty", "AccountingCustomerParty", "PaymentTerms", "<cac:TaxTotal>", "LegalMonetaryTotal", "InvoiceLine"];
  let last = -1; for (const k of order) { const i = xml.indexOf(k); assert.ok(i > last, `${k} fuera de orden`); last = i; }
  assert.match(xml, /InvoiceTypeCode[^>]*>01</); assert.match(xml, /<cbc:IssueDate>2026-11-14</); assert.match(xml, /<cbc:IssueTime>10:00:00</);
  assert.match(xml, /<cbc:PayableAmount currencyID="PEN">53.60</); assert.match(xml, /<cbc:TaxAmount currencyID="PEN">8.18</);
  assert.match(xml, /schemeID="6"[^>]*>20100070970</);
  assert.ok(xml.includes("MI & EMPRESA <SAC>"), "razón social va en CDATA tal cual");
  assert.ok(xml.includes('Aceite "1L" & más'));
  assert.equal((xml.match(/<cac:InvoiceLine>/g) || []).length, 2);
});

test("UBL boleta: sin forma de pago; cliente sin documento va como '-' (tipo 0)", () => {
  const xml = buildInvoiceXml(sample({ tipoDoc: "03" }));
  assert.equal(XMLValidator.validate(xml), true);
  assert.equal(xml.includes("PaymentTerms"), false);
  assert.match(xml, /InvoiceTypeCode[^>]*>03</); assert.match(xml, /schemeID="0"[^>]*>-</);
  assert.equal(fileBaseName(RUC, "03", "B001", 7), `${RUC}-03-B001-7`);
});

test("UBL: caracteres de control no rompen el XML y ']]>' no cierra el CDATA", () => {
  const p = sample(); p.details[0].descripcion = "Té\u0007 ]]> raro";
  assert.equal(XMLValidator.validate(buildInvoiceXml(p)), true);
});

// ── SOAP / CDR ─────────────────────────────────────────────────────────────
test("zip y sobre SOAP: archivo <nombre>.xml dentro de <nombre>.zip, usuario/clave en WS-Security, valores escapados", () => {
  const zip = buildZip("X-01-F001-7", "<a>é</a>");
  const files = unzipSync(new Uint8Array(zip));
  assert.deepEqual(Object.keys(files), ["X-01-F001-7.xml"]); assert.equal(strFromU8(files["X-01-F001-7.xml"]), "<a>é</a>");
  const env = buildSendBillEnvelope({ username: "20123456786MODDATOS", password: "p&<>w", baseName: "X-01-F001-7", zipBuf: zip });
  assert.match(env, /<wsse:Username>20123456786MODDATOS<\/wsse:Username>/); assert.match(env, /<wsse:Password>p&amp;&lt;&gt;w<\/wsse:Password>/);
  assert.match(env, /<fileName>X-01-F001-7\.zip<\/fileName>/); assert.equal(XMLValidator.validate(env), true);
  assert.equal(endpointFor("beta"), "https://e-beta.sunat.gob.pe/ol-ti-itcpfegem-beta/billService");
  assert.equal(endpointFor("produccion"), "https://e-factura.sunat.gob.pe/ol-ti-itcpfegem/billService");
});

test("respuesta SUNAT: aceptado, aceptado con observaciones, CDR rechazado, fallas y caídas", () => {
  const a = interpretResponse(200, okEnvelope(cdrZipB64("0", "La Factura numero F001-7, ha sido aceptada")));
  assert.deepEqual([a.outcome, a.code, a.message, a.notes], ["accepted", "0", "La Factura numero F001-7, ha sido aceptada", []]); assert.match(a.cdrXml, /ApplicationResponse/);
  const o = interpretResponse(200, okEnvelope(cdrZipB64("0", "ok", ["4287 - observación"])));
  assert.deepEqual(o.notes, ["4287 - observación"]);
  assert.equal(interpretResponse(200, okEnvelope(cdrZipB64("2800", "RUC no existe"))).outcome, "rejected");
  const f1 = interpretResponse(500, fault("soap-env:Client.0111", "El usuario no tiene perfil")); assert.equal(f1.outcome, "error"); assert.match(f1.message, /perfil/);
  assert.equal(interpretResponse(500, fault("soap-env:Client.0102", "Usuario o contraseña incorrectos")).outcome, "error");
  const f2 = interpretResponse(500, fault("soap-env:Client.2800", "El RUC del receptor no existe")); assert.deepEqual([f2.outcome, f2.code], ["rejected", "2800"]);
  assert.equal(interpretResponse(500, fault("soap-env:Client.1033", "x")).outcome, "rejected");
  assert.equal(interpretResponse(500, fault("soap-env:Server.0109", "no disponible")).outcome, "error");
  assert.equal(interpretResponse(503, "<html>gateway</html>").outcome, "error");
  assert.equal(interpretResponse(200, "basura").outcome, "error");
  assert.equal(interpretResponse(200, okEnvelope("AAAA")).outcome, "error");
  assert.equal(parseCdr(cdrZipB64("0", "d")).code, "0");
});

// ── Emisor propio de punta a punta ─────────────────────────────────────────
function directSettings(over = {}) {
  return {
    provider: "sunat", environment: "beta", sol_user: "MODDATOS", sol_pass_enc: encryptSecret("clavesol"),
    cert_pfx_enc: encryptSecret(makePfx()), cert_pass_enc: encryptSecret("pw"), ...over,
  };
}

test("emitDirect: firma, empaqueta y envía con RUC+usuario SOL; devuelve hash, XML firmado y CDR", async () => {
  let sent;
  const fetchFn = async (url, init) => { sent = { url, init }; return { status: 200, text: async () => okEnvelope(cdrZipB64("0", "aceptada")) }; };
  const r = await emitDirect({ settings: directSettings(), payload: sample(), fetchFn });
  assert.equal(r.outcome, "accepted"); assert.ok(r.hash); assert.ok(r.cdrXml); assert.match(r.xml, /<ds:Signature/);
  assert.equal(sent.url, "https://e-beta.sunat.gob.pe/ol-ti-itcpfegem-beta/billService");
  assert.match(sent.init.body, /<wsse:Username>20123456786MODDATOS</); assert.match(sent.init.body, /<wsse:Password>clavesol</);
  const b64 = /<contentFile>([^<]+)</.exec(sent.init.body)[1];
  const files = unzipSync(new Uint8Array(Buffer.from(b64, "base64")));
  assert.deepEqual(Object.keys(files), [`${RUC}-01-F001-7.xml`]);
  assert.equal(verifySignature(strFromU8(files[`${RUC}-01-F001-7.xml`]), loadPfx(makePfx(), "pw").certPem), true, "lo enviado está firmado con el certificado");
});

test("emitDirect: certificado vencido / clave mala / sin clave de cifrado → error reintentable, SUNAT no se llama", async () => {
  let called = 0; const fetchFn = async () => { called++; return { status: 200, text: async () => "" }; };
  const expired = await emitDirect({ settings: directSettings({ cert_pfx_enc: encryptSecret(makePfx({ notAfterDays: -2 })) }), payload: sample(), fetchFn });
  assert.equal(expired.outcome, "error"); assert.match(expired.message, /venció/);
  const badPass = await emitDirect({ settings: directSettings({ cert_pass_enc: encryptSecret("x") }), payload: sample(), fetchFn });
  assert.match(badPass.message, /contraseña/);
  const s = directSettings(); process.env.EINVOICE_ENCRYPTION_KEY = "";
  const noKey = await emitDirect({ settings: s, payload: sample(), fetchFn });
  process.env.EINVOICE_ENCRYPTION_KEY = KEY;
  assert.match(noKey.message, /clave de cifrado/); assert.equal(called, 0);
});

test("emitDirect: red caída → error; SUNAT rechaza → rejected con el código", async () => {
  const down = await emitDirect({ settings: directSettings(), payload: sample(), fetchFn: async () => { throw new Error("net"); } });
  assert.equal(down.outcome, "error");
  const rej = await emitDirect({ settings: directSettings(), payload: sample(), fetchFn: async () => ({ status: 500, text: async () => fault("soap-env:Client.2800", "RUC del receptor no existe") }) });
  assert.deepEqual([rej.outcome, rej.code], ["rejected", "2800"]);
});

// ── PDF ────────────────────────────────────────────────────────────────────
test("PDF propio: genera un PDF válido y el texto del QR sigue el formato SUNAT", async () => {
  const p = sample();
  const buf = await renderDirectPdf({ payload: p, hash: "HASH==" });
  assert.equal(buf.subarray(0, 5).toString(), "%PDF-"); assert.ok(buf.length > 3000);
  assert.equal(qrText(p), `${RUC}|01|F001|00000007|8.18|53.60|2026-11-14|6|20100070970|`);
});

// ── Endpoint: configuración y emisión con emisor propio ────────────────────
function mkApi(o = {}) {
  const db = {
    users: [{ id: CID, company_id: CID, role: "owner", active: true, permissions: {} }],
    einvoice_settings: o.settings ? [o.settings] : [],
    transactions: [{ id: "aaaaaaaa-0000-4000-8000-000000000001", company_id: CID, type: "venta", product: "Aceite", sku: "A1", qty: 2, total: 23.6 }],
    electronic_documents: [],
  };
  class Q {
    constructor(t) { this.t = t; this.f = []; }
    select() { return this; } eq(k, v) { this.f.push((r) => r[k] === v); return this; } in(k, vs) { this.f.push((r) => vs.includes(r[k])); return this; }
    overlaps(k, vs) { this.f.push((r) => (r[k] || []).some((x) => vs.includes(x))); return this; }
    insert(row) { this.op = "i"; this.row = row; return this; } update(o2) { this.op = "u"; this.obj = o2; return this; } upsert(row) { this.op = "up"; this.row = row; return this; }
    single() { this.one = true; return this; } maybeSingle() { this.one = true; return this; }
    then(a, b) { return this.run().then(a, b); }
    async run() {
      const rows = db[this.t];
      if (this.op === "i") { const r = { id: "dddddddd-0000-4000-8000-000000000001", updated_at: new Date().toISOString(), ...this.row }; rows.push(r); return { data: r, error: null }; }
      if (this.op === "up") { const i = rows.findIndex((r) => r.company_id === this.row.company_id); if (i >= 0) rows[i] = { ...rows[i], ...this.row }; else rows.push(this.row); return { data: null, error: null }; }
      const m = rows.filter((r) => this.f.every((fn) => fn(r)));
      if (this.op === "u") { m.forEach((r) => Object.assign(r, this.obj)); return { data: null, error: null }; }
      return { data: this.one ? (m[0] ?? null) : m, error: null };
    }
  }
  const admin = { from: (t) => new Q(t), async rpc(n, a) {
    if (n === "create_einvoice_document") { const r = { id: "dddddddd-0000-4000-8000-000000000001", updated_at: new Date().toISOString(), company_id: a.p_company, serie: a.p_serie, correlativo: 7, ...a.p_fields }; db.electronic_documents.push(r); return { data: r, error: null }; }
    return n === "next_einvoice_number" ? { data: 7, error: null } : { data: true, error: null };
  } };
  const handler = createHandler({ getAdmin: () => admin, verify: async () => ({ id: CID }), limit: async () => false, now: () => NOW, log: { info() {}, warn() {}, error() {} }, ...(o.deps || {}) });
  return { db, call: async (body) => { const res = makeRes(); await handler(makeReq(body, "POST"), res); return res; } };
}
const SAVE = () => ({ action: "settings_save", companyId: CID, enabled: true, provider: "sunat", environment: "beta", ruc: RUC, razonSocial: "MI EMPRESA SAC", solUser: "moddatos", solPassword: "clavesol", certificate: makePfx(), certPassword: "pw" });

test("configurar emisor propio: cifra clave SOL y certificado, valida el .pfx y nunca devuelve secretos", async () => {
  const a = mkApi(); const r = await a.call(SAVE());
  assert.equal(r.statusCode, 200); assert.equal(r.body.settings.provider, "sunat"); assert.equal(r.body.settings.hasCertificate, true);
  assert.equal(r.body.settings.solUser, "MODDATOS"); assert.equal(r.body.settings.certSubject, "MI EMPRESA SAC");
  const row = a.db.einvoice_settings[0];
  for (const f of ["sol_pass_enc", "cert_pfx_enc", "cert_pass_enc"]) assert.match(row[f], /^v2:k1:/);
  assert.equal(JSON.stringify(row).includes("clavesol"), false);
  const out = JSON.stringify((await a.call({ action: "settings_get", companyId: CID })).body);
  assert.equal(out.includes("clavesol"), false); assert.equal(/v[12]:/.test(out), false); assert.equal(out.includes(SAVE().certificate), false);
});

test("configurar emisor propio: errores claros (contraseña del .pfx, vencido, sin clave de cifrado, faltantes)", async () => {
  const a = mkApi();
  assert.match((await a.call({ ...SAVE(), certPassword: "mala" })).body.error, /contraseña/);
  assert.match((await a.call({ ...SAVE(), certificate: makePfx({ notAfterDays: -1 }) })).body.error, /venció/);
  assert.equal((await a.call({ ...SAVE(), certPassword: "" })).statusCode, 400);
  assert.equal((await a.call({ ...SAVE(), solUser: "mal usuario!" })).statusCode, 400);
  assert.equal((await a.call({ ...SAVE(), solPassword: "", certificate: "" })).statusCode, 400, "activar sin credenciales");
  process.env.EINVOICE_ENCRYPTION_KEY = "";
  const r = await a.call(SAVE()); process.env.EINVOICE_ENCRYPTION_KEY = KEY;
  assert.equal(r.statusCode, 503); assert.match(r.body.error, /EINVOICE_ENCRYPTION_KEY/);
});

test("conserva credenciales si no se reenvían, y 'status' exige todo lo del emisor propio", async () => {
  const a = mkApi(); await a.call(SAVE());
  const before = { ...a.db.einvoice_settings[0] };
  const r = await a.call({ action: "settings_save", companyId: CID, enabled: true, provider: "sunat", ruc: RUC, razonSocial: "NUEVA SAC" });
  assert.equal(r.statusCode, 200);
  for (const f of ["sol_pass_enc", "cert_pfx_enc", "cert_pass_enc"]) assert.equal(a.db.einvoice_settings[0][f], before[f]);
  assert.equal((await a.call({ action: "status", companyId: CID })).body.enabled, true);
  delete a.db.einvoice_settings[0].cert_pfx_enc;
  assert.equal((await a.call({ action: "status", companyId: CID })).body.enabled, false);
});

test("emitir con emisor propio: guarda XML firmado y CDR; PDF y descargas funcionan; XML solo Dueño", async () => {
  const a = mkApi({ deps: { fetchFn: async () => ({ status: 200, text: async () => okEnvelope(cdrZipB64("0", "aceptada")) }) } });
  await a.call(SAVE());
  const e = await a.call({ action: "emit", companyId: CID, tipoDoc: "03", transactionIds: ["aaaaaaaa-0000-4000-8000-000000000001"], client: {} });
  assert.equal(e.body.ok, true); assert.equal(e.body.document.number, "B001-00000007");
  const d = a.db.electronic_documents[0];
  assert.equal(d.provider, "sunat"); assert.equal(d.status, "accepted"); assert.match(d.xml_signed, /<ds:Signature/); assert.match(d.cdr_xml, /ResponseCode/); assert.ok(d.hash);
  const pdf = await a.call({ action: "pdf", companyId: CID, documentId: d.id });
  assert.equal(pdf.statusCode, 200); assert.equal(pdf.headers["Content-Type"], "application/pdf");
  const x = await a.call({ action: "xml", companyId: CID, documentId: d.id });
  assert.equal(x.statusCode, 200); assert.match(x.headers["Content-Type"], /xml/);
  assert.equal((await a.call({ action: "xml", companyId: CID, documentId: d.id, kind: "cdr" })).statusCode, 200);
  assert.equal((await a.call({ action: "xml", companyId: CID, documentId: "dddddddd-0000-4000-8000-0000000000ff" })).statusCode, 404);
});
