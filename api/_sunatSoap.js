// Cliente SOAP del servicio billService de SUNAT (SEE – Del contribuyente): sendBill.
// Envía el comprobante firmado dentro de un .zip y lee el CDR (Constancia de Recepción) que devuelve.
//   Beta:       https://e-beta.sunat.gob.pe/ol-ti-itcpfegem-beta/billService   (usuario <RUC>MODDATOS / MODDATOS)
//   Producción: https://e-factura.sunat.gob.pe/ol-ti-itcpfegem/billService    (usuario <RUC><usuario SOL secundario>)
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { XMLParser } from "fast-xml-parser";

export const ENDPOINTS = {
  beta: "https://e-beta.sunat.gob.pe/ol-ti-itcpfegem-beta/billService",
  produccion: "https://e-factura.sunat.gob.pe/ol-ti-itcpfegem/billService",
};
const TIMEOUT_MS = 30_000;
const xmlEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: true, trimValues: true, parseTagValue: false });

export function endpointFor(environment) {
  const env = environment === "produccion" ? "PROD" : "BETA";
  return process.env[`SUNAT_BILLSERVICE_URL_${env}`] || ENDPOINTS[environment === "produccion" ? "produccion" : "beta"];
}

/** Empaqueta el XML firmado como SUNAT lo exige: ZIP con un solo archivo <nombre>.xml, nombre del zip = <nombre>.zip */
export function buildZip(baseName, signedXml) {
  return Buffer.from(zipSync({ [`${baseName}.xml`]: strToU8(signedXml) }, { level: 9 }));
}

