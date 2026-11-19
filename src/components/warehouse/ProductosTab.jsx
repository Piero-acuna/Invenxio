// ─────────────────────────────────────────────────────────────────────────────
// src/components/warehouse/ProductosTab.jsx
// Pestaña "📦 Mis Productos" (catálogo propio del almacén). Aquí se EDITA lo
// que ya existe (nombre, empaque, precio, stock) y se gestiona. Los
// productos NUEVOS se crean desde Inventario → "Nuevo Producto" → destino
// "📦 Almacén" — es un catálogo independiente del de tienda (Inventario),
// con su propia numeración de código; elegir ese destino ya no crea también
// un producto de Inventario. El stock siempre se cuenta en EMPAQUES
// completos (cajas), nunca en unidades sueltas. Extraído de
// WarehouseModule.jsx al separar el monolito.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useMemo } from "react";
import {
  X, Edit3, Trash2, Search, RefreshCw, CheckCircle, MapPin, Boxes, Plus, Info,
  ChevronDown, ChevronsDownUp, ChevronsUpDown, ScanBarcode,
} from "lucide-react";
import { updateWarehouseProduct, deleteWarehouseProduct, addWarehouseMovement, syncExpiryLots } from "../../services/firestoreService";
import { logAndGetErrorMessage } from "../../utils/errors";
import { calcUnitsPerCase } from "../../utils/packaging";
import { EmptyState } from "../shared/StatusUI";
import AddStockModal from "./AddStockModal";
import ConfirmDialog from "../shared/ConfirmDialog";
import { useAuth } from "../../contexts/AuthContext";
import { formatMoney } from "../../utils/currency";
import { getExpirySummary, getExpiryLabel, getExpiryBadgeClass, groupLotsByProduct } from "../../utils/expiry";
import ExpiryLotsEditor from "../shared/ExpiryLotsEditor";
import CostLotsList from "../shared/CostLotsList";
import { BarcodeDisplay, BarcodeScanner } from "../BarcodeUI";
import { generateBarcode } from "../../lib/barcode";

