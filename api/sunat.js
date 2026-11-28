// ─────────────────────────────────────────────────────────────────────────────
// api/sunat.js — Facturación electrónica SUNAT (boletas 03 / facturas 01)
// POST /api/sunat  { action, companyId, ... }
//
//   status         (quien puede vender) → { enabled, environment }
//   settings_get   (Dueño)  → configuración sin el token (solo `hasToken`)
//   settings_save  (Dueño)  → guarda configuración / token del proveedor
//   settings_delete (Dueño) → borra la configuración (credenciales incluidas); no toca comprobantes emitidos
//   emit           (Dueño o quien puede vender) → emite el comprobante de una venta
//   pdf            (Dueño o quien puede vender) → PDF del comprobante emitido
//   xml            (Dueño) → XML firmado / CDR
//   note           (Dueño, emisor directo) → nota de crédito (07) o débito (08) sobre un comprobante aceptado
//   void           (Dueño, emisor directo) → baja: RA (facturas) o RC con anulación (boletas), ≤ 7 días
//   check_status   (Dueño, emisor directo) → consulta el ticket de una baja pendiente
//
// El token del proveedor vive solo en public.einvoice_settings (deny-all para el
// navegador) y NUNCA se devuelve ni se registra en logs.
//
// Idempotencia: cada venta se identifica por `sale_key` (su menor id de
// transacción). Un reintento tras un fallo reutiliza la misma serie-correlativo;
// una venta ya aceptada devuelve el comprobante existente sin volver a emitir.
// ─────────────────────────────────────────────────────────────────────────────
import { randomUUID } from "node:crypto";
import { supabaseAdmin, verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { log as structuredLog } from "./_log.js";
import { emitInvoice, renderPdf } from "./_apisperu.js";
import { buildInvoicePayload, resolveClient, saleTotal, limaIso } from "./_sunatPayload.js";
import { CREDIT_REASONS, DEBIT_REASONS, FULL_COPY_REASONS, summaryId } from "./_ublDocs.js";
import { loadPfx } from "./_sign.js";
import { encryptSecret, encryptionConfigured, readSecret, secretAad } from "./_crypto.js";
import { isRuc, round2 } from "./_sunatValidation.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** ¿Mismo conjunto de ids (sin importar orden ni mayúsculas)? */
const sameIds = (a, b) => {
  const x = [...new Set((a || []).map((i) => String(i).toLowerCase()))].sort();
  const y = [...new Set((b || []).map((i) => String(i).toLowerCase()))].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};
const PENDING_STALE_MS = 2 * 60_000;
const MAX_LINES = 100;

const fail = (status, error) => Object.assign(new Error(error), { status, expose: true });
const docNumber = (serie, correlativo) =>
  /^R[AC]-/.test(serie) ? `${serie}-${correlativo}` : `${serie}-${String(correlativo).padStart(8, "0")}`;
const NOTE_SERIES = { "07": { "01": "FC01", "03": "BC01" }, "08": { "01": "FD01", "03": "BD01" } };
const VOID_WINDOW_DAYS = 7;
const DIRECT_ONLY = "Las notas de crédito/débito y las bajas solo están disponibles con el emisor directo a SUNAT.";
const POLL_TRIES = 3;
const POLL_WAIT_MS = 2000;
// M-04: la función vive 60 s (vercel.json). Cada llamada a SUNAT puede tardar hasta 30 s (_sunatSoap.js), así que
// la consulta inline del ticket solo se intenta si queda tiempo para espera + una llamada completa; si no, la baja
// queda "pending" con su ticket ya guardado y el usuario la resuelve con «Consultar estado».
const FUNCTION_BUDGET_MS = 55_000;
const SOAP_TIMEOUT_MS = 30_000;

function summary(doc, extra = {}) {
  return {
    id: doc.id, status: doc.status, tipoDoc: doc.tipo_doc, serie: doc.serie, correlativo: doc.correlativo,
    number: docNumber(doc.serie, doc.correlativo), code: doc.sunat_code ?? null, message: doc.sunat_message ?? null,
    total: Number(doc.total), igv: Number(doc.igv), ticket: doc.ticket ?? null, refNumber: doc.ref_number ?? null, ...extra,
  };
}

// El emisor directo arrastra firma digital, ZIP, SOAP y PDF (xml-crypto, node-forge, jspdf…).
// Se carga SOLO cuando se usa: si una de esas librerías no arranca en el servidor, falla esa
// acción con un error claro en los logs, en vez de tumbar todo /api/sunat (FUNCTION_INVOCATION_FAILED).
const direct = () => import("./_sunatDirect.js");
const lazyDirect = {
  emitDirect: async (...a) => (await direct()).emitDirect(...a),
  submitSummary: async (...a) => (await direct()).submitSummary(...a),
  checkTicket: async (...a) => (await direct()).checkTicket(...a),
  pdfDirect: async (...a) => (await import("./_sunatPdf.js")).renderDirectPdf(...a),
};

export function createHandler(overrides = {}) {
  const d = {
    getAdmin: supabaseAdmin,
    verify: verifyBearerToken,
    limit: rateLimited,
    fetchFn: (...args) => fetch(...args),
    emit: emitInvoice,
    pdf: renderPdf,
    emitDirect: lazyDirect.emitDirect,
    pdfDirect: lazyDirect.pdfDirect,
    now: () => new Date(),
    clock: () => Date.now(),   // reloj monotónico para el presupuesto de tiempo (inyectable en pruebas)
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    submitSummary: lazyDirect.submitSummary,
    checkTicket: lazyDirect.checkTicket,
    log: structuredLog,
    ...overrides,
  };

  async function loadSettings(admin, companyId) {
    const { data, error } = await admin.from("einvoice_settings").select("*").eq("company_id", companyId).maybeSingle();
    if (error) throw error;
    return data || null;
  }

  // ¿Tiene todo lo necesario para emitir con su proveedor?
  const isReady = (s) => !!(s?.enabled && s.ruc && s.razon_social &&
    (s.provider === "sunat" ? s.sol_user && s.sol_pass_enc && s.cert_pfx_enc && s.cert_pass_enc : s.api_token));

  // ── settings ──────────────────────────────────────────────────────────────
  function publicSettings(s) {
    return {
      enabled: !!s?.enabled, provider: s?.provider || "apisperu", environment: s?.environment || "beta",
      solUser: s?.sol_user || "", hasSolPassword: !!s?.sol_pass_enc, hasCertificate: !!s?.cert_pfx_enc,
      certSubject: s?.cert_subject || "", certExpiresAt: s?.cert_expires_at || null,
      hasToken: !!s?.api_token, ruc: s?.ruc || "", razonSocial: s?.razon_social || "",
      nombreComercial: s?.nombre_comercial || "", direccion: s?.direccion || "", ubigeo: s?.ubigeo || "",
      departamento: s?.departamento || "", provincia: s?.provincia || "", distrito: s?.distrito || "",
      serieBoleta: s?.serie_boleta || "B001", serieFactura: s?.serie_factura || "F001", igvIncluded: s?.igv_included !== false,
    };
  }

  async function saveSettings(admin, companyId, b) {
    const str = (v, max) => (v == null ? null : String(v).trim().slice(0, max) || null);
    const prev = await loadSettings(admin, companyId);
    const row = {
      company_id: companyId,
      enabled: b.enabled === true,
      provider: b.provider === "sunat" ? "sunat" : "apisperu",
      environment: b.environment === "produccion" ? "produccion" : "beta",
      ruc: str(b.ruc, 11), razon_social: str(b.razonSocial, 200), nombre_comercial: str(b.nombreComercial, 200),
      direccion: str(b.direccion, 250), ubigeo: str(b.ubigeo, 6),
      departamento: str(b.departamento, 60), provincia: str(b.provincia, 60), distrito: str(b.distrito, 60),
      serie_boleta: String(b.serieBoleta || "B001").trim().toUpperCase(),
      serie_factura: String(b.serieFactura || "F001").trim().toUpperCase(),
      igv_included: b.igvIncluded !== false,
      updated_at: d.now().toISOString(),
    };
    if (row.ruc && !isRuc(row.ruc)) throw fail(400, "El RUC no es válido.");
    if (row.ubigeo && !/^\d{6}$/.test(row.ubigeo)) throw fail(400, "El ubigeo debe tener 6 dígitos.");
    if (!/^B[A-Z0-9]{3}$/.test(row.serie_boleta)) throw fail(400, "La serie de boletas debe ser B + 3 caracteres (ej. B001).");
    if (!/^F[A-Z0-9]{3}$/.test(row.serie_factura)) throw fail(400, "La serie de facturas debe ser F + 3 caracteres (ej. F001).");
    let token = prev?.api_token || null;
    if (typeof b.apiToken === "string" && b.apiToken.trim()) {
      const t = b.apiToken.trim();
      if (t.length < 20 || t.length > 4000 || /\s/.test(t)) throw fail(400, "El token del proveedor no parece válido.");
      if (!encryptionConfigured()) {
        throw fail(503, "El servidor aún no tiene la clave de cifrado (EINVOICE_ENCRYPTION_KEY). Configúrala en Vercel antes de guardar el token del proveedor.");
      }
      token = encryptSecret(t, secretAad(companyId, "api_token"));   // M-03: el token ya no se guarda en texto plano
    }
    row.api_token = token;

    // Credenciales del emisor propio: se cifran antes de guardarse; si no se envían, se conservan.
    row.sol_user = prev?.sol_user ?? null; row.sol_pass_enc = prev?.sol_pass_enc ?? null;
    row.cert_pfx_enc = prev?.cert_pfx_enc ?? null; row.cert_pass_enc = prev?.cert_pass_enc ?? null;
    row.cert_subject = prev?.cert_subject ?? null; row.cert_expires_at = prev?.cert_expires_at ?? null;
    if (b.solUser != null && String(b.solUser).trim()) {
      const u = String(b.solUser).trim().toUpperCase();
      if (!/^[A-Z0-9]{1,20}$/.test(u)) throw fail(400, "El usuario SOL solo admite letras y números (máx. 20).");
      row.sol_user = u;
    }
    const wantsSecrets = (typeof b.solPassword === "string" && b.solPassword) || (typeof b.certificate === "string" && b.certificate);
    if (wantsSecrets && !encryptionConfigured()) {
      throw fail(503, "El servidor aún no tiene la clave de cifrado (EINVOICE_ENCRYPTION_KEY). Configúrala en Vercel antes de guardar credenciales.");
    }
    if (typeof b.solPassword === "string" && b.solPassword) {
      if (b.solPassword.length > 100) throw fail(400, "La clave SOL no es válida.");
      row.sol_pass_enc = encryptSecret(b.solPassword, secretAad(companyId, "sol_pass_enc"));
    }
    if (typeof b.certificate === "string" && b.certificate) {
      if (b.certificate.length > 400_000) throw fail(400, "El archivo del certificado es demasiado grande.");
      if (typeof b.certPassword !== "string" || !b.certPassword) throw fail(400, "Indica la contraseña del certificado.");
      let pfx;
      try { pfx = loadPfx(b.certificate, b.certPassword); } catch (e) { throw fail(400, e.message); }
      row.cert_pfx_enc = encryptSecret(b.certificate.replace(/\s+/g, ""), secretAad(companyId, "cert_pfx_enc"));
      row.cert_pass_enc = encryptSecret(b.certPassword, secretAad(companyId, "cert_pass_enc"));
      row.cert_subject = String(pfx.subject || "").slice(0, 200) || null;
      row.cert_expires_at = pfx.notAfter.toISOString();
    }

    if (row.enabled) {
      if (!row.ruc) throw fail(400, "Para activar la facturación electrónica falta el RUC.");
      if (!row.razon_social) throw fail(400, "Para activar la facturación electrónica falta la razón social.");
      if (row.provider === "sunat") {
        if (!row.sol_user || !row.sol_pass_enc) throw fail(400, "Para emitir directo a SUNAT faltan el usuario y la clave SOL.");
        if (!row.cert_pfx_enc) throw fail(400, "Para emitir directo a SUNAT falta el certificado digital (.pfx).");
      } else if (!token) {
        throw fail(400, "Para activar la facturación electrónica falta el token del proveedor.");
      }
    }
    const { error } = await admin.from("einvoice_settings").upsert(row, { onConflict: "company_id" });
    if (error) throw error;
    return publicSettings(row);
  }

  // ── emisión ───────────────────────────────────────────────────────────────
  async function emit(admin, caller, companyId, b) {
    const settings = await loadSettings(admin, companyId);
    if (!isReady(settings)) {
      throw fail(400, "La facturación electrónica no está configurada. Actívala en Panel → Facturación.");
    }
    const tipoDoc = b.tipoDoc;
    if (tipoDoc !== "01" && tipoDoc !== "03") throw fail(400, "Tipo de comprobante no válido (01 factura, 03 boleta).");
    let ids, txs;
    if (b.source === "supplier_sale") {
      // Venta de almacén a un proveedor (tabla supplier_sales): una sola línea.
      const saleId = String(b.saleId || "");
      if (!UUID_RE.test(saleId)) throw fail(400, "Indica la venta a proveedor que quieres facturar.");
      const { data: sale, error: sErr } = await admin.from("supplier_sales")
        .select("id, product, pack_name, sku, qty, total, status").eq("company_id", companyId).eq("id", saleId).maybeSingle();
      if (sErr) throw sErr;
      if (!sale) throw fail(404, "No se encontró la venta a proveedor.");
      if (sale.status !== "Entregado") throw fail(409, "Solo se pueden facturar ventas a proveedor ya entregadas.");
      if (!(Number(sale.qty) > 0) || !(Number(sale.total) > 0)) throw fail(400, "La venta debe tener cantidad e importe mayores a cero.");
      ids = [saleId];
      txs = [{ id: saleId, product: sale.pack_name ? `${sale.product} — ${sale.pack_name}` : sale.product, sku: sale.sku, qty: sale.qty, total: sale.total, type: "venta" }];
    } else {
      ids = Array.isArray(b.transactionIds) ? [...new Set(b.transactionIds.map(String))] : [];
      if (ids.length === 0 || ids.length > MAX_LINES || !ids.every((i) => UUID_RE.test(i))) {
        throw fail(400, "Indica las líneas de la venta a facturar.");
      }
      ids.sort();

      const { data: rows, error: txErr } = await admin
        .from("transactions").select("id, product, sku, qty, total, type").eq("company_id", companyId).in("id", ids);
      if (txErr) throw txErr;
      txs = rows;
      if (!txs || txs.length !== ids.length) throw fail(404, "No se encontraron todas las líneas de la venta.");
      if (txs.some((t) => t.type !== "venta" || !(Number(t.qty) > 0) || !(Number(t.total) > 0))) {
        throw fail(400, "Solo se pueden facturar ventas con importe mayor a cero.");
      }
      txs.sort((a, c) => (a.id < c.id ? -1 : 1));
    }

    const igvIncluded = settings.igv_included !== false;
    const total = saleTotal(txs, igvIncluded);
    const cl = resolveClient({ tipoDoc, client: b.client || {}, total });
    if (!cl.ok) throw fail(400, cl.error);

    const saleKey = ids[0];
    const { data: existing, error: exErr } = await admin
      .from("electronic_documents").select("*").eq("company_id", companyId).eq("sale_key", saleKey).maybeSingle();
    if (exErr) throw exErr;

    // L-03: el comprobante existente se identifica por la PRIMERA línea (sale_key); antes se devolvía sin comprobar
    // que las demás líneas fueran las mismas. Si la selección actual no coincide con la del comprobante, es otra venta.
    if (existing && !sameIds(existing.transaction_ids, ids)) {
      throw fail(409, "Ya existe un comprobante emitido con otras líneas de esta venta. Revisa las líneas seleccionadas.");
    }

    if (!existing) {
      // Otra emisión que ya cubra alguna de estas líneas (evita facturar dos veces la misma venta).
      const { data: overlap, error: ovErr } = await admin
        .from("electronic_documents").select("id, status").eq("company_id", companyId)
        .overlaps("transaction_ids", ids).in("status", ["accepted", "pending"]);
      if (ovErr) throw ovErr;
      if (overlap && overlap.length) throw fail(409, "Alguna de estas ventas ya tiene un comprobante electrónico.");
    }

    let doc = existing;
    if (doc) {
      if (doc.status === "accepted") return { ok: true, already: true, document: summary(doc) };
      if (doc.status === "voided") throw fail(409, "Este comprobante fue dado de baja y su número ya no se puede reutilizar.");
      if (doc.status === "pending" && d.now().getTime() - new Date(doc.updated_at).getTime() < PENDING_STALE_MS) {
        throw fail(409, "Este comprobante se está emitiendo. Espera unos segundos.");
      }
      if (doc.tipo_doc !== tipoDoc) {
        throw fail(409, `Ya hay un intento previo de esta venta como ${doc.tipo_doc === "01" ? "factura" : "boleta"} sin resolver. Reintenta con ese tipo.`);
      }
    } else {
      const serie = tipoDoc === "01" ? settings.serie_factura : settings.serie_boleta;
      // L-02: numerar e insertar en UNA transacción (create_einvoice_document): si el insert falla, el
      // correlativo no se gasta y no queda un hueco en la numeración.
      const ins = await admin.rpc("create_einvoice_document", {
        p_company: companyId, p_serie: serie,
        p_fields: {
          sale_key: saleKey, transaction_ids: ids, tipo_doc: tipoDoc,
          status: "pending", environment: settings.environment, provider: settings.provider, created_by: caller.id,
        },
      });
      if (ins.error) {
        if (ins.error.code === "23505") throw fail(409, "Este comprobante ya se está emitiendo.");
        throw ins.error;
      }
      doc = ins.data;
    }

    const built = buildInvoicePayload({
      settings, tipoDoc, serie: doc.serie, correlativo: doc.correlativo, transactions: txs, client: cl.client, now: d.now(),
    });

    return dispatch(admin, companyId, doc, settings, built, {
      client_tipo_doc: cl.client.tipoDoc, client_num_doc: cl.client.numDoc, client_name: cl.client.rznSocial,
    });
  }

  /** Guarda el intento, lo envía por el emisor que corresponde y registra el resultado. */
  async function dispatch(admin, companyId, doc, settings, built, cols) {
    await admin.from("electronic_documents").update({
      status: "pending", updated_at: d.now().toISOString(), payload: built.payload, total: built.total, igv: built.igv, ...cols,
    }).eq("id", doc.id);

    const r = (doc.provider || settings.provider) === "sunat"
      ? await d.emitDirect({ settings, payload: built.payload, fetchFn: d.fetchFn })
      : await d.emit({ token: readSecret(settings.api_token, secretAad(companyId, "api_token")), payload: built.payload, fetchFn: d.fetchFn });
    const status = r.outcome; // accepted | rejected | error
    const patch = {
      status, sunat_code: r.code ?? null, sunat_message: r.message ?? null, hash: r.hash ?? null,
      error: status === "accepted" ? null : (r.message ?? null), updated_at: d.now().toISOString(),
    };
    if (r.xml) patch.xml_signed = r.xml;
    if (r.cdrXml) patch.cdr_xml = r.cdrXml;
    const upd = await admin.from("electronic_documents").update(patch).eq("id", doc.id);
    if (upd.error) d.log.error("sunat: no se pudo guardar el resultado", doc.id, status, upd.error?.message);
    d.log.info("sunat: emisión", { companyId, doc: docNumber(doc.serie, doc.correlativo), status, code: r.code });

    const out = summary({ ...doc, ...patch, total: built.total, igv: built.igv }, { notes: r.notes || [] });
    if (status === "accepted") return { ok: true, document: out };
    // rejected/error: la respuesta es 200 con ok:false para que la UI muestre el motivo exacto.
    return { ok: false, retryable: status === "error", error: r.message || "No se pudo emitir el comprobante.", document: out };
  }

  // ── notas de crédito / débito ─────────────────────────────────────────────
  async function loadDoc(admin, companyId, id) {
    if (!UUID_RE.test(String(id || ""))) throw fail(400, "Documento no válido.");
    const { data, error } = await admin.from("electronic_documents").select("*")
      .eq("company_id", companyId).eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) throw fail(404, "Comprobante no encontrado.");
    return data;
  }

  async function requireDirect(admin, companyId) {
    const settings = await loadSettings(admin, companyId);
    if (!isReady(settings)) throw fail(400, "La facturación electrónica no está configurada. Actívala en Panel → Facturación.");
    if (settings.provider !== "sunat") throw fail(400, DIRECT_ONLY);
    return settings;
  }

  async function note(admin, caller, companyId, b) {
    const settings = await requireDirect(admin, companyId);
    const kind = b.kind;
    if (kind !== "07" && kind !== "08") throw fail(400, "Tipo de nota no válido (07 crédito, 08 débito).");
    const catalog = kind === "07" ? CREDIT_REASONS : DEBIT_REASONS;
    const reasonCode = String(b.reasonCode || "");
    if (!catalog[reasonCode]) throw fail(400, "Motivo de la nota no válido.");
    const reasonText = String(b.reason || catalog[reasonCode]).trim().slice(0, 250);
    if (!reasonText) throw fail(400, "Indica el motivo de la nota.");

    const ref = await loadDoc(admin, companyId, b.documentId);
    if (!["01", "03"].includes(ref.tipo_doc) || ref.status !== "accepted" || !ref.payload) {
      throw fail(409, "Solo se puede emitir una nota sobre una factura o boleta aceptada por SUNAT.");
    }
    const requestId = UUID_RE.test(String(b.requestId || "")) ? String(b.requestId) : randomUUID();

    const { data: existing, error: exErr } = await admin.from("electronic_documents").select("*")
      .eq("company_id", companyId).eq("sale_key", requestId).maybeSingle();
    if (exErr) throw exErr;
    let doc = existing;
    if (doc) {
      if (doc.ref_document_id !== ref.id || doc.tipo_doc !== kind) throw fail(409, "Esta solicitud ya se usó para otro documento.");
      if (doc.status === "accepted") return { ok: true, already: true, document: summary(doc) };
      if (doc.status === "voided") throw fail(409, "Este comprobante fue dado de baja y su número ya no se puede reutilizar.");
      if (doc.status === "pending" && d.now().getTime() - new Date(doc.updated_at).getTime() < PENDING_STALE_MS) {
        throw fail(409, "Esta nota se está emitiendo. Espera unos segundos.");
      }
    }

    // Detalle: copia completa del original o ítems indicados.
    const items = Array.isArray(b.items) ? b.items : [];
    let built;
    if (items.length === 0) {
      if (kind !== "07" || !FULL_COPY_REASONS.includes(reasonCode)) {
        throw fail(400, "Indica los ítems de la nota (descripción, cantidad e importe con IGV).");
      }
      const rp = ref.payload;
      built = { payload: { ...rp, details: rp.details, legends: rp.legends }, total: Number(ref.total), igv: Number(ref.igv) };
    } else {
      if (items.length > MAX_LINES) throw fail(400, "Demasiados ítems.");
      const txs = items.map((it) => ({
        product: String(it?.description || "").trim(), sku: it?.sku ? String(it.sku) : null,
        qty: Number(it?.qty), total: Number(it?.total),
      }));
      if (txs.some((t) => !t.product || !(t.qty > 0) || !(t.total > 0) || !Number.isFinite(t.total))) {
        throw fail(400, "Cada ítem necesita descripción, cantidad e importe mayores a cero.");
      }
      built = buildInvoicePayload({
        settings, tipoDoc: kind, serie: "X", correlativo: 1, transactions: txs, client: ref.payload.client, now: d.now(),
      });
    }

    if (kind === "07") {
      const { data: prev, error: pErr } = await admin.from("electronic_documents").select("id, total")
        .eq("company_id", companyId).eq("ref_document_id", ref.id).eq("tipo_doc", "07").in("status", ["accepted", "pending"]);
      if (pErr) throw pErr;
      const used = round2((prev || []).filter((x) => x.id !== doc?.id).reduce((a, x) => a + Number(x.total), 0));
      if (round2(used + built.total) > round2(Number(ref.total))) {
        throw fail(400, `Las notas de crédito no pueden superar el total del comprobante (S/ ${Number(ref.total).toFixed(2)}; ya acreditado S/ ${used.toFixed(2)}).`);
      }
    }

    if (!doc) {
      const serie = NOTE_SERIES[kind][ref.tipo_doc];
      const ins = await admin.rpc("create_einvoice_document", {
        p_company: companyId, p_serie: serie,
        p_fields: {
          sale_key: requestId, transaction_ids: [], tipo_doc: kind,
          status: "pending", environment: settings.environment, provider: "sunat", created_by: caller.id,
          ref_document_id: ref.id, ref_number: docNumber(ref.serie, ref.correlativo), reason_code: reasonCode, reason: reasonText,
        },
      });
      if (ins.error) {
        if (ins.error.code === "23505") throw fail(409, "Esta nota ya se está emitiendo.");
        throw ins.error;
      }
      doc = ins.data;
    }

    const payload = {
      ...built.payload, tipoDoc: kind, serie: doc.serie, correlativo: String(doc.correlativo),
      fechaEmision: limaIso(d.now()), client: ref.payload.client, company: ref.payload.company,
      ref: { tipoDoc: ref.tipo_doc, numDoc: doc.ref_number }, motivo: { code: reasonCode, desc: reasonText },
    };
    return dispatch(admin, companyId, doc, settings, { payload, total: built.total, igv: built.igv }, {
      client_tipo_doc: ref.client_tipo_doc, client_num_doc: ref.client_num_doc, client_name: ref.client_name,
    });
  }

  // ── comunicación de baja (RA, facturas) / resumen diario con anulación (RC, boletas) ──
  async function applyTicket(admin, doc, settings) {
    const r = await d.checkTicket({ settings, ticket: doc.ticket, fetchFn: d.fetchFn });
    if (r.outcome === "pending" || r.outcome === "error") {
      // sigue en proceso o fallo transitorio: el ticket se puede volver a consultar
      return { doc, outcome: r.outcome, message: r.message || null };
    }
    const patch = {
      status: r.outcome, sunat_code: r.code ?? null, sunat_message: r.message ?? null,
      error: r.outcome === "accepted" ? null : (r.message ?? null), updated_at: d.now().toISOString(),
    };
    if (r.cdrXml) patch.cdr_xml = r.cdrXml;
    const upd = await admin.from("electronic_documents").update(patch).eq("id", doc.id);
    if (upd.error) d.log.error("sunat: no se pudo guardar el ticket", doc.id, upd.error?.message);
    if (r.outcome === "accepted" && doc.ref_document_id) {
      const t = await admin.from("electronic_documents").update({ status: "voided", updated_at: d.now().toISOString() })
        .eq("id", doc.ref_document_id);
      if (t.error) d.log.error("sunat: no se pudo marcar el comprobante como dado de baja", doc.ref_document_id, t.error?.message);
    }
    return { doc: { ...doc, ...patch }, outcome: r.outcome, message: r.message || null };
  }

  async function pollTicket(admin, doc, settings, deadline = Infinity) {
    let last = { doc, outcome: "pending", message: null };
    for (let i = 0; i < POLL_TRIES; i++) {
      if (deadline - d.clock() < POLL_WAIT_MS + SOAP_TIMEOUT_MS) break;   // sin tiempo: se deja pendiente
      await d.sleep(POLL_WAIT_MS);
      last = await applyTicket(admin, last.doc, settings);
      if (last.outcome === "accepted" || last.outcome === "rejected") break;
    }
    return last;
  }

  function voidResult(r) {
    const out = summary(r.doc);
    if (r.outcome === "accepted") return { ok: true, document: out };
    if (r.outcome === "rejected") return { ok: false, retryable: false, error: r.message || "SUNAT rechazó la baja.", document: out };
    return { ok: true, pending: true, document: out, message: "SUNAT aún está procesando la baja. Consulta el resultado en unos minutos." };
  }

  async function voidDoc(admin, caller, companyId, b) {
    const deadline = d.clock() + FUNCTION_BUDGET_MS;
    const settings = await requireDirect(admin, companyId);
    const target = await loadDoc(admin, companyId, b.documentId);
    if (!["01", "03", "07", "08"].includes(target.tipo_doc) || target.status !== "accepted" || !target.payload) {
      throw fail(409, "Solo se puede dar de baja un comprobante aceptado por SUNAT.");
    }
    const reason = String(b.reason || "").trim().slice(0, 100);
    if (!reason) throw fail(400, "Indica el motivo de la baja.");

    const { data: open, error: oErr } = await admin.from("electronic_documents").select("id, status")
      .eq("company_id", companyId).eq("ref_document_id", target.id).in("tipo_doc", ["RA", "RC"]).in("status", ["pending", "accepted"]);
    if (oErr) throw oErr;
    if (open && open.length) throw fail(409, "Este comprobante ya tiene una baja en trámite.");

    const emissionDate = String(target.payload.fechaEmision || "").slice(0, 10);
    const today = limaIso(d.now()).slice(0, 10);
    const ageDays = Math.floor((Date.parse(today) - Date.parse(emissionDate)) / 86_400_000);
    if (!emissionDate || !Number.isFinite(ageDays)) throw fail(409, "No se pudo determinar la fecha de emisión.");
    if (ageDays > VOID_WINDOW_DAYS) {
      throw fail(409, `Pasaron más de ${VOID_WINDOW_DAYS} días desde la emisión: ya no se puede dar de baja. Emite una nota de crédito.`);
    }

    const isRc = target.serie.startsWith("B"); // boletas (y sus notas) se anulan por resumen diario
    const prefix = isRc ? "RC" : "RA";
    const serie = `${prefix}-${today.replace(/-/g, "")}`;
    const { data: n, error: nErr } = await admin.rpc("next_einvoice_number", { p_company: companyId, p_serie: serie });
    if (nErr) throw nErr;
    const id = summaryId(prefix, today, n);
    const company = target.payload.company;
    const line = isRc
      ? {
          tipoDoc: target.tipo_doc, serie: target.serie, correlativo: target.correlativo, client: target.payload.client,
          status: 3, total: Number(target.total), valorGravado: Number(target.payload.mtoOperGravadas), igv: Number(target.igv),
        }
      : { tipoDoc: target.tipo_doc, serie: target.serie, correlativo: target.correlativo, reason };
    const payload = { kind: prefix, id, referenceDate: emissionDate, issueDate: today, company, lines: [line] };

    const ins = await admin.from("electronic_documents").insert({
      company_id: companyId, sale_key: randomUUID(), transaction_ids: [], tipo_doc: prefix, serie, correlativo: n,
      status: "pending", environment: settings.environment, provider: "sunat", created_by: caller.id,
      ref_document_id: target.id, ref_number: docNumber(target.serie, target.correlativo), reason, payload,
      total: Number(target.total), igv: Number(target.igv),
    }).select("*").single();
    if (ins.error) {
      if (ins.error.code === "23505") throw fail(409, "Este comprobante ya tiene una baja en trámite.");
      throw ins.error;
    }
    let doc = ins.data;

    const r = await d.submitSummary({ settings, payload, fetchFn: d.fetchFn });
    const patch = { updated_at: d.now().toISOString() };
    if (r.xml) patch.xml_signed = r.xml;
    if (r.hash) patch.hash = r.hash;
    if (r.outcome === "pending") patch.ticket = r.ticket;
    else { patch.status = r.outcome; patch.sunat_code = r.code ?? null; patch.sunat_message = r.message ?? null; patch.error = r.message ?? null; }
    const upd = await admin.from("electronic_documents").update(patch).eq("id", doc.id);
    if (upd.error) d.log.error("sunat: no se pudo guardar la baja", doc.id, upd.error?.message);
    doc = { ...doc, ...patch };
    d.log.info("sunat: baja", { companyId, doc: docNumber(doc.serie, doc.correlativo), outcome: r.outcome });

    if (r.outcome !== "pending") {
      return { ok: false, retryable: r.outcome === "error", error: r.message || "No se pudo enviar la baja.", document: summary(doc) };
    }
    return voidResult(await pollTicket(admin, doc, settings, deadline));
  }

  async function checkStatus(admin, companyId, b) {
    const settings = await requireDirect(admin, companyId);
    const doc = await loadDoc(admin, companyId, b.documentId);
    if (!["RA", "RC"].includes(doc.tipo_doc) || !doc.ticket) throw fail(400, "Este documento no tiene un ticket que consultar.");
    if (doc.status !== "pending") return voidResult({ doc, outcome: doc.status, message: doc.sunat_message });
    return voidResult(await applyTicket(admin, doc, settings));
  }

  async function pdf(admin, companyId, b, res) {
    if (!UUID_RE.test(String(b.documentId || ""))) throw fail(400, "Documento no válido.");
    const { data: doc, error } = await admin.from("electronic_documents").select("*")
      .eq("company_id", companyId).eq("id", b.documentId).maybeSingle();
    if (error) throw error;
    if (!doc || !doc.payload) throw fail(404, "Comprobante no encontrado.");
    if (doc.tipo_doc === "RA" || doc.tipo_doc === "RC") throw fail(400, "Las bajas y resúmenes no tienen PDF.");
    let buf;
    if (doc.provider === "sunat") {
      buf = await d.pdfDirect({ payload: doc.payload, hash: doc.hash }).catch(() => null);
    } else {
      const settings = await loadSettings(admin, companyId);
      if (!settings?.api_token) throw fail(400, "Falta el token del proveedor.");
      buf = await d.pdf({ token: readSecret(settings.api_token, secretAad(companyId, "api_token")), payload: doc.payload, fetchFn: d.fetchFn });
    }
    if (!buf) throw fail(502, "No se pudo generar el PDF del comprobante.");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${docNumber(doc.serie, doc.correlativo)}.pdf"`);
    res.status(200).end(buf);
  }

  // Descarga el XML firmado (o el CDR de SUNAT con kind: "cdr") — solo emisor propio.
  async function xmlFile(admin, companyId, b, res) {
    if (!UUID_RE.test(String(b.documentId || ""))) throw fail(400, "Documento no válido.");
    const { data: doc, error } = await admin.from("electronic_documents").select("*")
      .eq("company_id", companyId).eq("id", b.documentId).maybeSingle();
    if (error) throw error;
    const content = b.kind === "cdr" ? doc?.cdr_xml : doc?.xml_signed;
    if (!doc || !content) throw fail(404, "Ese archivo no está disponible para este comprobante.");
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${b.kind === "cdr" ? "R-" : ""}${docNumber(doc.serie, doc.correlativo)}.xml"`);
    res.status(200).end(content);
  }

  return async function handler(req, res) {
    if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Método no permitido." });
    if (await d.limit(req, res, { maxHits: 60, windowMs: 60_000, keyPrefix: "sunat:ip", failOpen: false })) return;

    try {
      const caller = await d.verify(req);
      if (await d.limit(req, res, { maxHits: 30, windowMs: 60_000, keyPrefix: "sunat:user", identity: caller.id, failOpen: false })) return;

      const b = req.body || {};
      const { action, companyId } = b;
      if (!UUID_RE.test(String(companyId || ""))) return res.status(400).json({ ok: false, error: "Empresa no válida." });
      if (!["status", "settings_get", "settings_save", "settings_delete", "emit", "pdf", "xml", "note", "void", "check_status"].includes(action)) {
        return res.status(400).json({ ok: false, error: "Acción no válida." });
      }

      const admin = d.getAdmin();
      const { data: profile, error: pErr } = await admin.from("users")
        .select("id, company_id, role, active, permissions").eq("id", caller.id).maybeSingle();
      if (pErr) throw pErr;
      if (!profile || profile.company_id !== companyId || profile.active === false) {
        return res.status(403).json({ ok: false, error: "No autorizado." });
      }
      const isOwner = profile.role === "owner";
      const canSellStore = isOwner || profile.permissions?.registrar_ventas === true;
      const canSellSupplier = isOwner || profile.permissions?.gestionar_proveedores === true;
      const canSell = canSellStore || canSellSupplier; // status / pdf: cualquiera que pueda vender
      const forSupplier = b.source === "supplier_sale";
      if ((action === "settings_get" || action === "settings_save" || action === "settings_delete") && !isOwner) {
        return res.status(403).json({ ok: false, error: "Solo el Dueño puede configurar la facturación electrónica." });
      }
      if (action === "xml" && !isOwner) {
        return res.status(403).json({ ok: false, error: "Solo el Dueño puede descargar el XML y el CDR." });
      }
      if (["note", "void", "check_status"].includes(action) && !isOwner) {
        return res.status(403).json({ ok: false, error: "Solo el Dueño puede emitir notas o dar de baja comprobantes." });
      }
      if (action === "pdf" && !canSell) {
        return res.status(403).json({ ok: false, error: "No tienes permiso para emitir comprobantes." });
      }
      if (action === "emit" && !(forSupplier ? canSellSupplier : canSellStore)) {
        return res.status(403).json({ ok: false, error: "No tienes permiso para emitir comprobantes." });
      }
      if (action === "emit" || action === "note" || action === "void") {
        const { data: active, error: aErr } = await admin.rpc("is_subscription_active", { p_company: companyId });
        if (aErr) throw aErr;
        if (!active) return res.status(402).json({ ok: false, error: "La suscripción no está activa." });
      }

      if (action === "status") {
        // Para el cajero: ¿hay facturación electrónica activa? (sin exponer ninguna configuración)
        if (!canSell) return res.status(403).json({ ok: false, error: "No autorizado." });
        const s = await loadSettings(admin, companyId);
        return res.status(200).json({ ok: true, enabled: isReady(s), environment: s?.environment || "beta" });
      }
      if (action === "settings_get") return res.status(200).json({ ok: true, settings: publicSettings(await loadSettings(admin, companyId)) });
      if (action === "settings_delete") {
        // Borra RUC, usuario/clave SOL, certificado y token. NO toca los comprobantes ya emitidos
        // (libro electronic_documents) ni los correlativos: la numeración continúa si se vuelve a configurar.
        const del = await admin.from("einvoice_settings").delete().eq("company_id", companyId);
        if (del.error) throw del.error;
        d.log.info("sunat: configuración borrada", { companyId });
        return res.status(200).json({ ok: true, settings: publicSettings(null) });
      }
      if (action === "settings_save") return res.status(200).json({ ok: true, settings: await saveSettings(admin, companyId, b) });
      if (action === "pdf") return await pdf(admin, companyId, b, res);
      if (action === "xml") return await xmlFile(admin, companyId, b, res);
      if (action === "note") return res.status(200).json(await note(admin, caller, companyId, b));
      if (action === "void") return res.status(200).json(await voidDoc(admin, caller, companyId, b));
      if (action === "check_status") return res.status(200).json(await checkStatus(admin, companyId, b));
      const out = await emit(admin, caller, companyId, b);
      return res.status(200).json(out);
    } catch (err) {
      if (err?.expose) return res.status(err.status).json({ ok: false, error: err.message });
      if (err?.status === 401) return res.status(401).json({ ok: false, error: err.message });
      d.log.error("sunat: error", err?.message || err);
      return res.status(500).json({ ok: false, error: "Error interno. Intenta de nuevo." });
    }
  };
}

export default createHandler();
