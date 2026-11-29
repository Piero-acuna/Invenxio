// ─────────────────────────────────────────────────────────────────────────────
// src/components/suppliers/SupplierPurchaseTab.jsx
// Pestaña "📥 Registrar Compra de Proveedor": formulario de compra con
// destino a almacén + historial de compras registradas. Componente de
// presentación puro — el estado del formulario y los handlers viven en
// SuppliersModule.
// ─────────────────────────────────────────────────────────────────────────────
import { useRef, useState } from "react";
import {
  X, Package, AlertTriangle, CheckCircle, ArrowUpCircle, Calendar,
  Loader2, Truck, History,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { formatMoney } from "../../utils/currency";
import { useDropdownPlacement } from "../../hooks/useDropdownPlacement";
import ConfirmDialog from "../shared/ConfirmDialog";

export default function SupplierPurchaseTab({
  suppliers, warehouseLocations, stockByProduct,
  pForm, setPForm, pSaving, pSuccess, pError, pMsg, pFiltered,
  onSubmit, canManageSuppliers, canViewFinance, warehousePurchases,
}) {
  const { companyCurrency } = useAuth();
  const currencySymbol = companyCurrency.currencySymbol;
  const productAnchorRef = useRef(null);
  const productDropdown = useDropdownPlacement(productAnchorRef, pFiltered.length > 0 && !pForm.product);
  // Comprar "Por Empaque" o "Por Kg" (Almacén) son ambos destino ALMACÉN —
  // difieren en la unidad de compra: cajas/packs enteros vs. Kilogramos con
  // decimales (ver ProductosTab.jsx / 0021_unit_type_peso, y
  // AddStockModal.jsx que usa el mismo criterio para no perder los gramos).
  const [confirmOpen, setConfirmOpen] = useState(false);
  const isKgMode = pForm.buyMode === "kg" || pForm.product?.unitType === "peso";
  const isWarehouseMode = pForm.buyMode === "empaque" || pForm.buyMode === "kg";
  const qtyLabel = pForm.buyMode === "unidad" ? "unidades" : (pForm.product?.packName || (isKgMode ? "Kg" : "empaques"));
  const purchaseTotal = Number(pForm.packCount || 0) * Number(pForm.unitCost || 0);
  const confirmMessage = `¿Registrar la compra de ${pForm.packCount} ${qtyLabel} de "${pForm.product?.name || ""}" a ${pForm.supplier}${canViewFinance ? ` por ${formatMoney(purchaseTotal, currencySymbol)}` : ""}? Se emite el comprobante y se suma el stock.`;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
        {canManageSuppliers && (
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5">
          <h3 className="text-base font-bold text-white mb-4 flex items-center gap-2"><Truck size={16} className="text-amber-400" />Registrar Compra de Proveedor</h3>
          <div className="space-y-4">
            {pError && (
              <div className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-400">
                <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{pError}
              </div>
            )}
            {pMsg && (
              <div className={`flex items-start gap-2 p-3 rounded-lg text-xs border ${pMsg.startsWith("⚠️") ? "bg-amber-500/10 border-amber-500/30 text-amber-300" : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"}`}>
                {pMsg.startsWith("⚠️") ? <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" /> : <CheckCircle size={13} className="flex-shrink-0 mt-0.5" />}
                {pMsg}
              </div>
            )}
            <div>
              <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">Proveedor *</label>
              <select value={pForm.supplier} onChange={e => setPForm(p => ({ ...p, supplier: e.target.value }))}
                className="w-full px-3 py-2.5 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors">
                <option value="">Seleccionar…</option>
                {suppliers.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">Comprar…</label>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: "empaque", label: "Por Empaque (Almacén)" },
                  { id: "kg",      label: "Por Kg (Almacén)" },
                  { id: "unidad",  label: "Por Unidad (Inventario)" },
                ].map(opt => (
                  <button key={opt.id} type="button"
                    onClick={() => setPForm(p => ({ ...p, buyMode: opt.id, product: null, productSearch: "", locationId: "" }))}
                    className={`flex-1 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                      pForm.buyMode === opt.id
                        ? "bg-amber-500 border-amber-500 text-slate-900"
                        : "bg-slate-700/60 border-slate-600 text-slate-300 hover:border-slate-500"
                    }`}>
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">
                Producto de {pForm.buyMode === "unidad" ? "Inventario" : "Almacén"} *
              </label>
              <div className="relative" ref={productAnchorRef}>
                <input value={pForm.productSearch} onChange={e => setPForm(p => ({ ...p, productSearch: e.target.value, product: null }))} placeholder="Buscar…"
                  className="w-full px-3 py-2.5 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                {pForm.product && (
                  <div className="mt-2 p-2 bg-amber-500/10 border border-amber-500/30 rounded-lg flex items-center gap-2">
                    <Package size={13} className="text-amber-400" /><span className="text-sm text-amber-400 font-medium">{pForm.product.name}</span>
                    {pForm.buyMode === "empaque" && (
                      <span className="text-xs text-slate-500 ml-1">
                        ({pForm.product.packsPerCase > 1
                          ? `${pForm.product.packName} = ${pForm.product.packsPerCase} packs × ${pForm.product.unitsPerPack} und = ${pForm.product.packQty} und`
                          : `${pForm.product.packName} × ${pForm.product.packQty} und`})
                      </span>
                    )}
                    <button onClick={() => setPForm(p => ({ ...p, product: null, productSearch: "" }))} aria-label="Quitar producto seleccionado" className="ml-auto"><X size={13} className="text-slate-500" /></button>
                  </div>
                )}
                {pForm.product?.description && (
                  <p className="text-[11px] text-slate-500 mt-1">{pForm.product.description}</p>
                )}
                {pForm.product && (
                  <p className="text-[11px] text-slate-500 mt-1.5">
                    {pForm.product.cost
                      ? <>Costo registrado: <span className="text-amber-400 font-mono">{formatMoney(pForm.product.cost, currencySymbol)}</span> por {pForm.buyMode === "unidad" ? "unidad" : pForm.product.packName}. Si ingresas un costo distinto, la compra se guarda como un lote nuevo con su propio costo (el stock anterior no cambia) y se te avisará la variación para decidir el precio de venta.</>
                      : "Sin costo registrado todavía — el que ingreses ahora quedará como referencia."}
                  </p>
                )}
                {pFiltered.length > 0 && !pForm.product && (
                  <div
                    className={`absolute z-20 w-full bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-y-auto ${productDropdown.openUp ? "bottom-full mb-1" : "mt-1"}`}
                    style={{ maxHeight: productDropdown.maxHeight }}
                  >
                    {pFiltered.slice(0, 5).map(p => {
                      const rawStock = pForm.buyMode === "unidad" ? p.stock : (stockByProduct[p.id] || []).reduce((s, i) => s + (i.qty || 0), 0);
                      // Redondeo a 3 decimales solo para mostrar — evita
                      // arrastrar errores de punto flotante (ej. 24.999999999)
                      // en el stock de productos "Por Peso (Kg)".
                      const totalStock = p.unitType === "peso" ? Math.round(rawStock * 1000) / 1000 : rawStock;
                      return (
                        <button key={p.id} onClick={() => setPForm(prev => ({ ...prev, product: p, productSearch: p.name, locationId: "" }))}
                          className="w-full text-left px-3 py-2 hover:bg-slate-700 flex flex-col gap-0.5">
                          <div className="flex justify-between items-center">
                            <span className="text-sm text-slate-200">{p.name}</span>
                            <span className="text-xs font-mono text-amber-400">Stock: {totalStock} {pForm.buyMode === "unidad" ? "und" : p.packName}</span>
                          </div>
                          {p.description && <span className="text-[11px] text-slate-500 truncate">{p.description}</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
                {pForm.productSearch && !pForm.product && pFiltered.length === 0 && (
                  <p className="text-[11px] text-slate-500 mt-1.5">
                    Sin resultados. El producto debe existir en el catálogo de {pForm.buyMode === "unidad" ? "Inventario" : "Almacén"}.
                  </p>
                )}
              </div>
            </div>
            {isWarehouseMode && pForm.product && (
              <div>
                <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">Ubicación destino *</label>
                <select value={pForm.locationId} onChange={e => setPForm(p => ({ ...p, locationId: e.target.value }))}
                  className="w-full px-3 py-2.5 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors">
                  <option value="">Seleccionar…</option>
                  {warehouseLocations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">
                  {isKgMode ? "Cantidad (Kg)" : `Cantidad de ${qtyLabel}`} *
                </label>
                <input type="number" value={pForm.packCount} onChange={e => setPForm(p => ({ ...p, packCount: e.target.value }))}
                  min={isKgMode ? "0.001" : "1"} step={isKgMode ? "0.001" : "1"} placeholder={isKgMode ? "Ej: 25.500" : "0"}
                  className="w-full px-3 py-2.5 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                {isKgMode && <p className="text-[10px] text-slate-500 mt-1">Admite decimales, ej. 25.500 kg.</p>}
              </div>
              <div>
                <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">
                  Costo por {isKgMode ? "Kg" : (pForm.buyMode === "unidad" ? "unidad" : (pForm.product?.packName || "empaque"))} ({currencySymbol}) *
                </label>
                <input type="number" value={pForm.unitCost} onChange={e => setPForm(p => ({ ...p, unitCost: e.target.value }))} min="0" step="0.01" placeholder="0.00"
                  className="w-full px-3 py-2.5 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
              </div>
            </div>
            <div>
              <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">Nota</label>
              <input value={pForm.note} onChange={e => setPForm(p => ({ ...p, note: e.target.value }))} placeholder="Observaciones…"
                className="w-full px-3 py-2.5 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
            </div>
            {pForm.packCount && pForm.unitCost && (
              <div className="flex justify-between items-center p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                <span className="text-sm text-amber-400 font-semibold">Total (costo registrado)</span>
                <span className="text-lg font-bold font-mono text-amber-400">{formatMoney(Number(pForm.packCount || 0) * Number(pForm.unitCost || 0), currencySymbol)}</span>
              </div>
            )}
            {pSuccess ? (
              <div className="py-3 px-4 bg-emerald-500/20 border border-emerald-500/40 rounded-xl text-center text-emerald-400 font-semibold flex items-center justify-center gap-2"><CheckCircle size={16} />¡Guardado!</div>
            ) : (
              <button onClick={() => setConfirmOpen(true)}
                disabled={!pForm.supplier || !pForm.product || !pForm.packCount || !pForm.unitCost || (isWarehouseMode && !pForm.locationId) || pSaving}
                className="w-full py-3 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-xl transition-colors flex items-center justify-center gap-2">
                {pSaving && <Loader2 size={16} className="animate-spin" />}<ArrowUpCircle size={16} />Registrar Compra (emite comprobante)
              </button>
            )}
          </div>
        </div>
        )}

        {/* Compras registradas al almacén */}
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5 flex flex-col">
          <h3 className="text-base font-bold text-white mb-4 flex items-center gap-2"><History size={16} className="text-amber-400" />Compras Registradas</h3>
          <div className="flex-1 space-y-2 overflow-y-auto max-h-[480px]">
            {warehousePurchases.length === 0 ? (
              <div className="text-center py-10 text-slate-500">
                <Truck size={28} className="mx-auto mb-2 opacity-30" />
                <p className="text-sm">Sin compras registradas todavía.</p>
              </div>
            ) : warehousePurchases.map(t => (
              <div key={t.id} className="p-3 bg-slate-900/40 border border-slate-700/40 rounded-xl">
                <div className="flex items-start justify-between gap-2 mb-1">
                  <p className="text-sm font-semibold text-slate-200 truncate">{t.product}</p>
                  {canViewFinance && <span className="font-bold font-mono text-red-400 flex-shrink-0">- {formatMoney(t.total, currencySymbol)}</span>}
                </div>
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="flex items-center gap-1"><Calendar size={10} />{t.date}{t.time ? ` · ${t.time}` : ""}</span>
                  <span>x{t.qty} {t.packName || ""} · {t.supplier}</span>
                </div>
                {t.description && <p className="text-xs text-slate-500 mt-1">{t.description}</p>}
                {t.note && <p className="text-xs text-slate-500 mt-1 italic">{t.note}</p>}
              </div>
            ))}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Confirmar compra a proveedor"
        message={confirmMessage}
        confirmLabel="Sí, registrar compra"
        onConfirm={async () => { await onSubmit(); }}
        onClose={() => setConfirmOpen(false)}
      />
    </div>
  );
}
