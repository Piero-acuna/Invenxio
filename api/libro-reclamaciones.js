// ─────────────────────────────────────────────────────────────────────────────
// api/libro-reclamaciones.js        →  POST /api/libro-reclamaciones
//
// Libro de Reclamaciones virtual (INDECOPI). Recibe la hoja que llena el
// consumidor en /libro-de-reclamaciones, la valida, la guarda en
// public.complaints (migración 0033) con número correlativo y fecha máxima de
// respuesta, y envía la copia por correo al consumidor.
//
// ES UN ENDPOINT PÚBLICO (el consumidor no tiene cuenta), por eso:
//   • límite por IP (5 hojas/hora) y tope global (200/día);
//   • validación estricta de tipos y largos (la base vuelve a validar con CHECK);
//   • campo trampa "website" (honeypot): si viene lleno se responde OK sin guardar;
//   • la IP se guarda solo como hash.
//
// CORREO (opcional pero RECOMENDADO — la norma pide entregar copia al consumidor):
//   RESEND_API_KEY   → clave de https://resend.com
//   RESEND_FROM      → remitente verificado, p. ej. "Invenxio <reclamos@tudominio.com>"
// Sin ellas la hoja igual se registra y se muestra/imprime en pantalla, pero NO se
// envía correo (la respuesta lo indica con emailed:false).
// Si defines ALERT_WEBHOOK_URL (ver api/_log.js) además se avisa de cada reclamo nuevo.
// ─────────────────────────────────────────────────────────────────────────────
import { createHash } from "node:crypto";
import { supabaseAdmin } from "./_supabaseAdmin.js";
import { rateLimited, clientIp } from "./_rateLimit.js";
import { log as structuredLog, notifyCritical } from "./_log.js";
import { LEGAL } from "../src/config/legal.js";

const KINDS = ["reclamo", "queja"];
const DOC_TYPES = ["DNI", "CE", "PASAPORTE", "RUC"];
const ITEM_TYPES = ["producto", "servicio"];
const CURRENCIES = ["PEN", "USD"];
const CHANNELS = ["email", "domicilio"];
const GLOBAL_PER_DAY = 200;
const EMAIL_COPIES_PER_DAY = 3;   // copias por DESTINATARIO: evita usar el formulario para llenar de correo a un tercero
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const clean = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const cleanMultiline = (v, max) => (typeof v === "string" ? v.replace(/\r/g, "").trim().slice(0, max) : "");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Valida y normaliza el cuerpo. Devuelve { value } o { error }. */
export function validateComplaint(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Solicitud inválida." };

  const v = {
    kind: clean(body.kind, 10),
    name: clean(body.name, 150),
    doc_type: clean(body.docType, 12).toUpperCase(),
    doc_number: clean(body.docNumber, 20),
    address: clean(body.address, 250),
    phone: clean(body.phone, 25),
    email: clean(body.email, 150).toLowerCase(),
    is_minor: body.isMinor === true,
    guardian_name: clean(body.guardianName, 150),
    guardian_doc: clean(body.guardianDoc, 30),
    item_type: clean(body.itemType, 12),
    item_description: clean(body.itemDescription, 250),
    claimed_amount: "",
    claimed_currency: clean(body.claimedCurrency, 3).toUpperCase() || "PEN",
    detail: cleanMultiline(body.detail, 3000),
    request: cleanMultiline(body.request, 2000),
    response_channel: clean(body.responseChannel, 10) || "email",
  };

  if (!KINDS.includes(v.kind)) return { error: "Elige si es un reclamo o una queja." };
  if (v.name.length < 3) return { error: "Escribe tus nombres y apellidos." };
  if (!DOC_TYPES.includes(v.doc_type)) return { error: "Elige el tipo de documento." };
  if (!/^[A-Za-z0-9-]{5,20}$/.test(v.doc_number)) return { error: "El número de documento no es válido." };
  if (v.doc_type === "DNI" && !/^\d{8}$/.test(v.doc_number)) return { error: "El DNI debe tener 8 dígitos." };
  if (v.address.length < 5) return { error: "Escribe tu domicilio." };
  if (!/^[0-9+()\s-]{6,25}$/.test(v.phone)) return { error: "El teléfono no es válido." };
  if (!EMAIL_RE.test(v.email)) return { error: "El correo no es válido." };
  if (v.is_minor && (v.guardian_name.length < 3 || v.guardian_doc.length < 5)) {
    return { error: "Para menores de edad indica nombre y documento del padre, madre o apoderado." };
  }
  if (!v.is_minor) { v.guardian_name = ""; v.guardian_doc = ""; }
  if (!ITEM_TYPES.includes(v.item_type)) return { error: "Indica si se trata de un producto o un servicio." };
  if (v.item_description.length < 3) return { error: "Describe el producto o servicio." };
  if (!CURRENCIES.includes(v.claimed_currency)) return { error: "Moneda no válida." };
  if (body.claimedAmount !== undefined && body.claimedAmount !== null && String(body.claimedAmount).trim() !== "") {
    const n = Number(String(body.claimedAmount).replace(",", "."));
    if (!Number.isFinite(n) || n < 0 || n > 9_999_999) return { error: "El monto reclamado no es válido." };
    v.claimed_amount = n.toFixed(2);
  }
  if (v.detail.length < 20) return { error: "Describe el detalle con al menos 20 caracteres." };
  if (v.request.length < 10) return { error: "Indica qué solicitas (al menos 10 caracteres)." };
  if (!CHANNELS.includes(v.response_channel)) return { error: "Medio de respuesta no válido." };
  if (body.acceptsTerms !== true) return { error: "Debes confirmar que la información es veraz." };

  return { value: v };
}

