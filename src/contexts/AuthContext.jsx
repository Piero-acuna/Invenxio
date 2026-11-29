// ─────────────────────────────────────────────────────────────────────────────
// src/contexts/AuthContext.jsx — versión Supabase
//
// Mismo contrato público que la versión Firebase original (mismos nombres
// de campos y funciones en el value del Provider), así que InventorySystem.jsx,
// App.jsx, etc. no necesitan cambios.
//
// SEGURIDAD: ya NO existe "unirse a una empresa" desde el cliente. Los
// empleados solo se crean vía /api/create-employee (ver supabase/migrations/
// 0026_close_open_join_company.sql).
//
// CAMBIO DE ARQUITECTURA IMPORTANTE — alta de empleados:
// En Firebase, registerEmployee() podía crear la cuenta de Auth del empleado
// directamente desde el navegador del Dueño (usando una "app secundaria" de
// Firebase). Supabase Auth NO tiene equivalente: crear la cuenta de OTRO
// usuario (supabase.auth.admin.createUser) requiere la service_role key, que
// nunca puede vivir en el navegador. Por eso registerEmployee() ahora llama
// a un endpoint propio (api/create-employee.js) que corre en el servidor,
// verifica que quien llama es el Dueño, y ahí sí usa el Admin SDK de
// Supabase. Es, de hecho, más seguro que el truco anterior.
// ─────────────────────────────────────────────────────────────────────────────
import { createContext, useContext, useEffect, useMemo, useState, useCallback, useRef } from "react";
import { supabase } from "../lib/supabaseClient";
import {
  createCompany,
  getUserProfile,
  getCompanyProfile,
} from "../services/dataService";
import { LEGACY_DEFAULT_CONFIG } from "../config/countryConfig";
import { parseJsonResponse } from "../utils/errors";
import { logError } from "../utils/logger";
import { validatePassword, PASSWORD_HINT } from "../utils/passwordPolicy";
import { setTelemetryToken } from "../utils/telemetry";
import { isAuthRejection } from "../utils/authErrors";

// Marca "estoy en un flujo de recuperación de contraseña". Vive en sessionStorage para sobrevivir a un
// refresco de la página mientras el usuario aún no eligió su nueva contraseña (solo es una bandera de
// interfaz, no un secreto). try/catch: sessionStorage puede no estar disponible (modo privado, etc.).
const RECOVERY_KEY = "invenxio.recovery";
const readRecoveryFlag  = () => { try { return sessionStorage.getItem(RECOVERY_KEY) === "1"; } catch { return false; } };
const writeRecoveryFlag = (on) => { try { on ? sessionStorage.setItem(RECOVERY_KEY, "1") : sessionStorage.removeItem(RECOVERY_KEY); } catch { /* sin storage */ } };

