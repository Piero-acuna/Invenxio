// ─────────────────────────────────────────────────────────────────────────────
// api/cron-inactive-accounts.js — orquestador diario de la limpieza por inactividad
// (migración 0035). Lo invoca Vercel Cron (vercel.json) con
// "Authorization: Bearer <CRON_SECRET>".
//
//   Día 15 → aviso 1 · Día 23 → aviso 2 (último) · Día 25 (y ≥ 24 h después del
//   aviso 2) → borra usuarios + empresa. El borrado es IRREVERSIBLE; por eso:
//
//   • SIMULACRO por defecto: no envía, no marca y no borra mientras
//     INACTIVITY_DRY_RUN no sea exactamente "false".
//   • Se revalida con company_still_deletable() justo antes de borrar.
//   • El dueño va siempre al final de la lista de miembros; si la lista es
//     sospechosa no se borra nada de esa empresa.
//   • Interruptor de emergencia: más de INACTIVITY_MAX_DELETES (10) borrados en
//     una ejecución → no se borra a nadie y se alerta.
//   • INACTIVITY_PROTECT_PAID=false permite borrar también empresas con plan vigente
//     (por defecto se protegen).
//
// Variables: CRON_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY,
//            RESEND_FROM, APP_URL, ALERT_WEBHOOK_URL (opcional).
// ─────────────────────────────────────────────────────────────────────────────
import { timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "./_supabaseAdmin.js";
import { log, notifyCritical } from "./_log.js";
import { buildInactivityNotice } from "./_inactivityEmail.js";

export const DAYS = { notice1: 15, notice2: 23, delete: 25 };
const MIN_NOTICE_MS = 24 * 3_600_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Decide qué toca hacer con una empresa candidata: "notice15" | "notice23" | "delete" | null. */
export function decideAction(row, nowMs = Date.now()) {
  const d = Number(row.days_inactive);
  if (!(d >= DAYS.notice1)) return null;
  if (d >= DAYS.delete) {
    if (!row.notice_23_at) return "notice23";           // nunca se borra sin el último aviso
    return nowMs - Date.parse(row.notice_23_at) >= MIN_NOTICE_MS ? "delete" : null;
  }
  if (d >= DAYS.notice2) return row.notice_23_at ? null : "notice23";
  return row.notice_15_at ? null : "notice15";
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

async function sendEmailResend({ to, subject, html }, env = process.env) {
  const key = env.RESEND_API_KEY, from = env.RESEND_FROM;
  if (!key || !from) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, html }),
      signal: ctrl.signal,
    });
    return res.ok;
  } catch { return false; } finally { clearTimeout(timer); }
}

