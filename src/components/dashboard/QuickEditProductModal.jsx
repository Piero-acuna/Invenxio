// ─────────────────────────────────────────────────────────────────────────────
// src/components/dashboard/QuickEditProductModal.jsx
//
// Edición RÁPIDA de un producto desde el ranking "Más/Menos vendidos" del
// Dashboard. Solo los campos que se corrigen a menudo: nombre, categoría,
// marca, precio de venta (de la unidad base) y stock mínimo. Presentaciones,
// stock, costo, lotes y código de barras se siguen editando en Inventario.
//
// SIEMPRE pide confirmación: primero se llena el formulario, luego
// "Revisar cambios" muestra cada campo con su valor anterior → nuevo, y solo
// "Confirmar y guardar" escribe en la base de datos. Nada se guarda al
// presionar Enter ni al cerrar.
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from "react";
import { createPortal } from "react-dom";
import { X, ArrowRight, AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { updateProductChecked } from "../../services/firestoreService";
import { logAndGetErrorMessage } from "../../utils/errors";
import { formatMoney } from "../../utils/currency";

const FIELDS = [
  { key: "name",     label: "Nombre",            type: "text",   required: true },
  { key: "category", label: "Categoría",         type: "text" },
  { key: "brand",    label: "Marca",             type: "text" },
  { key: "price",    label: "Precio de venta",   type: "money" },
  { key: "minStock", label: "Stock mínimo",      type: "number" },
];

const norm = (v) => (v == null ? "" : String(v).trim());

function initialValues(product) {
  return {
    name: product.name || "",
    category: product.category || "",
    brand: product.brand || "",
    price: product.price ?? "",
    minStock: product.minStock ?? "",
  };
}

/** Compara como número cuando el campo es numérico (1.5 == "1.50"). */
function sameValue(field, a, b) {
  if (field.type === "money" || field.type === "number") {
    if (norm(a) === "" && norm(b) === "") return true;
    return Number(a) === Number(b);
  }
  return norm(a) === norm(b);
}

export default function QuickEditProductModal({ product, companyId, currencySymbol, canEdit, onClose, onSaved }) {
  const [values, setValues] = useState(() => initialValues(product));
  const [step, setStep] = useState("edit"); // "edit" | "confirm"
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const original = initialValues(product);
  const changes = FIELDS.filter(f => !sameValue(f, original[f.key], values[f.key]));
  const hasMultiPres = Array.isArray(product.presentations) && product.presentations.filter(p => Number(p.multiplier) > 1).length > 0;

  function set(key, val) { setValues(v => ({ ...v, [key]: val })); }

  function validate() {
    if (!norm(values.name)) return "El nombre no puede quedar vacío.";
    if (norm(values.price) !== "" && (!(Number(values.price) >= 0))) return "El precio debe ser un número mayor o igual a 0.";
    if (norm(values.minStock) !== "" && (!(Number(values.minStock) >= 0))) return "El stock mínimo debe ser un número mayor o igual a 0.";
    return "";
  }

  function goConfirm() {
    const msg = validate();
    if (msg) { setError(msg); return; }
    if (changes.length === 0) { setError("No hay cambios para guardar."); return; }
    setError(""); setStep("confirm");
  }

  function display(field, v) {
    if (field.type === "money") return norm(v) === "" ? "—" : formatMoney(Number(v), currencySymbol);
    return norm(v) === "" ? "—" : norm(v);
  }

  async function confirmSave() {
    if (!canEdit) { setError("No tienes permiso para editar productos."); return; }
    const msg = validate();
    if (msg) { setError(msg); setStep("edit"); return; }
    setSaving(true); setError("");
    try {
      const payload = {};
      for (const f of changes) {
        if (f.key === "name") payload.name = norm(values.name);
        else if (f.key === "category") payload.category = norm(values.category) || null;
        else if (f.key === "brand") payload.brand = norm(values.brand) || null;
        else if (f.key === "minStock") payload.minStock = Number(values.minStock) || 0;
        else if (f.key === "price") {
          const newPrice = Number(values.price) || 0;
          payload.price = newPrice;
          // El precio de la unidad base también vive en cada presentación
          // (multiplicador 1) — se mantiene sincronizado para que el punto
          // de venta cobre lo mismo que se ve aquí.
          if (Array.isArray(product.presentations) && product.presentations.length > 0) {
            payload.presentations = product.presentations.map(p =>
              Number(p.multiplier) === 1 ? { ...p, price: newPrice } : p
            );
          }
        }
      }
      await updateProductChecked(companyId, product.id, payload);
      onSaved?.(payload);
      onClose();
    } catch (e) {
      setError(logAndGetErrorMessage(e, "Error al editar producto desde el Dashboard:", "No se pudo guardar el producto."));
      setSaving(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={saving ? undefined : onClose} />
      <div role="dialog" aria-modal="true" aria-label={`Editar ${product.name}`}
        className="relative z-10 w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">{step === "edit" ? "Editar producto" : "Confirmar cambios"}</p>
            <p className="text-[11px] text-slate-500 font-mono truncate">{product.sku || "Sin código"}</p>
          </div>
          <button onClick={onClose} disabled={saving} aria-label="Cerrar" className="text-slate-500 hover:text-slate-300 disabled:opacity-40"><X size={16} /></button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3">
          {error && (
            <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-lg flex items-start gap-1.5">
              <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{error}
            </p>
          )}

          {step === "edit" ? (
            <>
              {FIELDS.map(f => (
                <div key={f.key}>
                  <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">
                    {f.label}{f.type === "money" ? ` (${currencySymbol})` : ""}{f.required ? " *" : ""}
                  </label>
                  <input
                    type={f.type === "text" ? "text" : "number"}
                    min={f.type === "text" ? undefined : "0"}
                    step={f.type === "money" ? "0.01" : f.type === "number" ? "any" : undefined}
                    value={values[f.key]}
                    onChange={e => set(f.key, e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }}
                    aria-label={f.label}
                    className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                </div>
              ))}
              {hasMultiPres && (
                <p className="text-[11px] text-slate-500">El precio editado es el de la unidad base. Los precios de Pack/Caja se cambian en Inventario.</p>
              )}
            </>
          ) : (
            <>
              <p className="text-xs text-slate-400">Revisa los cambios. Nada se guarda hasta que confirmes.</p>
              <div className="space-y-2">
                {changes.map(f => (
                  <div key={f.key} className="bg-slate-800/70 border border-slate-700/60 rounded-lg px-3 py-2">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1">{f.label}</p>
                    <div className="flex items-center gap-2 text-sm flex-wrap">
                      <span className="text-slate-500 line-through break-all">{display(f, original[f.key])}</span>
                      <ArrowRight size={12} className="text-amber-400 flex-shrink-0" />
                      <span className="text-amber-300 font-semibold break-all">{display(f, values[f.key])}</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="flex gap-2 px-4 py-3 border-t border-slate-800">
          {step === "edit" ? (
            <>
              <button onClick={onClose} className="flex-1 py-2 text-xs border border-slate-700 text-slate-400 rounded-lg hover:border-slate-600 transition-colors">Cancelar</button>
              <button onClick={goConfirm} disabled={!canEdit}
                className="flex-1 py-2 text-xs bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold rounded-lg transition-colors">
                Revisar cambios
              </button>
            </>
          ) : (
            <>
              <button onClick={() => { setStep("edit"); setError(""); }} disabled={saving}
                className="flex-1 py-2 text-xs border border-slate-700 text-slate-300 rounded-lg hover:border-slate-600 disabled:opacity-50 transition-colors">Volver</button>
              <button onClick={confirmSave} disabled={saving}
                className="flex-1 py-2 text-xs bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5">
                {saving ? <RefreshCw size={12} className="animate-spin" /> : <CheckCircle2 size={13} />}
                Confirmar y guardar
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