export function buildSendBillEnvelope({ username, password, baseName, zipBuf }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://service.sunat.gob.pe" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">
 <soapenv:Header><wsse:Security><wsse:UsernameToken><wsse:Username>${xmlEsc(username)}</wsse:Username><wsse:Password>${xmlEsc(password)}</wsse:Password></wsse:UsernameToken></wsse:Security></soapenv:Header>
 <soapenv:Body><ser:sendBill><fileName>${xmlEsc(baseName)}.zip</fileName><contentFile>${zipBuf.toString("base64")}</contentFile></ser:sendBill></soapenv:Body>
</soapenv:Envelope>`;
}

// Fallas de SUNAT que NO son del comprobante: credenciales/permisos/servicio. Se corrigen y se reintenta.
const CONFIG_FAULTS = new Set(["0100", "0101", "0102", "0103", "0104", "0105", "0106", "0109", "0110", "0111", "0112", "0113", "0125", "0126", "0127", "0130", "0131", "0132", "0133", "0134", "0135", "0136", "0137", "0138"]);
const FAULT_HINTS = {
  "0102": "Usuario o clave SOL incorrectos.",
  "0103": "Usuario o clave SOL incorrectos.",
  "0111": "El usuario SOL no tiene el perfil «Envío de comprobantes electrónicos». Actívalo en SUNAT Operaciones en Línea.",
  "0109": "El servicio de SUNAT no está disponible. Intenta en unos minutos.",
  "0151": "Nombre de archivo inválido.",
};

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** Lee el CDR (zip base64 → R-xxx.xml). */
export function parseCdr(applicationResponseB64) {
  const files = unzipSync(new Uint8Array(Buffer.from(applicationResponseB64, "base64")));
  const name = Object.keys(files).find((n) => /\.xml$/i.test(n) && /(^|\/)R-/i.test(n)) || Object.keys(files).find((n) => /\.xml$/i.test(n));
  if (!name) throw new Error("El CDR no contiene un XML.");
  const cdrXml = strFromU8(files[name]);
  const root = parser.parse(cdrXml)?.ApplicationResponse || {};
  const resp = asArray(root.DocumentResponse)[0]?.Response || {};
  return {
    cdrXml,
    code: String(resp.ResponseCode ?? ""),
    description: String(resp.Description ?? ""),
    notes: asArray(root.Note).map(String),
  };
}

function interpretFault(fault) {
  const fcode = String(fault.faultcode ?? "");
  const num = /(\d{4})/.exec(fcode)?.[1] || /(\d{4})/.exec(String(fault.faultstring ?? ""))?.[1] || "";
  const text = String(fault.faultstring ?? "").trim() || "SUNAT devolvió un error.";
  const msg = FAULT_HINTS[num] || text;
  if (/Server/i.test(fcode) || CONFIG_FAULTS.has(num)) return { outcome: "error", code: num || undefined, message: msg };
  if (num === "1033") return { outcome: "rejected", code: num, message: "SUNAT ya tiene registrado este comprobante con otros datos (error 1033). Revisa la serie y el correlativo." };
  return { outcome: "rejected", code: num || undefined, message: msg };
}

/**
 * Traduce la respuesta HTTP/SOAP de SUNAT a un resultado uniforme.
 * @returns {{outcome:"accepted"|"rejected"|"error", code?:string, message?:string, notes?:string[], cdrXml?:string}}
 */
export function interpretResponse(status, bodyText) {
  let doc = null;
  try { doc = parser.parse(bodyText); } catch { /* no es XML */ }
  const body = doc?.Envelope?.Body;
  if (body?.Fault) return interpretFault(body.Fault);
  const b64 = body?.sendBillResponse?.applicationResponse;
  if (status === 200 && b64) {
    let cdr;
    try { cdr = parseCdr(String(b64)); } catch { return { outcome: "error", message: "No se pudo leer el CDR de SUNAT." }; }
    if (cdr.code === "0") return { outcome: "accepted", code: "0", message: cdr.description || "Aceptado por SUNAT.", notes: cdr.notes, cdrXml: cdr.cdrXml };
    return { outcome: "rejected", code: cdr.code, message: cdr.description || "SUNAT rechazó el comprobante.", cdrXml: cdr.cdrXml };
  }
  if (status >= 500) return { outcome: "error", code: String(status), message: "SUNAT no está disponible en este momento. Intenta de nuevo." };
  return { outcome: "error", message: "Respuesta inesperada de SUNAT." };
}

export async function sendBill({ environment, username, password, baseName, zipBuf, fetchFn }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(endpointFor(environment), {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: "" },
      body: buildSendBillEnvelope({ username, password, baseName, zipBuf }),
      signal: ctrl.signal,
    });
    return interpretResponse(res.status, await res.text());
  } catch (err) {
    return { outcome: "error", message: err?.name === "AbortError" ? "SUNAT no respondió a tiempo." : "No se pudo contactar a SUNAT." };
  } finally {
    clearTimeout(timer);
  }
}

// ── Resúmenes y bajas (envío asíncrono con ticket) ───────────────────────────
const SOAP_OPEN = (username, password) => `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://service.sunat.gob.pe" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">
 <soapenv:Header><wsse:Security><wsse:UsernameToken><wsse:Username>${xmlEsc(username)}</wsse:Username><wsse:Password>${xmlEsc(password)}</wsse:Password></wsse:UsernameToken></wsse:Security></soapenv:Header>
 <soapenv:Body>`;
const SOAP_CLOSE = `</soapenv:Body>
</soapenv:Envelope>`;

export const buildSendSummaryEnvelope = ({ username, password, baseName, zipBuf }) =>
  `${SOAP_OPEN(username, password)}<ser:sendSummary><fileName>${xmlEsc(baseName)}.zip</fileName><contentFile>${zipBuf.toString("base64")}</contentFile></ser:sendSummary>${SOAP_CLOSE}`;
export const buildGetStatusEnvelope = ({ username, password, ticket }) =>
  `${SOAP_OPEN(username, password)}<ser:getStatus><ticket>${xmlEsc(ticket)}</ticket></ser:getStatus>${SOAP_CLOSE}`;

async function post({ environment, envelope, fetchFn }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(endpointFor(environment), {
      method: "POST", headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: "" }, body: envelope, signal: ctrl.signal,
    });
    return { status: res.status, text: await res.text() };
  } catch (err) {
    return { failure: err?.name === "AbortError" ? "SUNAT no respondió a tiempo." : "No se pudo contactar a SUNAT." };
  } finally {
    clearTimeout(timer);
  }
}

/** sendSummary → { outcome: "pending", ticket } | { outcome: "rejected"|"error", ... } */
export function interpretTicket(status, bodyText) {
  let body = null;
  try { body = parser.parse(bodyText)?.Envelope?.Body; } catch { /* no XML */ }
  if (body?.Fault) return interpretFault(body.Fault);
  const ticket = body?.sendSummaryResponse?.ticket;
  if (status === 200 && ticket) return { outcome: "pending", ticket: String(ticket) };
  if (status >= 500) return { outcome: "error", code: String(status), message: "SUNAT no está disponible en este momento. Intenta de nuevo." };
  return { outcome: "error", message: "Respuesta inesperada de SUNAT." };
}

/** getStatus → accepted (código 0) | pending (98) | rejected (99 u otro) | error */
export function interpretStatus(status, bodyText) {
  let body = null;
  try { body = parser.parse(bodyText)?.Envelope?.Body; } catch { /* no XML */ }
  if (body?.Fault) return interpretFault(body.Fault);
  const st = body?.getStatusResponse?.status;
  if (status === 200 && st) {
    const code = String(st.statusCode ?? "");
    if (code === "98") return { outcome: "pending", code, message: "SUNAT todavía está procesando el envío." };
    let cdr = null;
    if (st.content) { try { cdr = parseCdr(String(st.content)); } catch { /* CDR ilegible */ } }
    if (code === "0") {
      if (cdr && cdr.code !== "0") return { outcome: "rejected", code: cdr.code, message: cdr.description || "SUNAT rechazó el envío.", cdrXml: cdr.cdrXml };
      return { outcome: "accepted", code: "0", message: cdr?.description || "Aceptado por SUNAT.", notes: cdr?.notes || [], cdrXml: cdr?.cdrXml };
    }
    return { outcome: "rejected", code: cdr?.code || code, message: cdr?.description || "SUNAT rechazó el envío.", cdrXml: cdr?.cdrXml };
  }
  if (status >= 500) return { outcome: "error", code: String(status), message: "SUNAT no está disponible en este momento. Intenta de nuevo." };
  return { outcome: "error", message: "Respuesta inesperada de SUNAT." };
}

export async function sendSummary({ environment, username, password, baseName, zipBuf, fetchFn }) {
  const r = await post({ environment, envelope: buildSendSummaryEnvelope({ username, password, baseName, zipBuf }), fetchFn });
  return r.failure ? { outcome: "error", message: r.failure } : interpretTicket(r.status, r.text);
}

export async function getStatus({ environment, username, password, ticket, fetchFn }) {
  const r = await post({ environment, envelope: buildGetStatusEnvelope({ username, password, ticket }), fetchFn });
  return r.failure ? { outcome: "error", message: r.failure } : interpretStatus(r.status, r.text);
}
