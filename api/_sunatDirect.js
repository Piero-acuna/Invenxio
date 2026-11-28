// Emisor propio: arma el UBL, lo firma con el certificado de la empresa y lo envía directo a SUNAT.
// Mismo contrato que api/_apisperu.js (emitInvoice) para que api/sunat.js use uno u otro.
import { decryptSecret, secretAad } from "./_crypto.js";
import { buildInvoiceXml, fileBaseName } from "./_ubl.js";
import { buildNoteXml, buildVoidedXml, buildSummaryXml } from "./_ublDocs.js";
import { loadPfx, signUbl, verifySignature } from "./_sign.js";
import { buildZip, sendBill, sendSummary, getStatus } from "./_sunatSoap.js";

/** Credenciales ya descifradas de la fila de einvoice_settings (lanza si no se pueden usar). */
export function readCredentials(settings) {
  const aad = (field) => secretAad(settings.company_id, field);   // v2 liga el cifrado a empresa+campo; v1 lo ignora
  const pfx = loadPfx(decryptSecret(settings.cert_pfx_enc, aad("cert_pfx_enc")), decryptSecret(settings.cert_pass_enc, aad("cert_pass_enc")));
  return { pfx, solUser: settings.sol_user, solPass: decryptSecret(settings.sol_pass_enc, aad("sol_pass_enc")) };
}

/**
 * @returns {{outcome, code?, message?, hash?, notes?, xml?, cdrXml?}}
 *  `error` = reintentable (red/credenciales/certificado); `rejected` = SUNAT lo rechazó (corregir datos).
 */
export async function emitDirect({ settings, payload, fetchFn }) {
  let creds;
  try {
    creds = readCredentials(settings);
  } catch (e) {
    if (e?.config) return { outcome: "error", message: "El servidor no tiene configurada la clave de cifrado de credenciales." };
    return { outcome: "error", message: `No se pudo usar el certificado: ${e.message}` };
  }
  let signed;
  try {
    const unsigned = payload.tipoDoc === "07" || payload.tipoDoc === "08" ? buildNoteXml(payload) : buildInvoiceXml(payload);
    signed = signUbl(unsigned, creds.pfx);
    if (!verifySignature(signed.xml, creds.pfx.certPem)) return { outcome: "error", message: "La firma digital generada no es válida." };
  } catch {
    return { outcome: "error", message: "No se pudo firmar el comprobante." };
  }
  const baseName = fileBaseName(payload.company.ruc, payload.tipoDoc, payload.serie, payload.correlativo);
  const r = await sendBill({
    environment: settings.environment,
    username: `${payload.company.ruc}${creds.solUser}`,
    password: creds.solPass,
    baseName,
    zipBuf: buildZip(baseName, signed.xml),
    fetchFn,
  });
  return { ...r, hash: signed.digest, xml: signed.xml };
}

/**
 * Comunicación de baja (RA) o resumen diario (RC): firma y envía; SUNAT responde con un ticket que se
 * consulta después con checkTicket(). payload = { kind:"RA"|"RC", id, referenceDate, issueDate, company, lines }.
 * @returns {{outcome:"pending"|"rejected"|"error", ticket?, message?, code?, hash?, xml?}}
 */
export async function submitSummary({ settings, payload, fetchFn }) {
  let creds;
  try { creds = readCredentials(settings); } catch (e) {
    if (e?.config) return { outcome: "error", message: "El servidor no tiene configurada la clave de cifrado de credenciales." };
    return { outcome: "error", message: `No se pudo usar el certificado: ${e.message}` };
  }
  let signed;
  try {
    signed = signUbl(payload.kind === "RA" ? buildVoidedXml(payload) : buildSummaryXml(payload), creds.pfx);
    if (!verifySignature(signed.xml, creds.pfx.certPem)) return { outcome: "error", message: "La firma digital generada no es válida." };
  } catch {
    return { outcome: "error", message: "No se pudo firmar el documento." };
  }
  const baseName = `${payload.company.ruc}-${payload.id}`;
  const r = await sendSummary({
    environment: settings.environment, username: `${payload.company.ruc}${creds.solUser}`, password: creds.solPass,
    baseName, zipBuf: buildZip(baseName, signed.xml), fetchFn,
  });
  return { ...r, hash: signed.digest, xml: signed.xml };
}

/** Consulta el resultado de un ticket de baja/resumen. @returns {{outcome:"accepted"|"pending"|"rejected"|"error", ...}} */
export async function checkTicket({ settings, ticket, fetchFn }) {
  let creds;
  try { creds = readCredentials(settings); } catch (e) {
    return { outcome: "error", message: e?.config ? "El servidor no tiene configurada la clave de cifrado de credenciales." : `No se pudo usar el certificado: ${e.message}` };
  }
  return getStatus({ environment: settings.environment, username: `${settings.ruc}${creds.solUser}`, password: creds.solPass, ticket, fetchFn });
}