export default function ProductosTab({ warehouseProducts, stockByProduct, locations, userName, companyId, expiryLots = [], canViewFinance = false }) {
  const { companyCurrency } = useAuth();
  const currencySymbol = companyCurrency.currencySymbol;
  const lotsByProduct = useMemo(() => groupLotsByProduct(expiryLots, "almacen"), [expiryLots]);
  const EMPTY_FORM = { name: "", sku: "", barcode: "", description: "", category: "", brand: "", packName: "", unitType: "unidad", whMode: "packs", packsPerCase: "", unitsPerPack: "", unitPrice: "", expiryLots: [] };
  const [showForm, setShowForm] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [form,     setForm]     = useState(EMPTY_FORM);
  // "Lo que había" al abrir el editor de lotes — para detectar al Guardar
  // cuáles se borraron (ver syncExpiryLots en services/firestore/expiryLots.js).
  const [originalExpiryLots, setOriginalExpiryLots] = useState([]);
  const [saving,   setSaving]   = useState(false);
  const [error,    setError]    = useState("");
  const [search,   setSearch]   = useState("");
  const [scanning, setScanning] = useState(false); // cámara abierta para el código de barras del editor
  const [stockFor, setStockFor] = useState(null); // producto para el que se abrió "Agregar Stock"
  // Cambiar de ubicación (dentro del panel de Editar) — mueve TODO el stock
  // de una ubicación a otra reutilizando el mismo mecanismo de "Traslado"
  // que ya existe en Registrar Movimiento, así queda igual de auditado.
  const [movingLocId, setMovingLocId] = useState(null); // locationId que se está moviendo, o null
  const [moveTarget,  setMoveTarget]  = useState("");

  // Tarjetas expandidas (por id de producto). Por defecto todas colapsadas:
  // solo se ve nombre, código y total; al expandir aparece el detalle.
  const [expanded, setExpanded] = useState(() => new Set());
  function toggleExpanded(id) {
    setExpanded(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  function setF(key, val) { setForm(f => ({ ...f, [key]: val })); }

  function openEdit(p) {
    setEditItem(p);
    const packsPerCase = p.packsPerCase ?? 1;
    const currentLots = (lotsByProduct[p.id] || []).map(l => ({ id: l.id, entryDate: l.entryDate || "", expiryDate: l.expiryDate || "", qty: l.qty ?? "" }));
    setForm({
      ...EMPTY_FORM, name: p.name || "", sku: p.sku || "", barcode: p.barcode || "", description: p.description || "",
      category: p.category || "", brand: p.brand || "",
      packName: p.packName || "",
      unitType: p.unitType || "unidad",
      // Si el producto ya tiene el desglose guardado (0019_product_
      // presentations_and_case_breakdown.sql) se precarga tal cual. Si es
      // de antes de esa migración (solo pack_qty, sin desglose), se
      // completa con packsPerCase=1 para no forzar a adivinar la
      // composición real solo para editar otra cosa — el total (1 ×
      // unitsPerPack) queda idéntico al pack_qty actual hasta que alguien
      // lo corrija a propósito.
      // whMode se infiere del dato guardado: packsPerCase=1 es
      // matemáticamente lo mismo que "unidades sueltas sin pack
      // intermedio", así que se edita con ese modo por defecto.
      whMode: Number(packsPerCase) <= 1 ? "unidades" : "packs",
      packsPerCase,
      unitsPerPack: p.unitsPerPack ?? (p.packQty ?? ""),
      unitPrice: p.unitPrice ?? "",
      expiryLots: currentLots,
    });
    setOriginalExpiryLots(currentLots);
    setError(""); setShowForm(true);
  }

  // Devuelve el mensaje de validación ("" si todo está bien). Se evalúa ANTES de
  // pedir confirmación, para no hacer confirmar un guardado que no va a ocurrir.
  function validationMessage() {
    if (!form.name.trim()) return "El nombre es obligatorio.";
    const isPeso = form.unitType === "peso";
    if (!isPeso) {
      if (!form.packName.trim()) return 'Indica el nombre de la unidad mayorista (ej: "Caja").';
      if (form.whMode === "packs" && (!form.packsPerCase || Number(form.packsPerCase) <= 0)) return `Indica cuántos packs trae la ${form.packName || "Caja"}.`;
      if (!form.unitsPerPack || Number(form.unitsPerPack) <= 0) {
        return form.whMode === "packs" ? "Indica cuántas unidades trae cada pack." : `Indica cuántas unidades trae la ${form.packName || "Caja"}.`;
      }
    }
    const barcode = form.barcode.trim();
    if (barcode && warehouseProducts.some(w => w.id !== editItem.id && String(w.barcode || "").trim() === barcode)) {
      return `El código de barras "${barcode}" ya está asignado a otro producto de almacén.`;
    }
    return "";
  }

  // Guardar cambios pide confirmación (ver <ConfirmDialog> al final).
  const [confirmName, setConfirmName] = useState(null); // nombre fijado al abrir el diálogo
  function requestSave() {
    const msg = validationMessage();
    if (msg) { setError(msg); return; }
    setError(""); setConfirmName(form.name.trim());
  }

  async function handleSave() {
    const msg = validationMessage();
    if (msg) { setError(msg); return; }
    const isPeso = form.unitType === "peso";
    const barcode = form.barcode.trim();
    setError(""); setSaving(true);
    try {
      const packName = isPeso ? "Kg" : form.packName.trim();
      const packsPerCase = isPeso ? 1 : (form.whMode === "packs" ? Number(form.packsPerCase) : 1);
      const unitsPerPack = isPeso ? 1 : Number(form.unitsPerPack);
      const payload = {
        name: form.name.trim(),
        sku: form.sku.trim(),
        barcode: barcode || editItem.barcode || generateBarcode(),
        description: form.description.trim(),
        category: form.category.trim() || null,
        brand: form.brand.trim() || null,
        packName,
        packQty: isPeso ? 1 : calcUnitsPerCase(packsPerCase, unitsPerPack),
        // Desglose informativo — packQty (arriba) sigue siendo la única
        // cifra que usan las RPC de almacén (ver 0019_product_
        // presentations_and_case_breakdown.sql).
        packsPerCase, unitsPerPack,
        unitPrice: form.unitPrice ? Number(form.unitPrice) : null,
        unitType: form.unitType,
      };
      await updateWarehouseProduct(companyId, editItem.id, payload);
      await syncExpiryLots(companyId, "almacen", editItem.id, form.expiryLots, originalExpiryLots);
      setShowForm(false); setEditItem(null); setForm(EMPTY_FORM);
    } catch (e) { setError(logAndGetErrorMessage(e, "Error al guardar producto de almacén:", "Error al guardar el producto.")); }
    setSaving(false);
  }

  const [deleteTarget, setDeleteTarget] = useState(null);   // { p, message }

  // Pide confirmación (ConfirmDialog al final); el borrado real está en doDelete().
  function handleDelete(p) {
    const rows = stockByProduct[p.id] || [];
    const totalQty = rows.reduce((sum, s) => sum + (s.qty || 0), 0);
    if (totalQty > 0) {
      const detalle = rows.filter(s => s.qty > 0).map(s => `${s.qty} en ${s.locationName || "ubicación desconocida"}`).join(", ");
      const valorPerdido = p.unitPrice ? ` (valor aprox.: ${formatMoney(totalQty * p.unitPrice, currencySymbol)})` : "";
      setDeleteTarget({ p, message: `"${p.name}" todavía tiene stock: ${detalle}${valorPerdido}. Si lo eliminas, ese stock desaparece del sistema (no queda como venta ni movimiento). ¿Eliminar de todas formas?` });
    } else {
      setDeleteTarget({ p, message: `¿Eliminar "${p.name}" del catálogo de almacén?` });
    }
  }
  async function doDelete() {
    try { await deleteWarehouseProduct(companyId, deleteTarget.p.id); }
    catch (e) { throw new Error(logAndGetErrorMessage(e, "Error al eliminar producto de almacén:", "No se pudo eliminar el producto.")); }
  }

  async function handleMoveLocation(p, stockRow) {
    if (!moveTarget || moveTarget === stockRow.locationId) return;
    const targetLoc = locations.find(l => l.id === moveTarget);
    setSaving(true); setError("");
    try {
      await addWarehouseMovement(companyId, {
        type: "traslado",
        productId: p.id, productName: p.name, sku: p.sku,
        qty: stockRow.qty,
        fromLocationId: stockRow.locationId, fromLocationName: stockRow.locationName,
        toLocationId: moveTarget, toLocationName: targetLoc?.name || "",
        reason: "Cambio de ubicación (desde Mis Productos)",
        userName,
        packName: p.packName, packQty: p.packQty,
      });
      setMovingLocId(null); setMoveTarget("");
    } catch (e) { setError(logAndGetErrorMessage(e, "Error al mover stock:", "No se pudo mover el stock.")); }
    setSaving(false);
  }

  const filtered = warehouseProducts.filter(p =>
    p.name?.toLowerCase().includes(search.toLowerCase()) || p.sku?.toLowerCase().includes(search.toLowerCase()) || String(p.barcode || "").includes(search.trim())
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 p-3 bg-sky-500/10 border border-sky-500/30 rounded-xl text-xs text-sky-300">
        <Info size={14} className="flex-shrink-0 mt-0.5" />
        <span>
          Los productos nuevos se crean desde <strong>Inventario → Nuevo Producto → destino "📦 Almacén"</strong>, eligiendo su ubicación. Acá puedes editar los que ya existen, agregarles más stock, o revisar dónde está guardado cada uno.
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-36">
          <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por nombre, código o código de barras…"
            className="w-full pl-8 pr-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
        </div>
        {filtered.length > 0 && (() => {
          const allOpen = filtered.every(p => expanded.has(p.id));
          return (
            <button onClick={() => setExpanded(allOpen ? new Set() : new Set(filtered.map(p => p.id)))}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 border border-slate-700 hover:border-slate-600 text-slate-300 text-xs rounded-lg transition-colors">
              {allOpen ? <ChevronsDownUp size={13}/> : <ChevronsUpDown size={13}/>}
              {allOpen ? "Contraer todo" : "Expandir todo"}
            </button>
          );
        })()}
      </div>

      {showForm && editItem && (
        <div className="p-4 bg-slate-800/60 border border-slate-700 rounded-xl space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold text-white">Editar producto</p>
            <button onClick={() => { setShowForm(false); setEditItem(null); }} aria-label="Cerrar" className="text-slate-500 hover:text-slate-300"><X size={15}/></button>
          </div>
          {error && <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-lg">{error}</p>}
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 sm:col-span-1">
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Nombre *</label>
              <input value={form.name} onChange={e => setF("name", e.target.value)} placeholder="Ej: Gaseosa Cola 500ml"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
            </div>
            <div>
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Código</label>
              <input value={form.sku} onChange={e => setF("sku", e.target.value)} placeholder="Opcional"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
            </div>
            <div className="col-span-2">
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Código de barras</label>
              <div className="flex gap-2">
                <input value={form.barcode} onChange={e => setF("barcode", e.target.value)} onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} placeholder="Escribe, escanea o deja vacío para generarlo"
                  className="w-full min-w-0 px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 font-mono placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
                <button type="button" onClick={() => setScanning(true)} title="Escanear con la cámara" aria-label="Escanear código de barras"
                  className="shrink-0 px-3 py-2 bg-slate-700 hover:bg-slate-600 border border-slate-600 text-slate-300 rounded-lg transition-colors">
                  <ScanBarcode size={14}/>
                </button>
              </div>
            </div>
            <div>
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Categoría <span className="normal-case font-normal">(opcional)</span></label>
              <input value={form.category} onChange={e => setF("category", e.target.value)} placeholder="Ej: Bebidas"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
            </div>
            <div>
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Marca <span className="normal-case font-normal">(opcional)</span></label>
              <input value={form.brand} onChange={e => setF("brand", e.target.value)} placeholder="Ej: Coca-Cola"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
            </div>
            {/* ¿Cómo se vende? — "peso" es para granel a balanza (arroz,
                azúcar...): no hay jerarquía Caja→Packs→Unidades, así que se
                simplifica a un precio por Kg. El stock existente NO se
                convierte solo — si ya tenía stock en "Cajas" y cambias a
                Peso, ajústalo después con "Agregar Stock" en Kg. */}
            <div className="col-span-2">
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">¿Cómo se vende?</label>
              <div className="grid grid-cols-2 gap-2">
                {[{ v: "unidad", l: "Por Cajas/Packs" }, { v: "peso", l: "Por Peso (Kg)" }].map(opt => (
                  <button key={opt.v} type="button" onClick={() => setF("unitType", opt.v)}
                    className={`py-2 rounded-lg text-xs font-semibold border transition-colors ${
                      form.unitType === opt.v ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-600"
                    }`}>
                    {opt.l}
                  </button>
                ))}
              </div>
            </div>
            {form.unitType === "peso" ? (
              <div className="col-span-2 sm:col-span-1">
                <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Precio por Kg ({currencySymbol})</label>
                <input type="number" min="0" step="0.01" value={form.unitPrice} onChange={e => setF("unitPrice", e.target.value)} placeholder="0.00"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
              </div>
            ) : (
            <>
            <div>
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Nombre de unidad mayorista *</label>
              <input value={form.packName} onChange={e => setF("packName", e.target.value)} placeholder="Ej: Caja"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
            </div>
            <div className="col-span-2">
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">¿Cómo vienen las unidades adentro de la {form.packName || "Caja"}?</label>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setF("whMode", "packs")}
                  className={`py-2 rounded-lg text-xs font-semibold border transition-colors ${
                    form.whMode === "packs" ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-600"
                  }`}>
                  Con Packs adentro
                </button>
                <button type="button" onClick={() => setF("whMode", "unidades")}
                  className={`py-2 rounded-lg text-xs font-semibold border transition-colors ${
                    form.whMode === "unidades" ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-600"
                  }`}>
                  Solo Unidades sueltas
                </button>
              </div>
            </div>
            {/* Jerarquía de 3 niveles: Caja → Packs → Unidades — mismo
                criterio que "Nuevo Producto"; el total (lo único que usan
                las RPC de almacén) se calcula acá mismo, en vivo. */}
            {form.whMode === "packs" ? (
              <>
                <div>
                  <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">¿Cuántos Packs trae la {form.packName || "Caja"}? *</label>
                  <input type="number" min="1" value={form.packsPerCase} onChange={e => setF("packsPerCase", e.target.value)} placeholder="Ej: 10"
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
                </div>
                <div>
                  <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">¿Cuántas Unidades trae cada Pack? *</label>
                  <input type="number" min="1" value={form.unitsPerPack} onChange={e => setF("unitsPerPack", e.target.value)} placeholder="Ej: 6"
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
                </div>
              </>
            ) : (
              <div className="col-span-2">
                <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">¿Cuántas Unidades trae la {form.packName || "Caja"}? *</label>
                <input type="number" min="1" value={form.unitsPerPack} onChange={e => setF("unitsPerPack", e.target.value)} placeholder="Ej: 24"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
              </div>
            )}
            {form.whMode === "packs" && Number(form.packsPerCase) > 0 && Number(form.unitsPerPack) > 0 && (
              <div className="col-span-2 px-3 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-[11px] text-amber-300">
                📦 1 {form.packName || "Caja"} = {form.packsPerCase} packs × {form.unitsPerPack} und = <strong>{calcUnitsPerCase(form.packsPerCase, form.unitsPerPack)} unidades</strong>
              </div>
            )}
            {form.whMode === "unidades" && Number(form.unitsPerPack) > 0 && (
              <div className="col-span-2 px-3 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-[11px] text-amber-300">
                📦 1 {form.packName || "Caja"} = <strong>{form.unitsPerPack} unidades</strong>
              </div>
            )}
            <div className="col-span-2 sm:col-span-1">
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Precio de cada {form.packName || "Caja"} ({currencySymbol})</label>
              <input type="number" min="0" step="0.01" value={form.unitPrice} onChange={e => setF("unitPrice", e.target.value)} placeholder="0.00"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"/>
            </div>
            </>
            )}
            <div className="col-span-2">
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 block">Descripción</label>
              <p className="text-[10px] text-slate-600 mb-1">Se muestra en Compra/Venta a Proveedor y en el comprobante</p>
              <textarea value={form.description} onChange={e => setF("description", e.target.value)} placeholder="Ej: Presentación de 500ml, vidrio retornable…" rows={2}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors resize-none"/>
            </div>
            <div className="col-span-2">
              <ExpiryLotsEditor
                lots={form.expiryLots}
                onChange={lots => setF("expiryLots", lots)}
                qtyLabel={form.unitType === "peso" ? "Kg" : (form.packName || "Empaques")}
              />
            </div>
          </div>

          {/* Ubicación del stock actual — cambiarla mueve TODO ese stock vía
              un "Traslado" (mismo mecanismo de Registrar Movimiento). Un
              producto puede tener stock en varias ubicaciones a la vez, así
              que se lista una fila por cada una con stock > 0. */}
          {(stockByProduct[editItem.id] || []).filter(s => s.qty > 0).length > 0 && (
            <div className="pt-3 border-t border-slate-700 space-y-2">
              <p className="text-[10px] text-slate-500 uppercase tracking-wider">Ubicación del stock actual</p>
              {(stockByProduct[editItem.id] || []).filter(s => s.qty > 0).map(s => (
                <div key={s.locationId} className="flex items-center gap-2 text-xs bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 flex-wrap">
                  <MapPin size={12} className="text-slate-500 flex-shrink-0" />
                  <span className="text-slate-300 flex-1 min-w-0">{s.locationName || "—"}: <span className="font-mono text-amber-400">{s.qty}</span> {editItem.packName}</span>
                  {movingLocId === s.locationId ? (
                    <>
                      <select value={moveTarget} onChange={e => setMoveTarget(e.target.value)}
                        className="px-2 py-1 bg-slate-800 border border-slate-700 rounded text-[11px] text-slate-200 focus:outline-none focus:border-amber-500">
                        <option value="">Mover a…</option>
                        {locations.filter(l => l.id !== s.locationId).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                      </select>
                      <button onClick={() => handleMoveLocation(editItem, s)} disabled={!moveTarget || saving} aria-label="Confirmar cambio de ubicación"
                        className="text-emerald-400 hover:text-emerald-300 disabled:opacity-30 disabled:cursor-not-allowed"><CheckCircle size={14}/></button>
                      <button onClick={() => { setMovingLocId(null); setMoveTarget(""); }} aria-label="Cancelar" className="text-slate-500 hover:text-slate-300"><X size={14}/></button>
                    </>
                  ) : (
                    <button onClick={() => { setMovingLocId(s.locationId); setMoveTarget(""); }}
                      className="text-sky-400 hover:text-sky-300 text-[11px] font-medium whitespace-nowrap">Cambiar</button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex gap-2">
            <button onClick={() => { setShowForm(false); setEditItem(null); }} className="flex-1 py-2 text-xs border border-slate-700 text-slate-400 rounded-lg hover:border-slate-600 transition-colors">Cancelar</button>
            <button onClick={requestSave} disabled={saving}
              className="flex-1 py-2 text-xs bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold rounded-lg transition-colors flex items-center justify-center gap-1">
              {saving ? <RefreshCw size={12} className="animate-spin"/> : <CheckCircle size={12}/>}
              Guardar cambios
            </button>
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState icon={<Boxes size={28}/>} msg={warehouseProducts.length === 0 ? "Aún no hay productos en el almacén." : "Sin resultados para tu búsqueda."} sub={warehouseProducts.length === 0 ? "Créalos desde Inventario → Nuevo Producto → destino \"📦 Almacén\"." : ""} />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-start">
          {filtered.map(p => {
            const locs = (stockByProduct[p.id] || []).filter(s => s.qty > 0);
            const totalPacks = locs.reduce((s, i) => s + (i.qty || 0), 0);
            const lots = lotsByProduct[p.id] || [];
            const expirySummary = getExpirySummary(lots);
            const isOpen = expanded.has(p.id);
            return (
              <div key={p.id} className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <button type="button" onClick={() => toggleExpanded(p.id)} aria-expanded={isOpen}
                    aria-label={isOpen ? `Contraer ${p.name}` : `Expandir ${p.name}`}
                    className="min-w-0 flex-1 flex items-start gap-1.5 text-left">
                    <ChevronDown size={14} className={`mt-0.5 flex-shrink-0 text-slate-500 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                    <span className="min-w-0 block">
                      <span className="block text-sm font-bold text-white truncate">{p.name}</span>
                      {p.sku && <span className="block text-[10px] font-mono text-slate-500">{p.sku}</span>}
                      {getExpiryLabel(expirySummary) && (
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold border mt-1 ${getExpiryBadgeClass(expirySummary.status)}`}>
                          {getExpiryLabel(expirySummary)}
                        </span>
                      )}
                    </span>
                  </button>
                  <div className="flex gap-1 flex-shrink-0">
                    <button onClick={() => openEdit(p)} aria-label="Editar producto" className="p-1.5 text-slate-500 hover:text-amber-400 hover:bg-slate-700 rounded-lg transition-colors"><Edit3 size={12}/></button>
                    <button onClick={() => handleDelete(p)} aria-label="Eliminar producto" className="p-1.5 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors"><Trash2 size={12}/></button>
                  </div>
                </div>

                {/* Total — siempre visible, también con la tarjeta contraída */}
                <button type="button" onClick={() => toggleExpanded(p.id)} tabIndex={-1}
                  className="w-full flex items-center justify-between border-t border-slate-700/50 pt-2 text-left">
                  <span className="text-[10px] text-slate-500 uppercase tracking-wider">Total</span>
                  <span className="font-mono font-bold text-amber-400">{totalPacks} {p.packName}</span>
                </button>

                {isOpen && (
                  <div className="space-y-2">
                    <p className="text-[11px] text-amber-400/80">
                      📦 {p.unitType === "peso"
                        ? "A granel — Kg"
                        : p.packsPerCase > 1 ? `${p.packName} = ${p.packsPerCase} packs × ${p.unitsPerPack} und = ${p.packQty} und` : `${p.packName} × ${p.packQty} und`}
                      {Number(p.unitPrice) > 0 ? ` · ${formatMoney(p.unitPrice, currencySymbol)} ${p.unitType === "peso" ? "por Kg" : `por ${p.packName}`}` : ""}
                    </p>
                    {p.description && <p className="text-[11px] text-slate-500 line-clamp-2">{p.description}</p>}
                    {canViewFinance && (
                      <div className="border-t border-slate-700/50 pt-2">
                        <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1">
                          Lotes de compra{Number(p.cost) > 0 ? ` · costo promedio ${formatMoney(p.cost, currencySymbol)} / ${p.unitType === "peso" ? "Kg" : p.packName}` : ""}
                        </p>
                        <CostLotsList companyId={companyId} catalog="almacen" productId={p.id} refreshKey={totalPacks}
                          unitLabel={p.unitType === "peso" ? "kg" : p.packName} currencySymbol={currencySymbol} />
                      </div>
                    )}
                    {p.barcode && (
                      <div className="border-t border-slate-700/50 pt-2">
                        <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1 flex items-center gap-1"><ScanBarcode size={10} className="text-amber-400"/>Código de barras</p>
                        <BarcodeDisplay value={p.barcode} showDownload productName={p.name} height={60} />
                      </div>
                    )}
                    {lots.length > 0 && (
                      <p className="text-[10px] text-slate-500 font-mono">
                        {lots.length === 1
                          ? <>Caduca: {new Date(`${lots[0].expiryDate}T12:00:00`).toLocaleDateString("es-PE")}</>
                          : <>{lots.length} lotes — el más próximo: {new Date(`${expirySummary.nearest.expiryDate}T12:00:00`).toLocaleDateString("es-PE")}</>}
                      </p>
                    )}

                    {/* Ubicación, nombre y cantidad por ubicación */}
                    <div className="border-t border-slate-700/50 pt-2 space-y-1 max-h-24 overflow-y-auto pr-1 overscroll-contain [scrollbar-width:thin] [scrollbar-color:#475569_transparent]">
                      {locs.length === 0 ? (
                        <p className="text-[11px] text-slate-600 italic">Sin stock en ninguna ubicación</p>
                      ) : locs.map(l => (
                        <div key={l.id} className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-400 flex items-center gap-1"><MapPin size={10} className="text-amber-400"/>{l.locationName}</span>
                          <span className="font-mono font-bold text-amber-400">{l.qty} {p.packName}</span>
                        </div>
                      ))}
                    </div>

                    <button onClick={() => setStockFor(p)}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 text-[11px] font-semibold text-emerald-400 border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 rounded-lg transition-colors">
                      <Plus size={11}/> Agregar Stock
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {scanning && (
        <BarcodeScanner
          onDetected={code => { setF("barcode", code); setScanning(false); }}
          onClose={() => setScanning(false)}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Eliminar producto"
        message={deleteTarget?.message || ""}
        confirmLabel="Sí, eliminar"
        loadingLabel="Eliminando…"
        destructive
        onConfirm={doDelete}
        onClose={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={confirmName !== null}
        title="Guardar cambios"
        message={`¿Guardar los cambios de "${confirmName}"?`}
        confirmLabel="Sí, guardar"
        onConfirm={handleSave}
        onClose={() => setConfirmName(null)}
      />

      {stockFor && (
        <AddStockModal product={stockFor} locations={locations} companyId={companyId} userName={userName} onClose={() => setStockFor(null)} />
      )}
    </div>
  );
}