const PROFILE_RETRY_DELAYS_MS = [3000, 8000, 20000];
// L-08: supabase-js vuelve a emitir SIGNED_IN (y a veces INITIAL_SESSION / USER_UPDATED) al volver a la pestaña
// o al refrescar la sesión, sin que cambie nada. Mientras el perfil de ese mismo usuario sea más reciente que esto,
// esos eventos no repiten las lecturas de perfil y empresa ni el latido de actividad. Pasado este tiempo sí se
// vuelve a leer, así que una desactivación hecha por el Dueño se detecta al volver a la pestaña.
export const PROFILE_FRESH_MS = 10 * 60 * 1000;
const REVISIT_EVENTS = new Set(["SIGNED_IN", "INITIAL_SESSION", "USER_UPDATED"]);

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null); // { uid, email, displayName, providerData... } normalizado desde session.user
  const [userProfile, setUserProfile] = useState(null);
  const [companyId, setCompanyId] = useState(null);
  const [companyName, setCompanyName] = useState("");
  const [companyCurrency, setCompanyCurrency] = useState(LEGACY_DEFAULT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [recoveryMode, setRecoveryMode] = useState(readRecoveryFlag);
  const [mustChange, setMustChange] = useState(false);   // L-01: el servidor exige cambiar la contraseña temporal
  const [profileError, setProfileError] = useState("");   // fallo TRANSITORIO al cargar el perfil (la sesión se conserva)
  const inflightRef = useRef(null);       // { uid, promise }: una sola carga de perfil a la vez por usuario
  const profileUidRef = useRef(null);     // uid cuyo perfil ya está cargado
  const profileLoadedAtRef = useRef(0);   // cuándo (Date.now) se cargó con éxito ese perfil
  const userRef = useRef(null);           // último usuario normalizado (para reintentar)
  const retryTimerRef = useRef(null);
  const retryCountRef = useRef(0);
  const loadProfileRef = useRef(null);    // para que el reintento automático llame a la versión vigente de loadProfile

  function normalizeUser(sessionUser) {
    if (!sessionUser) return null;
    const meta = sessionUser.user_metadata || {};
    return {
      uid: sessionUser.id,
      email: sessionUser.email,
      displayName: meta.name || meta.full_name || "",
      // Datos "pendientes" guardados en user_metadata al momento de
      // signUp() — sobreviven aunque el correo se confirme en otro
      // dispositivo/navegador (a diferencia de localStorage), porque viven
      // en el propio usuario de Supabase Auth, no en el navegador.
      pendingCompanyName: meta.pendingCompanyName || null,
      pendingPhone: meta.pendingPhone || null,
      // L-01: "debe cambiar la contraseña" ya no se lee de user_metadata (editable por el propio usuario): viene de
      // public.users.must_change_password (ver mustChange más abajo), que solo escribe el servidor.
      providerData: (sessionUser.identities || []).map((i) => ({ providerId: i.provider === "google" ? "google.com" : i.provider })),
      getIdToken: async () => (await supabase.auth.getSession()).data.session?.access_token,
    };
  }

  function isGoogleUser(user) {
    return !!user.providerData?.some((p) => p.providerId === "google.com");
  }

  /** Crea la empresa tolerando una segunda llamada concurrente (dos pestañas,
   *  reintentos, StrictMode) — si ya existe (unique_violation), no falla. */
  async function safeCreateCompany(params) {
    try {
      await createCompany(params);
    } catch (err) {
      const msg = String(err?.message || "");
      if (!/duplicate key|already exists|23505/i.test(msg)) throw err;
    }
  }

  /** Limpia los campos "pending*" de user_metadata — best-effort, si falla
   *  no es grave (en el peor caso se reintenta la próxima vez, y
   *  safeCreateCompany ya tolera ese reintento). */
  async function clearPendingMetadata(fields) {
    const data = {};
    fields.forEach((f) => { data[f] = null; });
    await supabase.auth.updateUser({ data }).catch(() => {});
  }

  const loadProfileRun = useCallback(async function loadProfileRun(user, attempt = 0) {
    try {
      let profile = await getUserProfile(user.uid);

      if (!profile) {
        if (isGoogleUser(user) && attempt === 0) {
          // Primera vez con Google: creamos la empresa automáticamente.
          await safeCreateCompany({
            companyName: user.displayName ? `Empresa de ${user.displayName.split(" ")[0]}` : "Mi Empresa",
            ownerUid: user.uid,
            ownerName: user.displayName || "Propietario",
          });
          profile = await getUserProfile(user.uid);
        } else if (user.pendingCompanyName && attempt === 0) {
          // register() con confirmación de correo ACTIVADA: en el momento del
          // signUp() no había sesión todavía, así que la empresa no se pudo
          // crear ahí. Ahora que el usuario confirmó su correo y ya tiene
          // sesión real, terminamos de crearla con los datos que quedaron
          // guardados en user_metadata desde register().
          await safeCreateCompany({
            companyName: user.pendingCompanyName,
            ownerUid: user.uid,
            ownerName: user.displayName || "Propietario",
            phone: user.pendingPhone,
          });
          await clearPendingMetadata(["pendingCompanyName", "pendingPhone"]);
          profile = await getUserProfile(user.uid);
        } else if (attempt < 4) {
          // Posible condición de carrera con register() todavía escribiendo
          // el perfil (create_company() es una sola RPC atómica, pero puede
          // no haber terminado de resolver cuando llega este listener).
          // ARCH-04: Exponential backoff en vez de delay fijo — reduce la
          // probabilidad de race conditions sin esperar de más en el caso
          // feliz (intento 1: 500ms, intento 2: 1s, intento 3: 2s).
          const delay = Math.min(500 * Math.pow(2, attempt), 4000);
          await new Promise((r) => setTimeout(r, delay));
          return loadProfileRun(user, attempt + 1);
        } else {
          setAuthError("Esta cuenta no tiene una empresa asociada. Si eras empleado, pide al Dueño que te registre de nuevo.");
          await supabase.auth.signOut();
          return;
        }
      }

      if (profile && profile.active === false) {
        setAuthError("Tu cuenta fue desactivada. Contacta al dueño de la empresa.");
        await supabase.auth.signOut();
        return;
      }

      if (profile) {
        profileUidRef.current = user.uid;
        profileLoadedAtRef.current = Date.now();
        retryCountRef.current = 0;
        setProfileError("");
        setUserProfile(profile);
        setMustChange(profile.mustChangePassword === true);
        setCompanyId(profile.companyId);
        // Latido de actividad: evita que la empresa sea eliminada por inactividad
        // (migración 0035). El servidor lo limita a 1 escritura cada 30 min y un
        // fallo aquí nunca debe afectar el inicio de sesión.
        try { void Promise.resolve(supabase.rpc?.("touch_company_activity")).catch(() => {}); } catch { /* nada */ }
        const company = await getCompanyProfile(profile.companyId);
        setCompanyName(company?.name || "Mi Empresa");
        setCompanyCurrency(LEGACY_DEFAULT_CONFIG); // Culqi solo opera en Perú: moneda siempre soles
      }
    } catch (err) {
      logError("Error cargando perfil:", err);
      if (isAuthRejection(err)) {
        // El servidor rechazó a este usuario (sesión vencida o sin permiso): reintentar no sirve → se cierra la sesión.
        // Si ocurre con una sesión recién iniciada y reglas bien publicadas, apunta a un desajuste de RLS (para soporte, en el log).
        setAuthError("Tu sesión ya no es válida o no tienes permiso para abrir esta cuenta. Inicia sesión de nuevo; si sigue igual, contacta a soporte.");
        await supabase.auth.signOut().catch(() => {});
      } else {
        // Transitorio (red, 5xx, tiempo de espera): NO se cierra la sesión. Se avisa y se reintenta con espera creciente.
        setProfileError("No pudimos cargar tu perfil. Revisa tu conexión: reintentamos automáticamente.");
        const delay = PROFILE_RETRY_DELAYS_MS[retryCountRef.current];
        if (delay !== undefined) {
          retryCountRef.current += 1;
          clearTimeout(retryTimerRef.current);
          retryTimerRef.current = setTimeout(() => { void loadProfileRef.current?.(user); }, delay);
        }
      }
    }
  }, []); // sin dependencias: solo cierra sobre setters de estado (identidad
  // estable) e imports del módulo, nunca sobre props/state — por eso es
  // seguro fijar sus deps en [] y no rompe el patrón "correr una vez al
  // montar" del useEffect que la usa más abajo.

  // Una sola carga a la vez por usuario: bootstrap() y el evento INITIAL_SESSION (o varios eventos seguidos)
  // comparten la misma promesa en vez de repetir lecturas y el RPC de actividad.
  const loadProfile = useCallback(function loadProfile(user) {
    const cur = inflightRef.current;
    if (cur && cur.uid === user.uid) return cur.promise;
    const promise = loadProfileRun(user).finally(() => {
      if (inflightRef.current?.promise === promise) inflightRef.current = null;
    });
    inflightRef.current = { uid: user.uid, promise };
    return promise;
  }, [loadProfileRun]);

  useEffect(() => { loadProfileRef.current = loadProfile; }, [loadProfile]);

  const retryProfile = useCallback(async function retryProfile() {
    const user = userRef.current;
    if (!user) return;
    clearTimeout(retryTimerRef.current);
    retryCountRef.current = 0;
    setProfileError("");
    await loadProfile(user);
  }, [loadProfile]);

  useEffect(() => {
    let mounted = true;

    async function bootstrap() {
      const { data: { session } } = await supabase.auth.getSession();
      setTelemetryToken(session?.access_token);          // para asociar los errores al usuario (el servidor lo verifica)
      const user = normalizeUser(session?.user);
      userRef.current = user;
      setCurrentUser(user);
      if (user) await loadProfile(user);
      if (mounted) setLoading(false);
    }
    bootstrap();

    // M-06: el callback es SÍNCRONO. supabase-js llama a esta función dentro de su candado interno: hacer
    // consultas a Supabase (o signOut) con await aquí dentro puede interbloquear el cliente. Lo pesado se difiere
    // con setTimeout(…, 0), que ya corre fuera del candado.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setTelemetryToken(session?.access_token);
      // El enlace del correo "¿Olvidaste tu contraseña?" crea una sesión de recuperación: hay que pedir la
      // contraseña nueva (antes la app NO tenía dónde hacerlo y la recuperación no recuperaba nada).
      if (_event === "PASSWORD_RECOVERY") { setRecoveryMode(true); writeRecoveryFlag(true); }
      const user = normalizeUser(session?.user);
      userRef.current = user;
      setCurrentUser(user);
      if (!user) {
        clearTimeout(retryTimerRef.current);
        retryCountRef.current = 0;
        profileUidRef.current = null;
        profileLoadedAtRef.current = 0;
        setProfileError("");
        setUserProfile(null);
        setMustChange(false);
        setCompanyId(null);
        setCompanyName("");
        setCompanyCurrency(LEGACY_DEFAULT_CONFIG);
        setLoading(false);
        return;
      }
      // Renovar el token no cambia al usuario ni su perfil: no se vuelve a leer todo (ni se repite el latido).
      // L-08: lo mismo para los eventos "de regreso" del MISMO usuario mientras su perfil siga siendo reciente.
      if (profileUidRef.current === user.uid) {
        if (_event === "TOKEN_REFRESHED") return;
        if (REVISIT_EVENTS.has(_event) && Date.now() - profileLoadedAtRef.current < PROFILE_FRESH_MS) return;
      }
      setTimeout(async () => {
        if (!mounted) return;
        await loadProfile(user);
        if (mounted) setLoading(false);
      }, 0);
    });

    return () => {
      mounted = false;
      clearTimeout(retryTimerRef.current);
      subscription.unsubscribe();
    };
  }, [loadProfile]);

  async function login(email, password) {
    setAuthError("");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setAuthError(friendlyError(error));
      throw error;
    }
  }

  async function loginWithGoogle() {
    setAuthError("");
    // A diferencia de signInWithPopup de Firebase, Supabase redirige la
    // pestaña completa a Google y vuelve a `redirectTo` — no hay popup.
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin },
    });
    if (error) {
      setAuthError(friendlyError(error));
      throw error;
    }
    // El resto (crear perfil/empresa la primera vez) ocurre en loadProfile()
    // cuando el listener onAuthStateChange dispare tras volver del redirect.
  }

  async function register(email, password, name, companyNameInput, phone = "") {
    setAuthError("");
    // Se valida ANTES del try: friendlyError() convertiría este mensaje en el genérico "Ocurrió un error".
    const pw = validatePassword(password, { email, name });
    if (!pw.ok) { setAuthError(pw.message); throw new Error(pw.message); }
    try {
      // pendingCompanyName queda en user_metadata (server-side,
      // en Supabase Auth) para que, si la confirmación de correo está
      // ACTIVADA y todavía no hay sesión, loadProfile() pueda terminar de
      // crear la empresa apenas el usuario confirme el correo e inicie
      // sesión — sin importar en qué dispositivo/navegador confirme.
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { name, pendingCompanyName: companyNameInput, pendingPhone: phone || null } },
      });
      if (error) throw error;
      if (data.session) {
        // Confirmación de correo DESACTIVADA: ya hay sesión, creamos la
        // empresa de inmediato y limpiamos el "pendiente" que acabamos de
        // guardar (ya no hace falta, se usó al toque).
        await createCompany({ companyName: companyNameInput, ownerUid: data.user.id, ownerName: name, phone });
        await clearPendingMetadata(["pendingCompanyName", "pendingPhone"]);
        setUserProfile({ id: data.user.id, name, email, companyId: data.user.id, role: "owner", active: true, phone: phone || null });
        setCompanyId(data.user.id);
        setCompanyName(companyNameInput);
        setCompanyCurrency(LEGACY_DEFAULT_CONFIG);
      } else {
        setAuthError("Te enviamos un correo de confirmación. Confírmalo y vuelve a iniciar sesión — terminaremos de crear tu empresa automáticamente.");
      }
    } catch (err) {
      setAuthError(friendlyError(err));
      throw err;
    }
  }

  /**
   * El Dueño registra a un nuevo empleado. Llama a un endpoint del servidor
   * (service_role) porque el cliente no puede crear la cuenta de otro
   * usuario — ver nota de arquitectura al inicio del archivo.
   */
  async function registerEmployee(email, password, name, permissions) {
    setAuthError("");
    if (!companyId) {
      const err = new Error("No hay una empresa activa para registrar empleados.");
      setAuthError(err.message);
      throw err;
    }
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch("/api/create-employee", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
      body: JSON.stringify({ email, password, name, permissions, companyId }),
    });
    const json = await parseJsonResponse(res);
    if (!res.ok || !json.ok) {
      const message = json?.error || "No se pudo registrar al empleado.";
      setAuthError(message);
      throw new Error(message);
    }
    return json.uid;
  }

  // currentUser que ve la app: lleva mustChangePassword según el servidor (identidad estable mientras no cambie nada).
  const currentUserOut = useMemo(
    () => (currentUser ? { ...currentUser, mustChangePassword: mustChange } : currentUser),
    [currentUser, mustChange],
  );

  async function logout() {
    setRecoveryMode(false);
    writeRecoveryFlag(false);
    await supabase.auth.signOut();
  }

  /**
   * Cambia la contraseña de la sesión actual (cambio obligatorio de empleados con contraseña temporal
   * y recuperación de cuenta). Valida con la política única, cambia la contraseña y pide al servidor que apague la
   * marca must_change_password (complete_password_change, que verifica que la contraseña cambió de verdad).
   */
  async function changePassword(newPassword) {
    setAuthError("");
    const check = validatePassword(newPassword, { email: currentUser?.email, name: userProfile?.name || currentUser?.displayName });
    if (!check.ok) {
      setAuthError(check.message);
      throw new Error(check.message);
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      // same_password con la marca encendida: puede ser que la contraseña YA se cambiara en un intento anterior
      // cuyo cierre de la marca falló. Se intenta cerrarla; si el servidor dice que la contraseña sigue siendo la
      // temporal, se muestra el error normal.
      if (mustChange && (error.code === "same_password" || /different from the old/i.test(error.message || ""))) {
        const { error: doneErr } = await supabase.rpc("complete_password_change");
        if (!doneErr) { finishPasswordChange(); return; }
      }
      const message = friendlyError(error);
      setAuthError(message);
      throw new Error(message);
    }
    // L-01: la marca la apaga el SERVIDOR (complete_password_change), y solo si la contraseña cambió de verdad.
    if (mustChange) {
      const { error: doneErr } = await supabase.rpc("complete_password_change");
      if (doneErr) {
        const message = "Tu contraseña se actualizó, pero no pudimos confirmarlo. Vuelve a intentarlo o cierra sesión e ingresa con la nueva contraseña.";
        setAuthError(message);
        throw new Error(message);
      }
    }
    finishPasswordChange();
  }

  function finishPasswordChange() {
    setRecoveryMode(false);
    writeRecoveryFlag(false);
    setMustChange(false);
  }

  async function resetPassword(email) {
    setAuthError("");
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    });
    if (error) {
      setAuthError(friendlyError(error));
      throw error;
    }
  }

  const friendlyError = useCallback((err) => {
    const code = err?.code || err?.message || "";
    const map = {
      "invalid_credentials": "Correo o contraseña incorrectos.",
      "user_already_exists": "Ese correo ya está registrado.",
      "weak_password": `La contraseña es demasiado débil. ${PASSWORD_HINT}`,
      "same_password": "La nueva contraseña debe ser distinta de la actual.",
      "email_not_confirmed": "Confirma tu correo antes de iniciar sesión.",
      "over_request_rate_limit": "Demasiados intentos. Intenta más tarde.",
    };
    if (map[code]) return map[code];
    if (/invalid login credentials/i.test(code)) return "Correo o contraseña incorrectos.";
    if (/already registered/i.test(code)) return "Ese correo ya está registrado.";
    if (/network/i.test(code)) return "Error de red. Verifica tu conexión.";
    return "Ocurrió un error. Inténtalo de nuevo.";
  }, []);

  return (
    <AuthContext.Provider
      value={{
        currentUser: currentUserOut, userProfile, companyId, companyName, companyCurrency,
        loading, authError, setAuthError, recoveryMode, profileError, retryProfile,
        login, loginWithGoogle, register, registerEmployee, logout, resetPassword, changePassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// useAuth vive junto a AuthProvider intencionalmente (patrón estándar de
// Context + hook); separarlo en otro archivo solo para Fast Refresh
// tocaría los 14 archivos que lo importan sin cambiar ningún comportamiento.
// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth debe usarse dentro de <AuthProvider>");
  return ctx;
}