export function createHandler(overrides = {}) {
  const d = {
    getAdmin: supabaseAdmin,
    env: process.env,
    emailReady: () => Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM),
    sendEmail: (m) => sendEmailResend(m),
    alert: (e, f) => notifyCritical(e, f),
    log,
    now: () => Date.now(),
    ...overrides,
  };

  return async function handler(req, res) {
    if (req.method !== "GET" && req.method !== "POST") {
      res.setHeader?.("Allow", "GET, POST");
      return res.status(405).json({ ok: false, error: "Método no permitido." });
    }
    const secret = d.env.CRON_SECRET;
    if (!secret) return res.status(500).json({ ok: false, error: "CRON_SECRET no configurado." });
    const header = String(req.headers?.authorization || "");
    if (!safeEqual(header, `Bearer ${secret}`)) return res.status(401).json({ ok: false, error: "No autorizado." });

    const dryRun = d.env.INACTIVITY_DRY_RUN !== "false";
    const protectPaid = d.env.INACTIVITY_PROTECT_PAID !== "false";
    const maxDeletes = (() => { const n = parseInt(d.env.INACTIVITY_MAX_DELETES, 10); return Number.isInteger(n) && n > 0 ? n : 10; })();
    const out = { ok: true, dryRun, noticed15: 0, noticed23: 0, deleted: 0, failed: 0, blocked: 0, skipped: 0 };

    try {
      const admin = d.getAdmin();
      const { data: rows, error } = await admin.rpc("inactive_company_candidates", { p_min_days: DAYS.notice1, p_protect_paid: protectPaid });
      if (error) throw new Error(`candidatas: ${error.message}`);

      const plan = (rows || []).map((row) => ({ row, action: decideAction(row, d.now()) })).filter((x) => x.action);

      if (!dryRun && !d.emailReady()) {
        await d.alert("inactivity.email_not_configured", { pending: plan.length });
        return res.status(503).json({ ...out, ok: false, error: "Correo no configurado: no se avisa ni se borra." });
      }

      const toDelete = plan.filter((x) => x.action === "delete");
      const deleteBlocked = toDelete.length > maxDeletes;
      if (deleteBlocked) {
        out.blocked = toDelete.length;
        await d.alert("inactivity.delete_limit_exceeded", { candidates: toDelete.length, max: maxDeletes });
      }

      for (const { row, action } of plan) {
        if (!UUID_RE.test(String(row.company_id)) || !UUID_RE.test(String(row.owner_id))) { out.skipped++; continue; }
        if (dryRun) continue;

        if (action === "notice15" || action === "notice23") {
          const kind = action === "notice15" ? 15 : 23;
          const daysLeft = Math.max(DAYS.delete - Number(row.days_inactive), 1);
          const { subject, html } = buildInactivityNotice({
            kind, companyName: row.company_name, daysLeft, deleteAfterDays: DAYS.delete, appUrl: d.env.APP_URL,
          });
          const sent = await d.sendEmail({ to: row.owner_email, subject, html });
          if (!sent) { out.failed++; d.log.warn("inactividad: no salió el aviso", { company: row.company_id, kind }); continue; }
          await admin.rpc("mark_inactivity_notice", { p_company: row.company_id, p_kind: kind });
          out[kind === 15 ? "noticed15" : "noticed23"]++;
          continue;
        }

        // action === "delete"
        if (deleteBlocked) continue;
        try {
          const { data: ok, error: e1 } = await admin.rpc("company_still_deletable", {
            p_company: row.company_id, p_delete_days: DAYS.delete, p_protect_paid: protectPaid, p_min_notice_hours: 24,
          });
          if (e1) throw new Error(`revalidación: ${e1.message}`);
          if (!ok) continue;

          const { data: members, error: e2 } = await admin.rpc("company_deletion_members", { p_company: row.company_id });
          if (e2) throw new Error(`miembros: ${e2.message}`);
          const ids = (members || []).map((m) => m.user_id);
          if (!ids.length || !ids.every((id) => UUID_RE.test(String(id))) || ids[ids.length - 1] !== row.owner_id) {
            throw new Error("lista de miembros sospechosa; no se borra nada");
          }

          for (const id of ids) {
            const { error: e3 } = await admin.auth.admin.deleteUser(id);
            if (e3) throw new Error(`borrar usuario: ${e3.message}`);
          }
          const { error: e4 } = await admin.from("companies").delete().eq("id", row.company_id);
          if (e4) d.log.warn("inactividad: la empresa ya no estaba o no se pudo borrar la fila", { company: row.company_id });
          await admin.from("account_deletion_log").insert({
            company_id: row.company_id, company_name: row.company_name, days_inactive: row.days_inactive, users_deleted: ids.length,
          });
          out.deleted++;
        } catch (err) {
          out.failed++;
          d.log.error("inactividad: falló el borrado", { company: row.company_id, err: err.message });
          await d.alert("inactivity.delete_failed", { company: row.company_id, err: err.message });
        }
      }
      return res.status(200).json(out);
    } catch (err) {
      d.log.error("inactividad: error general", { err: err.message });
      await d.alert("inactivity.cron_failed", { err: err.message });
      return res.status(500).json({ ...out, ok: false, error: "Error interno." });
    }
  };
}

export default createHandler();
