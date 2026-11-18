// ─────────────────────────────────────────────────────────────────────────────
// api/_apisperu.js — cliente del proveedor de facturación electrónica APIsPERU
// (https://apisperu.com/servicios/facturacion · plan gratuito: 200 comprobantes/mes).
// El proveedor genera el XML UBL 2.1, lo firma con el certificado y la clave SOL
// que la empresa registró en SU panel, y lo envía a SUNAT. Invenxio solo manda el
// JSON del comprobante con el token de la empresa.
//
// ⚠️ Los nombres de campos de la respuesta se leen de forma defensiva: la
// documentación del proveedor (facturacion.apisperu.com/doc) es la fuente de
// verdad. Verifica con el entorno beta antes de producción. La URL base se puede
// cambiar con APISPERU_BASE_URL sin tocar el código.
// ─────────────────────────────────────────────────────────────────────────────
export const DEFAULT_BASE_URL = "https://facturacion.apisperu.com/api/v1";
const TIMEOUT_MS = 25_000;

function baseUrl() {
  return (process.env.APISPERU_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

async function call(path, { token, payload, fetchFn, accept = "application/json" }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetchFn(`${baseUrl()}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: accept, Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Emite (firma y envía a SUNAT) una factura/boleta.
 * @returns {{ outcome: "accepted"|"rejected"|"error", code?: string, message?: string, hash?: string, notes?: string[] }}
 *   accepted = SUNAT aceptó (código 0 o con observaciones); rejected = SUNAT lo rechazó (corregir datos);
 *   error = fallo de red/proveedor/credenciales (reintentable).
 */
export async function emitInvoice({ token, payload, fetchFn }) {
  let res;
  try {
    res = await call("/invoice/send", { token, payload, fetchFn });
  } catch (err) {
    return { outcome: "error", message: err?.name === "AbortError" ? "El proveedor no respondió a tiempo." : "No se pudo contactar al proveedor." };
  }
  let body = null;
  try { body = await res.json(); } catch { /* respuesta no JSON */ }

  if (res.status === 401 || res.status === 403) {
    return { outcome: "error", code: String(res.status), message: "Token del proveedor inválido o sin permiso." };
  }
  if (res.status === 429) return { outcome: "error", code: "429", message: "Límite del plan del proveedor alcanzado." };
  if (res.status >= 500) return { outcome: "error", code: String(res.status), message: "El proveedor tuvo un error. Intenta de nuevo." };

  const sunat = body?.sunatResponse ?? body ?? {};
  const cdr = sunat?.cdrResponse ?? null;
  if (sunat?.success === true && cdr) {
    const code = String(cdr.code ?? "0");
    return {
      outcome: "accepted",
      code,
      message: cdr.description || "Aceptado por SUNAT.",
      hash: body?.hash || null,
      notes: Array.isArray(cdr.notes) ? cdr.notes.map(String) : [],
    };
  }
  const errObj = sunat?.error ?? null;
  if (errObj?.code || errObj?.message) {
    return { outcome: "rejected", code: String(errObj.code ?? ""), message: String(errObj.message ?? "SUNAT rechazó el comprobante.") };
  }
  // 4xx con validación del proveedor (campos mal formados) → datos a corregir.
  if (res.status >= 400) {
    const msg = body?.message || body?.error || `El proveedor rechazó la solicitud (${res.status}).`;
    return { outcome: "rejected", code: String(res.status), message: typeof msg === "string" ? msg : JSON.stringify(msg).slice(0, 300) };
  }
  return { outcome: "error", message: "Respuesta inesperada del proveedor." };
}

/** Genera el PDF (A4) del comprobante a partir del mismo JSON. Devuelve Buffer o null. */
export async function renderPdf({ token, payload, fetchFn }) {
  try {
    const res = await call("/invoice/pdf", { token, payload, fetchFn, accept: "application/pdf" });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}