const KIND_LABEL = { reclamo: "Reclamo", queja: "Queja" };
const fmtDate = (d) => new Intl.DateTimeFormat("es-PE", { dateStyle: "long", timeStyle: "short", timeZone: "America/Lima" }).format(new Date(d));
const fmtDay = (d) => new Intl.DateTimeFormat("es-PE", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${String(d).slice(0, 10)}T00:00:00Z`));

/** Copia de la hoja de reclamación (HTML simple, apto para correo). */
export function buildCopyHtml(c, v) {
  const row = (k, val) => `<tr><td style="padding:4px 12px 4px 0;color:#555;vertical-align:top">${esc(k)}</td><td style="padding:4px 0">${esc(val)}</td></tr>`;
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;max-width:640px">
<h2 style="margin:0 0 4px">Hoja de Reclamación N.° ${esc(c.number)}</h2>
<p style="margin:0 0 12px;color:#555">Libro de Reclamaciones — ${esc(LEGAL.brand)}</p>
<p>Hemos registrado tu ${esc(KIND_LABEL[v.kind].toLowerCase())}. Esta es tu copia.</p>
<table style="border-collapse:collapse">
${row("Fecha y hora", fmtDate(c.created_at))}
${row("Fecha máxima de respuesta", fmtDay(c.due_at) + " (15 días hábiles)")}
${row("Tipo", KIND_LABEL[v.kind])}
${row("Consumidor", v.name)}
${row("Documento", `${v.doc_type} ${v.doc_number}`)}
${row("Domicilio", v.address)}
${row("Teléfono", v.phone)}
${row("Correo", v.email)}
${v.is_minor ? row("Padre/madre/apoderado", `${v.guardian_name} (${v.guardian_doc})`) : ""}
${row(v.item_type === "servicio" ? "Servicio" : "Producto", v.item_description)}
${v.claimed_amount ? row("Monto reclamado", `${v.claimed_currency === "USD" ? "US$" : "S/"} ${v.claimed_amount}`) : ""}
${row("Detalle", v.detail)}
${row("Pedido del consumidor", v.request)}
</table>
<h3 style="margin:16px 0 4px">Proveedor</h3>
<p style="margin:0">${esc(LEGAL.razonSocial)} · RUC ${esc(LEGAL.ruc)}<br>${esc(LEGAL.domicilio)}</p>
<p style="color:#555;font-size:12px;margin-top:16px">La formulación del reclamo no impide acudir a otras vías de solución de controversias ni es requisito previo para interponer una denuncia ante el INDECOPI. El proveedor debe dar respuesta al reclamo en un plazo no mayor a quince (15) días hábiles, prorrogable por otro tanto en los supuestos que la norma permite.</p>
</div>`;
}

