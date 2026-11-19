// Cliente del endpoint /api/sunat (facturación electrónica SUNAT). El token del proveedor
// nunca llega al navegador: solo viaja la sesión del usuario y el servidor hace el resto.
import { supabase } from "./firestore/shared";
import { parseJsonResponse } from "../utils/errors";

async function post(body, { raw = false } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch("/api/sunat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify(body),
  });
  if (raw) return res;
  const data = await parseJsonResponse(res);
  if (!res.ok && !data?.document) throw new Error(data?.error || "No se pudo completar la operación.");
  return data;
}

/** Borra la configuración SUNAT (RUC, SOL, certificado, token). Los comprobantes emitidos se conservan. */
export async function deleteEinvoiceSettings(companyId) {
  return (await post({ action: "settings_delete", companyId })).settings;
}

/** ¿Hay facturación electrónica activa para esta empresa? (cualquier usuario que pueda vender) */
export async function getEinvoiceStatus(companyId) {
  try { return (await post({ action: "status", companyId })).enabled === true; } catch { return false; }
}

export async function getEinvoiceSettings(companyId) {
  return (await post({ action: "settings_get", companyId })).settings;
}

export async function saveEinvoiceSettings(companyId, settings) {
  return (await post({ action: "settings_save", companyId, ...settings })).settings;
}

/**
 * Emite el comprobante electrónico de una venta.
 * @returns {{ ok: boolean, retryable?: boolean, error?: string, document?: object, already?: boolean }}
 */
export async function emitEinvoice(companyId, { transactionIds, saleId, source, tipoDoc, client }) {
  return post({ action: "emit", companyId, transactionIds, saleId, source, tipoDoc, client });
}

/** Abre el PDF del comprobante emitido en una pestaña nueva. */
export async function openEinvoicePdf(companyId, documentId) {
  const res = await post({ action: "pdf", companyId, documentId }, { raw: true });
  if (!res.ok) {
    let msg = "No se pudo obtener el PDF.";
    try { msg = (await res.json()).error || msg; } catch { /* no JSON */ }
    throw new Error(msg);
  }
  const url = URL.createObjectURL(await res.blob());
  const w = window.open(url, "_blank", "noopener");
  if (!w) { const a = document.createElement("a"); a.href = url; a.download = "comprobante.pdf"; a.click(); }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Libro de comprobantes (solo Dueño por RLS). */
export async function listEinvoiceDocuments(companyId, limit = 50) {
  const { data, error } = await supabase.from("electronic_documents")
    .select("id, tipo_doc, serie, correlativo, status, total, client_name, ref_number, reason, ticket, sunat_message, created_at, provider, has_xml, has_cdr")
    .eq("company_id", companyId).order("created_at", { ascending: false }).limit(limit);
  if (error) throw error;
  return (data || []).map(({ has_xml, has_cdr, ...r }) => ({ ...r, hasXml: has_xml === true, hasCdr: has_cdr === true }));
}

/** Descarga el XML firmado (kind "xml") o el CDR de SUNAT (kind "cdr"). */
export async function downloadEinvoiceFile(companyId, documentId, kind = "xml", filename = "comprobante") {
  const res = await post({ action: "xml", companyId, documentId, kind }, { raw: true });
  if (!res.ok) {
    let msg = "No se pudo descargar el archivo.";
    try { msg = (await res.json()).error || msg; } catch { /* no JSON */ }
    throw new Error(msg);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a"); a.href = url; a.download = `${kind === "cdr" ? "R-" : ""}${filename}.xml`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Nota de crédito (07) o débito (08). `items` vacío = copia completa (solo motivos 01/02/03/06 de crédito). */
export async function emitEinvoiceNote(companyId, { kind, documentId, reasonCode, reason, items, requestId }) {
  return post({ action: "note", companyId, kind, documentId, reasonCode, reason, items, requestId });
}

/** Baja de factura (RA) o anulación de boleta (RC) dentro de los 7 días. */
export async function voidEinvoice(companyId, documentId, reason) {
  return post({ action: "void", companyId, documentId, reason });
}

/** Consulta el ticket de una baja que SUNAT aún estaba procesando. */
export async function checkEinvoiceTicket(companyId, documentId) {
  return post({ action: "check_status", companyId, documentId });
}
