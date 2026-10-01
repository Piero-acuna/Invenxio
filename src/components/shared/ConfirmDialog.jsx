// ─────────────────────────────────────────────────────────────────────────────
// src/components/shared/ConfirmDialog.jsx
//
// Reemplazo de window.confirm() con un diálogo modal integrado al diseño de
// la app (slate/amber). Se usa para acciones destructivas (eliminar producto,
// eliminar proveedor, etc.) donde es crítico que el usuario confirme antes.
//
// Uso:
//   const [confirm, ConfirmUI] = useConfirmDialog();
//   ...
//   const ok = await confirm({
//     title: "¿Eliminar producto?",
//     message: 'Se eliminará "Coca-Cola 500ml". Esta acción no se puede deshacer.',
//     confirmText: "Eliminar",
//     danger: true,
//   });
//   if (ok) { /* proceder */ }
//   ...
//   return <>{ConfirmUI}{/* resto del JSX */}</>;
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useCallback, useRef } from "react";
import { AlertTriangle } from "lucide-react";

function ConfirmDialog({ open, title, message, confirmText, cancelText, danger, onConfirm, onCancel }) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative z-10 w-full max-w-sm bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className={`flex-shrink-0 w-10 h-10 rounded-xl flex items-center justify-center ${danger ? "bg-red-500/10 border border-red-500/30" : "bg-amber-500/10 border border-amber-500/30"}`}>
            <AlertTriangle size={20} className={danger ? "text-red-400" : "text-amber-400"} />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-200">{title || "¿Estás seguro?"}</h3>
            {message && <p className="text-xs text-slate-400 mt-1 leading-relaxed">{message}</p>}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            onClick={onCancel}
            className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg transition-colors"
          >
            {cancelText || "Cancelar"}
          </button>
          <button
            onClick={onConfirm}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors ${
              danger
                ? "bg-red-500 hover:bg-red-400 text-white"
                : "bg-amber-500 hover:bg-amber-400 text-slate-900"
            }`}
          >
            {confirmText || "Confirmar"}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Hook que devuelve [confirm, ConfirmUI]:
 *   - confirm(options): función async que abre el diálogo y devuelve true/false
 *   - ConfirmUI: elemento JSX que debe renderizarse en el árbol del componente
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useConfirmDialog() {
  const [state, setState] = useState({ open: false, title: "", message: "", confirmText: "", cancelText: "", danger: false });
  const resolveRef = useRef(null);

  const confirm = useCallback((options = {}) => {
    return new Promise((resolve) => {
      resolveRef.current = resolve;
      setState({ open: true, ...options });
    });
  }, []);

  const handleConfirm = useCallback(() => {
    setState(s => ({ ...s, open: false }));
    resolveRef.current?.(true);
  }, []);

  const handleCancel = useCallback(() => {
    setState(s => ({ ...s, open: false }));
    resolveRef.current?.(false);
  }, []);

  const ui = (
    <ConfirmDialog
      open={state.open}
      title={state.title}
      message={state.message}
      confirmText={state.confirmText}
      cancelText={state.cancelText}
      danger={state.danger}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
    />
  );

  return [confirm, ui];
}

export default ConfirmDialog;
