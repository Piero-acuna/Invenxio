// ─────────────────────────────────────────────────────────────────────────────
// api/create-employee.js  —  NUEVO endpoint, no existía en la versión Firebase
// POST /api/create-employee
//
// Reemplaza al truco de "app secundaria de Firebase" que registerEmployee()
// usaba en AuthContext.jsx. Supabase Auth no permite crear la cuenta de OTRO
// usuario desde el navegador — solo con la service_role key, que por
// definición solo puede vivir en el servidor. Este endpoint:
//
//   1. Verifica el JWT del que llama (debe ser el Dueño de una empresa).
//   2. Crea la cuenta de Auth del empleado (Admin API, con confirmación de
//      email automática — igual de conveniente que createUserWithEmailAndPassword
//      de Firebase, que tampoco pedía confirmar correo).
//   3. Inserta su perfil en public.users con permisos por defecto (mismo
//      candado que la regla de Firestore original: el alta SIEMPRE crea con
//      defaultPermissions(), nunca con los permisos elegidos directamente).
//   4. Aplica los permisos REALES elegidos en el formulario, con el
//      service_role (bypasea RLS igual que antes lo hacía el Dueño
//      autenticado con updateUserPermissions).
//
// Si el paso 3 o 4 falla después de creada la cuenta de Auth, se hace
// rollback borrando esa cuenta — para no dejar "usuarios fantasma" sin
// perfil, el mismo tipo de estado inconsistente que el comentario original
// de firestore.rules ya advertía que podía pasar por condiciones de carrera.
// ─────────────────────────────────────────────────────────────────────────────
import { supabaseAdmin, verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { log } from "./_log.js";
import { validatePassword, PASSWORD_HINT } from "../src/utils/passwordPolicy.js";
import { planFor } from "../src/config/plans.js";

const DEFAULT_PERMISSIONS = {
  ver_inventario: true, crear_productos: false, editar_productos: false,
  registrar_ventas: true, registrar_compras: false,
  ver_almacen: false, gestionar_almacen: false,
  ver_proveedores: false, gestionar_proveedores: false,
  ver_metricas_financieras: false, eliminar_registros: false,
};

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Método no permitido." });
  }

  if (await rateLimited(req, res, { maxHits: 20, windowMs: 60_000, keyPrefix: "create-employee:ip", failOpen: false })) return;

  try {
    const caller = await verifyBearerToken(req);
    const admin = supabaseAdmin();
    // Por usuario: crear cuentas es una operación costosa y abusable; no se evade rotando de IP.
    if (await rateLimited(req, res, { maxHits: 10, windowMs: 60_000, keyPrefix: "create-employee:user", identity: caller.id, failOpen: false })) return;

    const { email: rawEmail, password, name, permissions: rawPermissions, companyId } = req.body || {};
    const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : rawEmail;
    if (!email || !password || !name || !companyId) {
      return res.status(400).json({ ok: false, error: "Faltan datos (email, password, name, companyId)." });
    }
    // SEC-04: Validar longitudes y formato para evitar inyección de datos
    // masivos o malformados. bcrypt trunca a 72 bytes, así que contraseñas
    // más largas dan falsa sensación de seguridad.
    if (typeof name !== "string" || name.length > 100) {
      return res.status(400).json({ ok: false, error: "El nombre no puede superar los 100 caracteres." });
    }
    if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ ok: false, error: "El correo electrónico no es válido." });
    }
    // Política única (src/utils/passwordPolicy.js): longitud mínima, no comunes, no derivadas del
    // correo/nombre, máx. 72 bytes. Esta es la validación OBLIGATORIA: la del navegador es solo UX.
    const pwCheck = typeof password === "string" ? validatePassword(password, { email, name }) : { ok: false, message: "La contraseña no es válida." };
    if (!pwCheck.ok) {
      return res.status(400).json({ ok: false, error: pwCheck.message });
    }
    // Permisos: solo claves conocidas y valores booleanos (nada de claves arbitrarias en la fila).
    const PERM_KEYS = ["ver_inventario","crear_productos","editar_productos","registrar_ventas","registrar_compras","ver_almacen","gestionar_almacen","ver_proveedores","gestionar_proveedores","ver_metricas_financieras","eliminar_registros"];
    let permissions = null;
    if (rawPermissions != null) {
      if (typeof rawPermissions !== "object" || Array.isArray(rawPermissions)) {
        return res.status(400).json({ ok: false, error: "Los permisos no son válidos." });
      }
      permissions = {};
      for (const k of PERM_KEYS) if (typeof rawPermissions[k] === "boolean") permissions[k] = rawPermissions[k];
    }
    if (typeof companyId !== "string" || companyId.length > 100) {
      return res.status(400).json({ ok: false, error: "El companyId no es válido." });
    }

    // El que llama debe ser el Dueño ACTIVO de esa misma empresa.
    const { data: callerProfile, error: profileErr } = await admin
      .from("users")
      .select("role, company_id, active")
      .eq("id", caller.id)
      .maybeSingle();
    if (profileErr) throw profileErr;
    if (!callerProfile || !callerProfile.active || callerProfile.role !== "owner" || callerProfile.company_id !== companyId) {
      return res.status(403).json({ ok: false, error: "Solo el Dueño de la empresa puede registrar empleados." });
    }

    // ── Bloqueo estricto de capa 2 (servidor) ──────────────────────────────
    // Este endpoint corre con la service_role key, que bypasea RLS por
    // completo — ninguna policy de 0002_rls.sql se evalúa acá. Por eso el
    // estado de la suscripción se valida A MANO, igual que el rol del que
    // llama, ANTES de crear cualquier cuenta de Auth o fila en public.users.
    // No importa si quien llama es el Dueño: si la empresa no tiene una
    // suscripción activa (ni trial vigente ni plan pagado vigente), se
    // rechaza con 403 sin excepciones — el frontend puede fallar o mostrar
    // un botón que no debería existir, pero el servidor es la autoridad
    // final de este control.
    const { data: subscription, error: subErr } = await admin
      .from("subscriptions")
      .select("status, trial_ends_at, paid_until, tier")
      .eq("company_id", companyId)
      .maybeSingle();
    if (subErr) throw subErr;

    const now = Date.now();
    const trialActive = subscription?.status === "trial" && subscription.trial_ends_at && new Date(subscription.trial_ends_at).getTime() > now;
    const planActive = subscription?.status === "active" && subscription.paid_until && new Date(subscription.paid_until).getTime() > now;
    if (!trialActive && !planActive) {
      return res.status(403).json({ ok: false, error: "No puedes registrar empleados hasta renovar tu suscripción." });
    }

    // Empleados ACTIVOS permitidos por el plan (src/config/plans.js): Básico 1 (Dueño + 1 empleado), Completo 4.
    // El respaldo duro está en la base (0058/0062, enforce_max_employees): este chequeo da el mensaje claro antes de crear nada.
    const plan = planFor(subscription?.tier);
    const maxEmployees = plan.maxEmployees;
    if (maxEmployees === 0) {
      return res.status(403).json({ ok: false, error: `Tu plan ${plan.name} es solo para la cuenta del Dueño. Cambia al plan Completo para registrar empleados.` });
    }
    const { count: activeEmployees, error: countErr } = await admin
      .from("users").select("id", { count: "exact", head: true })
      .eq("company_id", companyId).eq("role", "empleado").eq("active", true);
    if (countErr) throw countErr;
    if ((activeEmployees ?? 0) >= maxEmployees) {
      return res.status(409).json({ ok: false, error: `Tu plan ${plan.name} permite hasta ${maxEmployees} ${maxEmployees === 1 ? "empleado activo" : "empleados activos"} (${maxEmployees + 1} usuarios contando al Dueño). Desactiva ${maxEmployees === 1 ? "al actual" : "a alguno"} para registrar otro${plan.id === "basico" ? ", o pasa al plan Completo (hasta 4 empleados)" : ""}.` });
    }

    // 1. Cuenta de Auth del empleado.
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // no exigimos verificación de correo, como en Firebase
      // La marca "debe cambiar la contraseña" YA NO va en user_metadata (el usuario puede editarlo, L-01):
      // se enciende en public.users con require_password_change() más abajo.
      user_metadata: { name },
    });
    if (createErr) {
      // Mensajes controlados: no se devuelve el texto interno del proveedor de Auth.
      const code = createErr.code || "";
      log.error("create-employee: createUser falló", { code, err: createErr.message });
      if (code === "email_exists" || code === "user_already_exists" || /already (been )?registered/i.test(createErr.message || "")) {
        return res.status(409).json({ ok: false, error: "Ese correo ya está registrado." });
      }
      if (code === "weak_password") {
        return res.status(400).json({ ok: false, error: `La contraseña es demasiado débil. ${PASSWORD_HINT}` });
      }
      return res.status(400).json({ ok: false, error: "No se pudo crear la cuenta." });
    }
    const uid = created.user.id;

    try {
      // 2. Perfil con permisos por defecto.
      const { error: insertErr } = await admin.from("users").insert({
        id: uid,
        company_id: companyId,
        name,
        email,
        role: "empleado",
        active: true,
        permissions: DEFAULT_PERMISSIONS,
      });
      if (insertErr) throw insertErr;

      // L-01: el Dueño eligió/generó esta contraseña, así que el empleado debe cambiarla en su primer inicio de
      // sesión. La marca vive en public.users (el usuario no puede escribirla) y mientras esté encendida el
      // empleado no tiene permisos en la base (has_perm), aunque modifique el cliente.
      const { error: flagErr } = await admin.rpc("require_password_change", { p_uid: uid });
      if (flagErr) throw flagErr;

      // 3. Permisos reales elegidos en el formulario.
      if (permissions && Object.keys(permissions).length) {
        const merged = { ...DEFAULT_PERMISSIONS, ...permissions };
        const { error: updateErr } = await admin.from("users").update({ permissions: merged }).eq("id", uid);
        if (updateErr) throw updateErr;
      }
    } catch (innerErr) {
      // Rollback: no dejar una cuenta de Auth sin perfil.
      await admin.auth.admin.deleteUser(uid).catch(() => {});
      throw innerErr;
    }

    return res.status(200).json({ ok: true, uid });
  } catch (err) {
    const status = err.status || 500;
    log.error("create-employee error", { err });
    // Solo se expone el mensaje cuando es un error de autenticación controlado (401/403); el resto es genérico.
    const safe = status === 401 || status === 403 ? err.message : "Error interno al registrar al empleado.";
    return res.status(status).json({ ok: false, error: safe });
  }
}
