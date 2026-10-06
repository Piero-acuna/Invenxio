// ─────────────────────────────────────────────────────────────────────────────
// api/grant-access.js        →  POST /api/grant-access
// Concede días de cortesía a una empresa. Solo para el equipo de plataforma.
//
// CAMBIOS (auditoría #7):
//   • Ya NO hay un secreto estático compartido (ADMIN_SECRET). Quien llama
//     debe iniciar sesión con SU cuenta de Supabase y estar en la tabla
//     public.platform_admins. Cada concesión queda atribuida a una persona,
//     el acceso se revoca borrando una fila y el token caduca solo.
//   • Los días se SUMAN a lo que reste (nunca acortan un plan pagado) y un
//     cliente que paga conserva su plan — lógica en la función SQL
//     grant_subscription_days() (migración 0030), atómica y con lock.
//   • Exige motivo y deja una fila inmutable en subscription_audit con actor,
//     motivo y el estado antes/después.
//   • Límite de 365 días por concesión; errores internos sin filtrar detalles.
//
// Uso cómodo: scripts/grant-access.mjs (inicia sesión y llama a este endpoint).
//
// BODY: { companyId: uuid, dias: 1..365, motivo: string (3..200) }
// ─────────────────────────────────────────────────────────────────────────────
import { supabaseAdmin, verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_DAYS = 365;

export function createHandler(overrides = {}) {
  const d = {
    getAdmin: supabaseAdmin,
    verify: verifyBearerToken,
    limit: rateLimited,
    log: console,
    ...overrides,
  };

  return async function handler(req, res) {
    if (req.method !== "POST") {
      return res.status(405).json({ ok: false, error: "Método no permitido." });
    }
    if (await d.limit(req, res, { maxHits: 20, windowMs: 60_000, keyPrefix: "grant-access:ip", failOpen: false })) return;

    // 1. Identidad: sesión válida de Supabase ---------------------------------
    let caller;
    let admin;
    try {
      caller = await d.verify(req);
      admin = d.getAdmin();
    } catch (err) {
      return res.status(err?.status === 401 ? 401 : 500).json({ ok: false, error: "No autorizado." });
    }

    if (await d.limit(req, res, { maxHits: 10, windowMs: 60_000, keyPrefix: "grant-access:user", identity: caller.id, failOpen: false })) return;

    // 2. Autorización: debe ser administrador de plataforma --------------------
    try {
      const { data: row, error } = await admin
        .from("platform_admins")
        .select("user_id")
        .eq("user_id", caller.id)
        .maybeSingle();
      if (error) throw error;
      if (!row) {
        d.log.warn?.("grant-access: usuario sin permiso de administrador", caller.id);
        return res.status(403).json({ ok: false, error: "No autorizado." });
      }
    } catch (err) {
      d.log.error("grant-access: no se pudo verificar al administrador", err?.message || err);
      return res.status(500).json({ ok: false, error: "Error interno al otorgar el acceso." });
    }

    // 3. Validar body (recién ahora: no se revela nada a quien no está autorizado)
    let body = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        return res.status(400).json({ ok: false, error: "El cuerpo enviado no contiene un JSON válido." });
      }
    }
    const companyId = typeof body?.companyId === "string" ? body.companyId.trim() : "";
    const dias = Number(body?.dias);
    const motivo = typeof body?.motivo === "string" ? body.motivo.trim() : "";

    if (!UUID_RE.test(companyId)) {
      return res.status(400).json({ ok: false, error: "companyId debe ser un UUID válido." });
    }
    if (!Number.isInteger(dias) || dias < 1 || dias > MAX_DAYS) {
      return res.status(400).json({ ok: false, error: `dias debe ser un entero entre 1 y ${MAX_DAYS}.` });
    }
    if (motivo.length < 3 || motivo.length > 200) {
      return res.status(400).json({ ok: false, error: "motivo es obligatorio (entre 3 y 200 caracteres)." });
    }

    // 4. Conceder (suma, conserva plan, audita — todo en una transacción SQL) ------
    try {
      const { data, error } = await admin.rpc("grant_subscription_days", {
        p_company: companyId,
        p_days: dias,
        p_actor: caller.id,
        p_reason: motivo,
      });
      if (error) {
        if (error.code === "P0002") {
          return res.status(404).json({ ok: false, error: `No existe una suscripción para la empresa ${companyId}.` });
        }
        if (error.code === "22023") {
          return res.status(400).json({ ok: false, error: error.message });
        }
        throw error;
      }
      return res.status(200).json({
        ok: true,
        companyId,
        dias,
        plan: data?.plan,
        paidUntil: data?.paid_until,
        grantedBy: caller.id,
      });
    } catch (err) {
      d.log.error("grant-access error:", err?.message || err);
      return res.status(500).json({ ok: false, error: "Error interno al otorgar el acceso." });
    }
  };
}

export default createHandler();
