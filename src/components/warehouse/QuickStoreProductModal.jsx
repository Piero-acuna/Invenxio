// ─────────────────────────────────────────────────────────────────────────────
// src/components/warehouse/QuickStoreProductModal.jsx
// Creación rápida de un producto de TIENDA desde "Enviar a Tienda", prellenado con los datos
// del producto de almacén (nombre, SKU, unidad, código de barras). Se crea con stock 0: el stock
// y el costo llegan con el envío (el costo se hereda del lote de almacén, ver 0050).
// Presentacional: MovimientoTab hace el insert y selecciona el producto creado.
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from "react";
import { X, Store, Loader2, AlertTriangle } from "lucide-react";
import { suggestUnitPrice } from "../../utils/packaging";

export default function QuickStoreProductModal({ whProduct, currencySymbol = "S/", onCreate, onClose }) {
  const isPeso = whProduct?.unitType === "peso";
  const [name, setName] = useState(whProduct?.name || "");
  const [sku, setSku] = useState(whProduct?.sku || "");
  const [price, setPrice] = useState(suggestUnitPrice(whProduct));
  const [minStock, setMinStock] = useState("4");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e?.preventDefault();
    setError("");
    if (!name.trim()) return setError("Ingresa el nombre del producto.");
    if (!(Number(price) > 0)) return setError(`Ingresa el precio de venta por ${isPeso ? "Kg" : "unidad"} (mayor que cero).`);
    setSaving(true);
    try {
      await onCreate({ name: name.trim(), sku: sku.trim(), price: Number(price), minStock: Number(minStock) || 0 });
    } catch (err) {
      setError(err?.message || "No se pudo crear el producto.");
      setSaving(false);
    }
  }

  const input = "w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Crear producto en Tienda">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={saving ? undefined : onClose} />
      <form onSubmit={submit} className="relative w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl p-5 shadow-2xl space-y-3">
        <button type="button" onClick={onClose} disabled={saving} aria-label="Cerrar" className="absolute top-3 right-3 text-slate-500 hover:text-slate-300"><X size={16} /></button>
        <h3 className="font-bold text-white flex items-center gap-2"><Store size={16} className="text-amber-400" /> Crear producto en Tienda</h3>
        <p className="text-xs text-slate-400">Datos tomados de "{whProduct?.name}". Se crea con stock 0; al registrar el envío se suma el stock y hereda el costo del lote.</p>

        <div>
          <label htmlFor="qsp-name" className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Nombre *</label>
          <input id="qsp-name" value={name} onChange={e => setName(e.target.value)} className={input} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="qsp-sku" className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Código / SKU</label>
            <input id="qsp-sku" value={sku} onChange={e => setSku(e.target.value)} className={`${input} font-mono`} />
          </div>
          <div>
            <span className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Unidad</span>
            <div className="px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-300">{isPeso ? "Por peso (Kg)" : "Unidad"}</div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="qsp-price" className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Precio de venta por {isPeso ? "Kg" : "unidad"} ({currencySymbol}) *</label>
            <input id="qsp-price" type="number" min="0" step="0.01" inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} className={`${input} font-mono`} />
          </div>
          <div>
            <label htmlFor="qsp-min" className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Stock mínimo</label>
            <input id="qsp-min" type="number" min="0" value={minStock} onChange={e => setMinStock(e.target.value)} className={`${input} font-mono`} />
          </div>
        </div>
        {error && <p className="text-xs text-red-400 flex items-center gap-1"><AlertTriangle size={12} />{error}</p>}
        <div className="flex gap-2 justify-end pt-1">
          <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 rounded-xl text-sm text-slate-300 border border-slate-700 hover:bg-slate-800">Cancelar</button>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl text-sm font-semibold bg-amber-500 text-slate-900 hover:bg-amber-400 disabled:opacity-50 flex items-center gap-2">
            {saving && <Loader2 size={14} className="animate-spin" />} Crear y seleccionar
          </button>
        </div>
      </form>
    </div>
  );
}
