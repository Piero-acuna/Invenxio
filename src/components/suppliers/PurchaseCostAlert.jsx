// ─────────────────────────────────────────────────────────────────────────────
// src/components/suppliers/PurchaseCostAlert.jsx
// Alerta al registrar una compra cuyo costo difiere del lote anterior. Deja decidir el
// precio de venta: mantener el actual (por defecto) o actualizarlo mostrando el margen.
// Componente de presentación — SuppliersModule resuelve la promesa con la decisión.
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from "react";
import { AlertTriangle, TrendingUp, TrendingDown, X } from "lucide-react";
import { formatMoney } from "../../utils/currency";
import { marginPct } from "../../utils/costVariation";

const fmtPct = (n) => (n == null ? "—" : `${n.toFixed(1)}%`);

export default function PurchaseCostAlert({ info, currencySymbol, onDecide }) {
  const [mode, setMode] = useState("keep"); // "keep" por defecto
  const [priceStr, setPriceStr] = useState(info?.analysis?.suggestedPrice ? String(info.analysis.suggestedPrice) : "");
  if (!info) return null;
  const { productName, unitLabel, baseline, newCost, price, analysis, canEditPrice } = info;
  const up = analysis.direction === "up";
  const newPrice = Number(priceStr);
  const validNewPrice = Number.isFinite(newPrice) && newPrice > 0;
  const marginKeep = analysis.marginKeep;
  const marginNew = validNewPrice ? marginPct(newPrice, newCost) : null;
  const showPrice = canEditPrice && price > 0;
  const confirm = () => onDecide({ newPrice: mode === "update" && validNewPrice ? newPrice : null });
  const disabled = mode === "update" && !validNewPrice;
  const Icon = up ? TrendingUp : TrendingDown;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Variación de costo">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => onDecide(null)} />
      <div className="relative w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl p-5 shadow-2xl">
        <button onClick={() => onDecide(null)} aria-label="Cancelar compra" className="absolute top-3 right-3 text-slate-500 hover:text-slate-300"><X size={16} /></button>
        <div className="flex items-center gap-2 mb-1">
          <AlertTriangle size={18} className="text-amber-400" />
          <h3 className="font-bold text-white">Cambió el costo de compra</h3>
        </div>
        <p className="text-xs text-slate-400 mb-4">{productName} — esta compra se guardará como un lote nuevo; el stock anterior conserva su costo.</p>

        <div className="rounded-xl bg-slate-800/60 border border-slate-700 p-3 mb-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] text-slate-500">Costo anterior (por {unitLabel})</p>
            <p className="font-mono text-slate-300">{formatMoney(baseline, currencySymbol)}</p>
          </div>
          <Icon size={18} className={up ? "text-red-400" : "text-emerald-400"} />
          <div className="text-right">
            <p className="text-[11px] text-slate-500">Costo nuevo</p>
            <p className="font-mono text-white font-semibold">{formatMoney(newCost, currencySymbol)}</p>
          </div>
        </div>
        <p className={`text-sm font-semibold mb-4 ${up ? "text-red-400" : "text-emerald-400"}`}>
          {up ? "Subió" : "Bajó"} {Math.abs(analysis.pct).toFixed(1)}% ({up ? "+" : "−"}{formatMoney(Math.abs(analysis.diff), currencySymbol)} por {unitLabel})
        </p>

        {showPrice ? (
          <fieldset className="space-y-2 mb-4">
            <legend className="text-xs text-slate-400 mb-1">Precio de venta al público (actual: {formatMoney(price, currencySymbol)})</legend>
            <label className={`flex items-start gap-2 p-3 rounded-xl border cursor-pointer ${mode === "keep" ? "border-amber-500/60 bg-amber-500/5" : "border-slate-700"}`}>
              <input type="radio" name="price-mode" checked={mode === "keep"} onChange={() => setMode("keep")} className="mt-1" />
              <span className="text-sm text-slate-200">Mantener precio de venta actual
                <span className="block text-[11px] text-slate-500">Margen: {fmtPct(analysis.marginBefore)} → <span className={marginKeep != null && marginKeep < 0 ? "text-red-400" : "text-slate-300"}>{fmtPct(marginKeep)}</span></span>
              </span>
            </label>
            <label className={`flex items-start gap-2 p-3 rounded-xl border cursor-pointer ${mode === "update" ? "border-amber-500/60 bg-amber-500/5" : "border-slate-700"}`}>
              <input type="radio" name="price-mode" checked={mode === "update"} onChange={() => setMode("update")} className="mt-1" />
              <span className="text-sm text-slate-200 flex-1">Actualizar precio de venta
                <span className="flex items-center gap-2 mt-1.5">
                  <span className="text-slate-500 text-xs">{currencySymbol}</span>
                  <input type="number" min="0" step="0.1" inputMode="decimal" value={priceStr}
                    onFocus={() => setMode("update")} onChange={e => { setPriceStr(e.target.value); setMode("update"); }}
                    aria-label="Nuevo precio de venta"
                    className="w-28 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm font-mono text-white" />
                </span>
                <span className="block text-[11px] text-slate-500 mt-1">
                  {validNewPrice ? <>Margen resultante: <span className={marginNew < 0 ? "text-red-400" : "text-emerald-400"}>{fmtPct(marginNew)}</span></> : "Ingresa un precio válido."}
                  {analysis.suggestedPrice ? ` · Sugerido (conserva el margen anterior): ${formatMoney(analysis.suggestedPrice, currencySymbol)}` : ""}
                </span>
              </span>
            </label>
          </fieldset>
        ) : (
          <p className="text-[11px] text-slate-500 mb-4">
            {price > 0 ? "No tienes permiso para cambiar precios: se mantiene el precio de venta actual." : "Este producto no tiene precio de venta definido."}
            {marginKeep != null ? ` Margen con el costo nuevo: ${fmtPct(marginKeep)}.` : ""}
          </p>
        )}

        <div className="flex gap-2 justify-end">
          <button onClick={() => onDecide(null)} className="px-4 py-2 rounded-xl text-sm text-slate-300 border border-slate-700 hover:bg-slate-800">Cancelar</button>
          <button onClick={confirm} disabled={disabled} className="px-4 py-2 rounded-xl text-sm font-semibold bg-amber-500 text-slate-900 hover:bg-amber-400 disabled:opacity-50">Registrar compra</button>
        </div>
      </div>
    </div>
  );
}