async function sendEmail({ to, subject, html }, fetchFn = fetch) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM;
  if (!key || !from) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, html }),
      signal: ctrl.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function createHandler(overrides = {}) {
  const d = {
    getAdmin: supabaseAdmin,
    limit: rateLimited,
    log: structuredLog,
    alert: notifyCritical,
    sendEmail,
    ...overrides,
  };

  return async function handler(req, res) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({ ok: false, error: "Método no permitido." });
    }
    if (await d.limit(req, res, { maxHits: 5, windowMs: 3_600_000, keyPrefix: "complaints:ip", failOpen: false })) return;

    let body = req.body;
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch { return res.status(400).json({ ok: false, error: "Solicitud inválida." }); }
    }
    if (JSON.stringify(body ?? {}).length > 16_000) return res.status(413).json({ ok: false, error: "El texto es demasiado largo." });

    // Honeypot: un humano nunca ve este campo. Fingimos éxito para no darle pistas al bot.
    if (body && typeof body.website === "string" && body.website.trim() !== "") {
      return res.status(200).json({ ok: true, number: "000000-0000", emailed: false, dueAt: null, createdAt: new Date().toISOString() });
    }

    const { value: v, error } = validateComplaint(body);
    if (error) return res.status(400).json({ ok: false, error });

    try {
      const admin = d.getAdmin();

      const { data: g, error: gErr } = await admin.rpc("rate_limit_hit", { p_key: "complaints:global", p_max: GLOBAL_PER_DAY, p_window_seconds: 86_400 });
      if (!gErr && g?.limited) {
        return res.status(429).json({ ok: false, error: "Recibimos muchas solicitudes. Inténtalo más tarde o escríbenos a " + LEGAL.email + "." });
      }

      const ipHash = createHash("sha256").update(`complaints|${clientIp(req)}`).digest("hex").slice(0, 32);
      const { data, error: rpcErr } = await admin.rpc("register_complaint", { p: { ...v, ip_hash: ipHash } });
      if (rpcErr) throw rpcErr;
      const c = Array.isArray(data) ? data[0] : data;
      if (!c?.number) throw new Error("register_complaint no devolvió número");

      // Copia al consumidor (+ aviso al proveedor). Un fallo de correo NO invalida el reclamo ya registrado.
      const html = buildCopyHtml(c, v);
      // El reclamo SIEMPRE se registra; lo que se limita es el correo saliente a una misma dirección.
      const mailKey = "complaints:mail:" + createHash("sha256").update(v.email).digest("hex").slice(0, 32);
      const { data: m, error: mErr } = await admin.rpc("rate_limit_hit", { p_key: mailKey, p_max: EMAIL_COPIES_PER_DAY, p_window_seconds: 86_400 });
      const mailBlocked = !mErr && m?.limited === true;
      if (mailBlocked) d.log.warn("libro-reclamaciones: tope de copias por destinatario", { number: c.number });
      const emailed = mailBlocked ? false : await d.sendEmail({ to: v.email, subject: `Hoja de Reclamación N.° ${c.number} — ${LEGAL.brand}`, html });
      if (emailed) {
        await admin.from("complaints").update({ copy_emailed_at: new Date().toISOString() }).eq("id", c.id);
      } else {
        d.log.warn("libro-reclamaciones: copia por correo NO enviada", { number: c.number });
      }
      if (/@/.test(LEGAL.email)) {
        await d.sendEmail({ to: LEGAL.email, subject: `Nuevo ${v.kind} N.° ${c.number} (vence ${String(c.due_at).slice(0, 10)})`, html });
      }
      try {
        await d.alert("complaint.new", { number: c.number, kind: v.kind, dueAt: String(c.due_at).slice(0, 10), emailed });
      } catch { /* una alerta caída jamás rompe la respuesta */ }

      return res.status(200).json({ ok: true, number: c.number, createdAt: c.created_at, dueAt: String(c.due_at).slice(0, 10), emailed });
    } catch (err) {
      d.log.error("libro-reclamaciones: no se pudo registrar", { err: err?.message || err });
      return res.status(500).json({ ok: false, error: "No pudimos registrar tu hoja. Inténtalo de nuevo o escríbenos a " + LEGAL.email + "." });
    }
  };
}

export default createHandler();
