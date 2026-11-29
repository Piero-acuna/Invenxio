// Ventana emergente que muestra una página legal sin salir de la pantalla actual.
import { useState, useEffect, useCallback, useMemo } from "react";
import { X } from "lucide-react";
import { LegalModalContext } from "./legalModalContext";
import { getLegalElement } from "./index";

export default function LegalModalProvider({ children }) {
  const [path, setPath] = useState(null);
  const open = useCallback((p) => setPath(p), []);
  const close = useCallback(() => setPath(null), []);
  const value = useMemo(() => ({ open, close, inModal: false }), [open, close]);
  const inner = useMemo(() => ({ open, close, inModal: true }), [open, close]);
  const page = path ? getLegalElement(path) : null;

  useEffect(() => {
    if (!page) return;
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [page, close]);

  return (
    <LegalModalContext.Provider value={value}>
      {children}
      {page && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6 bg-black/70" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div role="dialog" aria-modal="true" className="relative w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl text-slate-100">
            <button onClick={close} aria-label="Cerrar" className="sticky top-3 float-right mr-3 mt-3 z-10 p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300">
              <X size={16} />
            </button>
            <LegalModalContext.Provider value={inner}>{page}</LegalModalContext.Provider>
          </div>
        </div>
      )}
    </LegalModalContext.Provider>
  );
}
