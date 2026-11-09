// ─────────────────────────────────────────────────────────────────────────────
// src/components/shared/ConfirmDialog.jsx
//
// HALLAZGO QUE ESTO CORRIGE: window.confirm() nativo para operaciones
// destructivas (eliminar producto, eliminar proveedor). Problemas concretos:
//  - Se ve distinto en cada navegador/SO (y es imposible de estilizar) —
//    rompe la identidad visual slate/amber del resto de la app.
//  - Es 100% SÍNCRONO/bloqueante: no hay forma de mostrar un spinner
//    mientras la eliminación está en curso, así que si el borrado tarda
//    (o falla), el usuario no tiene ninguna señal de que algo está pasando.
//  - No es personalizable por accesibilidad (no se le puede poner texto
//    adicional, aria-describedby, etc. — ver <aria_label_pass> aparte).
//
// Uso:
//   const [confirmOpen, setConfirmOpen] = useState(false);
//   ...
//   <ConfirmDialog
//     open={confirmOpen}
//     title="Eliminar producto"
//     message={`¿Estás seguro de que quieres eliminar "${name}"? Esta acción no se puede deshacer.`}
//     confirmLabel="Eliminar"
//     destructive
//     onConfirm={async () => { await deleteProduct(...); }}  // si tira, el diálogo
//                                                              // muestra err.message
//                                                              // y NO se cierra solo
//     onClose={() => setConfirmOpen(false)}
//   />
//
// onConfirm puede ser async: mientras su promesa está pendiente, los botones
// se deshabilitan y el de confirmar muestra un spinner — eso es justamente lo
// que window.confirm() no podía hacer. Si onConfirm se resuelve sin error, el
// diálogo se cierra solo (llama a onClose); si lanza un error, el diálogo
// queda abierto mostrando err.message (para eso, quien llama debe armar un
// mensaje ya amigable — ver logAndGetErrorMessage en utils/errors.js — y
// relanzarlo como `throw new Error(mensajeAmigable)`).
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from "react";
import { AlertTriangle, X, RefreshCw } from "lucide-react";

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  loadingLabel = "Procesando…",
  hideCancel = false,          // aviso informativo: solo botón de aceptar
  destructive = false,
  onConfirm,
  onClose,
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  if (!open) return null;

  async function handleConfirm() {
    setLoading(true);
    setError("");
    try {
      await onConfirm();
      setLoading(false);
      onClose();
    } catch (err) {
      setLoading(false);
      setError(err?.message || "Ocurrió un error. Intenta de nuevo.");
    }
  }

  function handleCancel() {
    if (loading) return; // no se puede cancelar a mitad de una operación en curso
    setError("");
    onClose();
  }

  return (
    // role="alertdialog" (no "dialog" a secas) — le dice al lector de
    // pantalla que esto interrumpe para pedir una decisión urgente, el
    // mismo rol semántico que tenía window.confirm() nativo.
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-message"
    >
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={handleCancel} />
      <div className="relative bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl w-full max-w-sm p-5">
        <button
          onClick={handleCancel}
          disabled={loading}
          aria-label="Cerrar"
          className="absolute top-3 right-3 p-1.5 text-slate-500 hover:text-slate-300 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-40"
        >
          <X size={16} />
        </button>

        <div className={`inline-flex items-center justify-center w-11 h-11 rounded-xl mb-3 ${destructive ? "bg-red-500/10 text-red-400" : "bg-amber-500/10 text-amber-400"}`}>
          <AlertTriangle size={20} />
        </div>

        <h2 id="confirm-dialog-title" className="text-base font-bold text-white mb-1.5">{title}</h2>
        <p id="confirm-dialog-message" className="text-sm text-slate-400 mb-4">{message}</p>

        {error && (
          <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2 mb-4">{error}</p>
        )}

        <div className="flex gap-2">
          {!hideCancel && <button
            onClick={handleCancel}
            disabled={loading}
            className="flex-1 py-2.5 border border-slate-700 text-slate-300 hover:border-slate-600 font-semibold text-sm rounded-xl transition-colors disabled:opacity-50"
          >
            {cancelLabel}
          </button>}
          <button
            onClick={handleConfirm}
            disabled={loading}
            aria-busy={loading}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 font-semibold text-sm rounded-xl transition-colors disabled:opacity-60
              ${destructive ? "bg-red-500 hover:bg-red-400 text-white" : "bg-amber-500 hover:bg-amber-400 text-slate-900"}`}
          >
            {loading ? <RefreshCw size={14} className="animate-spin" /> : null}
            {loading ? loadingLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
