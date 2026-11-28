// ─────────────────────────────────────────────────────────────────────────────
// src/components/ChangePasswordScreen.jsx
//
// Pantalla bloqueante para fijar una contraseña propia. Se muestra cuando:
//   • un empleado entra por primera vez con la contraseña TEMPORAL que le asignó
//     el Dueño (public.users.must_change_password, ver api/create-employee.js y la migración 0055), o
//   • la sesión viene del enlace "¿Olvidaste tu contraseña?" (evento
//     PASSWORD_RECOVERY). Antes la app no tenía ninguna pantalla para esto, así
//     que la recuperación de cuenta no recuperaba nada.
//
// Al guardar, AuthContext.changePassword() valida con la política única y apaga
// la bandera en la misma llamada; App.jsx entonces deja pasar a la aplicación.
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from "react";
import { Box, Lock, Eye, EyeOff, AlertCircle, ShieldCheck } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { validatePassword, PASSWORD_HINT } from "../utils/passwordPolicy";

export default function ChangePasswordScreen() {
  const { currentUser, userProfile, recoveryMode, changePassword, logout } = useAuth();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const check = validatePassword(password, { email: currentUser?.email, name: userProfile?.name || currentUser?.displayName });
  const mismatch = confirm.length > 0 && confirm !== password;
  const showPolicyError = (touched || password.length > 0) && !check.ok && password.length > 0;

  async function handleSubmit(e) {
    e?.preventDefault?.();
    setTouched(true);
    setError("");
    if (!check.ok) return;
    if (password !== confirm) { setError("Las contraseñas no coinciden."); return; }
    setLoading(true);
    try {
      await changePassword(password);
    } catch (err) {
      setError(err?.message || "No se pudo cambiar la contraseña. Inténtalo de nuevo.");
      setLoading(false);
    }
    // Si salió bien, AuthContext apaga la bandera y App.jsx desmonta esta pantalla.
  }

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4" noValidate>
        <div className="text-center">
          <div className="inline-flex items-center justify-center w-12 h-12 bg-amber-500 rounded-xl mb-3">
            <Box size={22} className="text-slate-900" />
          </div>
          <h1 className="text-lg font-semibold text-slate-100" data-testid="cp-title">
            {recoveryMode ? "Crea tu nueva contraseña" : "Crea tu contraseña personal"}
          </h1>
          <p className="text-xs text-slate-400 mt-1" data-testid="cp-subtitle">
            {recoveryMode
              ? "Elige una contraseña nueva para tu cuenta."
              : "Tu administrador creó tu cuenta con una contraseña temporal. Por seguridad, elige una propia para continuar."}
          </p>
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2 p-2.5 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-400">
            <AlertCircle size={13} className="flex-shrink-0 mt-0.5" /> <span>{error}</span>
          </div>
        )}

        <label className="block">
          <span className="block text-xs font-medium text-slate-400 mb-1.5">Nueva contraseña</span>
          <div className="relative">
            <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type={show ? "text" : "password"}
              autoComplete="new-password"
              aria-label="Nueva contraseña"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`w-full pl-9 pr-10 py-2.5 bg-slate-800 border rounded-lg text-sm text-slate-200 focus:outline-none transition-colors ${showPolicyError ? "border-red-500" : "border-slate-700 focus:border-amber-500"}`}
            />
            <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Ocultar contraseña" : "Mostrar contraseña"}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors">
              {show ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          {showPolicyError
            ? <p role="alert" data-testid="cp-policy-error" className="text-xs text-red-400 mt-1">{check.message}</p>
            : <p className="text-[11px] text-slate-500 mt-1">{PASSWORD_HINT}</p>}
        </label>

        <label className="block">
          <span className="block text-xs font-medium text-slate-400 mb-1.5">Confirmar contraseña</span>
          <input
            type={show ? "text" : "password"}
            autoComplete="new-password"
            aria-label="Confirmar contraseña"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={`w-full px-3 py-2.5 bg-slate-800 border rounded-lg text-sm text-slate-200 focus:outline-none transition-colors ${mismatch ? "border-red-500" : "border-slate-700 focus:border-amber-500"}`}
          />
          {mismatch && <p role="alert" data-testid="cp-mismatch" className="text-xs text-red-400 mt-1">Las contraseñas no coinciden.</p>}
        </label>

        <button type="submit" disabled={loading}
          className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-900 font-semibold text-sm rounded-lg transition-colors flex items-center justify-center gap-2">
          <ShieldCheck size={15} /> {loading ? "Guardando…" : "Guardar contraseña"}
        </button>

        <button type="button" onClick={logout} className="w-full text-xs text-slate-500 hover:text-slate-300 transition-colors">
          {recoveryMode ? "Cancelar" : "Cerrar sesión"}
        </button>
      </form>
    </div>
  );
}
