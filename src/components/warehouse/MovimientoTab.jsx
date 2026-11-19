// ─────────────────────────────────────────────────────────────────────────────
// src/components/warehouse/MovimientoTab.jsx
// Pestaña "🔁 Registrar Movimiento". Solo quedan dos tipos: Traslado (mover
// entre ubicaciones del almacén) y Enviar a Tienda (descontar del almacén y
// sumar a un producto de tienda). El ingreso de stock nuevo al almacén ya NO
// se hace aquí — se hace desde "Mis Productos" (al crear el producto o con
// el botón "Agregar Stock"). Extraído de WarehouseModule.jsx al separar el
// monolito por componentes.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useRef } from "react";
import {
  Warehouse, X, Package, Search, RefreshCw, CheckCircle, AlertTriangle, Store, MapPin, Calendar, ScanBarcode,
} from "lucide-react";
import { addWarehouseMovement, sendWarehouseToInventory, addProduct } from "../../services/firestoreService";
import { generateBarcode } from "../../lib/barcode";
import QuickStoreProductModal from "./QuickStoreProductModal";
import { useAuth } from "../../contexts/AuthContext";
import { logAndGetErrorMessage } from "../../utils/errors";
import { TYPE_CFG, SELECTABLE_MOVEMENT_TYPES } from "./constants";
import { calcUnitsFromPacks } from "../../utils/packaging";
import { groupLotsByProduct, getExpiryStatus, getExpiryBadgeClass } from "../../utils/expiry";
import { useDropdownPlacement } from "../../hooks/useDropdownPlacement";
import ConfirmDialog from "../shared/ConfirmDialog";
import { BarcodeScanner } from "../BarcodeUI";

// Coincidencia EXACTA por código: código de barras o SKU (nunca con valores vacíos/null).
const norm = v => String(v ?? "").trim();
const sameCode = (a, b) => norm(a) !== "" && norm(a).toLowerCase() === norm(b).toLowerCase();
const matchWarehouseCode = (p, code) => sameCode(p.barcode, code) || sameCode(p.sku, code);
// En tienda el código puede estar en el producto o en cualquiera de sus presentaciones (Pack, Caja…).
const matchStoreCode = (p, code) =>
  matchWarehouseCode(p, code) || (p.presentations || []).some(x => sameCode(x?.barcode, code));

export default function MovimientoTab({ locations, warehouseProducts, storeProducts, companyId, userName, stockByProduct, expiryLots = [], canCreateProduct = false }) {
  const { companyCurrency } = useAuth();
  const EMPTY = {
    type: "traslado", productSearch: "", product: null,
    qty: "", reason: "", fromLocationId: "", toLocationId: "",
    // Destino en "Enviar a Tienda" — producto de la TIENDA que recibe el stock
    storeProductSearch: "", storeProduct: null,
  };
  const [form,    setForm]    = useState(EMPTY);
  const [saving,  setSaving]  = useState(false);
  const [success, setSuccess] = useState(false);
  const [error,   setError]   = useState("");
  const [scanTarget, setScanTarget]   = useState(null);   // "product" | "store" | null (cámara abierta)
  const [codeNotice, setCodeNotice]   = useState("");     // aviso "código sin producto"
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);       // modal "Crear producto en Tienda"

  const isEnvio = form.type === "envio_inventario";
  const packName = form.product?.packName || "empaque";
  const packQty  = Number(form.product?.packQty) || 1;

  // Buscador de producto — SIEMPRE contra el catálogo propio del almacén,
  // nunca contra el catálogo de la tienda.
  const filtered = form.productSearch && !form.product
    ? warehouseProducts.filter(p => { const q = form.productSearch.toLowerCase(); return p.name?.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q) || (p.barcode && String(p.barcode).toLowerCase().includes(q)); })
    : [];
  const productAnchorRef = useRef(null);
  const productDropdown = useDropdownPlacement(productAnchorRef, filtered.length > 0 && !form.product);

  // Buscador del producto de TIENDA destino — solo aplica en "Enviar a Tienda"
  const storeFiltered = isEnvio && form.storeProductSearch && !form.storeProduct
    ? storeProducts.filter(p => { const q = form.storeProductSearch.toLowerCase(); return p.name?.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q) || (p.barcode && String(p.barcode).toLowerCase().includes(q)) || (p.presentations || []).some(x => x?.barcode && String(x.barcode).toLowerCase().includes(q)); })
    : [];
  const storeAnchorRef = useRef(null);
  const storeDropdown = useDropdownPlacement(storeAnchorRef, storeFiltered.length > 0 && !form.storeProduct);

  // El almacén siempre se mueve en EMPAQUES completos (cajas). "qty" es la
  // cantidad de empaques que se descuentan del origen. En "Enviar a Tienda"
  // eso se convierte a unidades reales para sumarlas al stock de la tienda,
  // ya que la tienda vende por unidad.
  const packCount = Number(form.qty) || 0;
  const unitQty   = calcUnitsFromPacks(packCount, packQty);

  const fromStock = form.product && form.fromLocationId
    ? (stockByProduct[form.product.id] || []).find(s => s.locationId === form.fromLocationId)
    : null;

  // Lotes de caducidad del catálogo "almacen" (mismo helper que usa
  // ProductosTab.jsx, así los dos lados de Almacén leen la misma fuente).
  const lotsByProduct = groupLotsByProduct(expiryLots, "almacen");
  const productLots = form.product
    ? [...(lotsByProduct[form.product.id] || [])].sort(
        (a, b) => new Date(`${a.expiryDate}T12:00:00`) - new Date(`${b.expiryDate}T12:00:00`)
      )
    : [];

  // Desglose de stock del producto seleccionado en TODAS las ubicaciones —
  // antes solo se veía el stock de la ubicación de origen ya elegida; esto
  // deja comparar antes de decidir de dónde sacar la mercadería.
  const productStockByLocation = form.product
    ? (stockByProduct[form.product.id] || [])
        .filter(s => (s.qty || 0) > 0)
        .map(s => ({ ...s, locationName: locations.find(l => l.id === s.locationId)?.name || "—" }))
        .sort((a, b) => b.qty - a.qty)
    : [];
  const productTotalStock = productStockByLocation.reduce((sum, s) => sum + (s.qty || 0), 0);

  function setF(key, val) { setForm(f => ({ ...f, [key]: val })); }

  // Selecciona un producto de almacén. En "Enviar a Tienda" intenta emparejar solo el
  // producto de tienda: primero por código (barcode del almacén = barcode/presentación
  // de la tienda) y, si no hay, por nombre idéntico.
  function pickWarehouseProduct(p) {
    setCodeNotice("");
    setForm(f => {
      const next = { ...f, product: p, productSearch: p.name };
      if (f.type === "envio_inventario") {
        const byCode = p.barcode ? storeProducts.find(sp => matchStoreCode(sp, p.barcode)) : null;
        const byName = storeProducts.find(sp => sp.name?.trim().toLowerCase() === p.name?.trim().toLowerCase());
        const hit = byCode || byName || null;
        next.storeProduct = hit;
        next.storeProductSearch = hit ? hit.name : p.name;
      }
      return next;
    });
  }
  // Crea el producto de tienda desde el modal (stock 0; el envío suma stock y costo) y lo deja seleccionado.
  async function createStoreProduct({ name, sku, price, minStock }) {
    const wp = form.product;
    const isPeso = wp?.unitType === "peso";
    const barcode = String(wp?.barcode || "").trim() || generateBarcode();
    let id;
    try {
      id = await addProduct(companyId, {
        name, sku, description: wp?.description || "",
        category: wp?.category || null, brand: wp?.brand || null,
        price, cost: 0, stock: 0, minStock, packQty: null,
        barcode, unitType: isPeso ? "peso" : "unidad", status: "Agotado",
        presentations: [{ id: `pres_${Date.now()}`, name: isPeso ? "Kg" : "Unidad", multiplier: 1, price, barcode }],
      });
    } catch (e) {
      throw new Error(logAndGetErrorMessage(e, "Error al crear producto de tienda desde Enviar a Tienda:", "No se pudo crear el producto en la tienda."));
    }
    const created = { id, name, sku, stock: 0, price, cost: 0, unitType: isPeso ? "peso" : "unidad", barcode, presentations: [] };
    setForm(f => ({ ...f, storeProduct: created, storeProductSearch: name }));
    setQuickOpen(false);
  }
  function pickStoreProduct(p) { setCodeNotice(""); setForm(f => ({ ...f, storeProduct: p, storeProductSearch: p.name })); }

  // Código completo (lector USB: escribe el código y pulsa Enter, o cámara).
  function resolveWarehouseCode(raw) {
    const code = norm(raw);
    if (!code) return;
    const hit = warehouseProducts.find(p => matchWarehouseCode(p, code));
    if (hit) pickWarehouseProduct(hit);
    else setCodeNotice(`No hay ningún producto de almacén con el código "${code}".`);
  }
  function resolveStoreCode(raw) {
    const code = norm(raw);
    if (!code) return;
    const hit = storeProducts.find(p => matchStoreCode(p, code));
    if (hit) pickStoreProduct(hit);
    else setCodeNotice(`No hay ningún producto de tienda con el código "${code}".`);
  }
  function onCameraCode(code) {
    const target = scanTarget;
    setScanTarget(null);
    if (target === "store") resolveStoreCode(code); else resolveWarehouseCode(code);
  }

  // Validación (sin tocar el servidor). Si todo está bien se pide confirmación.
  function handleSubmit() {
    setError("");
    if (!form.product) return setError("Selecciona un producto de almacén.");
    if (!packCount || packCount <= 0) return setError(`Ingresa la cantidad de ${packName} a mover.`);
    if (!form.fromLocationId) return setError("Selecciona la ubicación de origen.");
    if (form.type === "traslado" && !form.toLocationId) return setError("Selecciona la ubicación de destino.");
    if (form.type === "traslado" && form.fromLocationId === form.toLocationId) return setError("Origen y destino deben ser distintos.");
    if (fromStock && packCount > fromStock.qty) return setError(`Solo hay ${fromStock.qty} ${packName} disponibles en esa ubicación.`);
    if (isEnvio && !form.storeProduct) return setError("Selecciona a qué producto de la tienda se envía.");
    setConfirmOpen(true);
  }

  const fromLocName = locations.find(l => l.id === form.fromLocationId)?.name || "";
  const toLocName   = locations.find(l => l.id === form.toLocationId)?.name || "";
  const confirmMessage = !form.product ? "" : isEnvio
    ? `¿Enviar ${packCount} ${packName} de "${form.product.name}" desde ${fromLocName} a la tienda (${form.storeProduct?.name}, +${unitQty} ${form.product.unitType === "peso" ? "Kg" : "und"})?`
    : `¿Trasladar ${packCount} ${packName} de "${form.product.name}" desde ${fromLocName} hacia ${toLocName}?`;

  // Registro real. Si falla LANZA un mensaje amigable: el ConfirmDialog lo muestra y no se cierra.
  async function doRegister() {
    const fromLoc = locations.find(l => l.id === form.fromLocationId);
    const toLoc   = locations.find(l => l.id === form.toLocationId);
    setSaving(true);
    try {
      if (isEnvio) {
        await sendWarehouseToInventory(companyId, {
          warehouseProductId:   form.product.id,
          warehouseProductName: form.product.name,
          sku:                  form.product.sku || "",
          locationId:           form.fromLocationId,
          locationName:         fromLoc?.name || "",
          packCount, packName,
          unitQty,
          storeProductId:       form.storeProduct.id,
          storeProductName:     form.storeProduct.name,
          reason:               form.reason,
          userName,
        });
      } else {
        await addWarehouseMovement(companyId, {
          type:             "traslado",
          productId:        form.product.id,
          productName:      form.product.name,
          sku:              form.product.sku || "",
          qty:              packCount,
          fromLocationId:   form.fromLocationId,
          fromLocationName: fromLoc?.name || null,
          toLocationId:     form.toLocationId,
          toLocationName:   toLoc?.name   || null,
          reason:           form.reason,
          userName,
          packName: form.product.packName, packQty: form.product.packQty,
        });
      }
    } catch (e) {
      throw new Error(logAndGetErrorMessage(e, "Error al registrar movimiento de almacén:", "Error al registrar el movimiento."));
    } finally {
      setSaving(false);
    }
    setSuccess(true);
    setTimeout(() => { setSuccess(false); setForm(EMPTY); }, 2500);
  }

  const typeInfo = TYPE_CFG[form.type];

  return (
    <div className="max-w-5xl grid lg:grid-cols-5 gap-5 items-start">
      <div className="lg:col-span-3 bg-slate-800/60 border border-slate-700/50 rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Warehouse size={15} className="text-amber-400" /> Registrar Movimiento de Almacén
        </h3>

        {success && (
          <div className="flex items-center gap-2 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-sm text-emerald-400">
            <CheckCircle size={16} /> ¡Movimiento registrado!
          </div>
        )}
        {error && (
          <div className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-400">
            <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{error}
          </div>
        )}

        {!success && (<>
          {/* Tipo */}
          <div>
            <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block">Tipo de movimiento</label>
            <div className="grid grid-cols-2 gap-2">
              {SELECTABLE_MOVEMENT_TYPES.map(t => (
                <button key={t.id} onClick={() => setF("type", t.id)}
                  className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold rounded-xl border transition-all ${form.type === t.id ? `${t.bg} ${t.color}` : "border-slate-700 text-slate-500 hover:border-slate-600"}`}>
                  {t.icon}{t.label}
                </button>
              ))}
            </div>
            {isEnvio && (
              <p className="text-[11px] text-amber-400/80 mt-1.5">Descuenta del almacén y suma stock a un producto que ya existe en la tienda.</p>
            )}
          </div>

          {/* Producto — SIEMPRE del catálogo propio de almacén */}
          <div>
            <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block">Producto de almacén *</label>
            <div className="relative" ref={productAnchorRef}>
              <div className="flex gap-2">
                <input value={form.productSearch}
                  onChange={e => { setCodeNotice(""); setForm(f => ({ ...f, productSearch: e.target.value, product: null })); }}
                  onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (!form.product) resolveWarehouseCode(form.productSearch); } }}
                  placeholder="Buscar por nombre, SKU o escanear…"
                  className="flex-1 min-w-0 px-3 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                <button type="button" onClick={() => setScanTarget("product")}
                  aria-label="Escanear código de barras del producto de almacén"
                  className="px-3 bg-slate-900 border border-slate-700 rounded-lg text-amber-400 hover:border-amber-500 transition-colors">
                  <ScanBarcode size={16} />
                </button>
              </div>
              {codeNotice && codeNotice.includes("almacén") && (
                <p className="text-[11px] text-amber-400 mt-1.5 flex items-center gap-1"><AlertTriangle size={11} />{codeNotice}</p>
              )}
              {form.product && (
                <div className="mt-2 p-2 bg-amber-500/10 border border-amber-500/30 rounded-lg flex items-center gap-2">
                  <Package size={13} className="text-amber-400 flex-shrink-0" />
                  <span className="text-sm text-amber-400 font-medium truncate">{form.product.name}</span>
                  <span className="text-xs font-mono text-slate-500 ml-1">{form.product.sku}</span>
                  <button onClick={() => { setF("product", null); setF("productSearch", ""); }} aria-label="Quitar producto seleccionado" className="ml-auto"><X size={13} className="text-slate-500" /></button>
                </div>
              )}
              {form.product?.description && (
                <p className="text-[11px] text-slate-500 mt-1">{form.product.description}</p>
              )}
              {filtered.length > 0 && !form.product && (
                <div
                  className={`absolute z-20 w-full bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-y-auto ${productDropdown.openUp ? "bottom-full mb-1" : "mt-1"}`}
                  style={{ maxHeight: productDropdown.maxHeight }}
                >
                  {filtered.slice(0, 6).map(p => {
                    const totalQty = (stockByProduct[p.id] || []).reduce((s, i) => s + (i.qty || 0), 0);
                    return (
                      <button key={p.id} onClick={() => pickWarehouseProduct(p)}
                        className="w-full text-left px-3 py-2.5 hover:bg-slate-700 flex items-center justify-between gap-2 border-b border-slate-700/50 last:border-0">
                        <div className="min-w-0">
                          <p className="text-sm text-slate-200">{p.name}</p>
                          <p className="text-xs font-mono text-slate-500">{`${p.sku || ""}${p.barcode ? ` · ${p.barcode}` : ""}`}</p>
                          {p.description && <p className="text-[11px] text-slate-500 truncate">{p.description}</p>}
                        </div>
                    <span className="text-xs font-mono text-amber-400 flex-shrink-0">Stock: {totalQty} {p.packName}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {form.productSearch && !form.product && filtered.length === 0 && (
                <p className="text-[11px] text-slate-500 mt-1.5">Sin resultados. Crea el producto primero en "Mis Productos".</p>
              )}
            </div>
          </div>

          {/* Ubicación origen — ambos tipos restantes salen de una ubicación */}
          <div>
            <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block">Ubicación origen *</label>
            <select value={form.fromLocationId} onChange={e => setF("fromLocationId", e.target.value)}
              className="w-full px-3 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors">
              <option value="">Seleccionar…</option>
              {locations.map(l => <option key={l.id} value={l.id}>{l.name}{l.code ? ` (${l.code})` : ""}</option>)}
            </select>
            {fromStock && <p className="text-xs text-slate-500 mt-1">Disponible: <span className="font-mono text-amber-400 font-bold">{fromStock.qty} {packName}</span></p>}
          </div>

          {/* Ubicación destino — solo Traslado */}
          {form.type === "traslado" && (
            <div>
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block">Ubicación destino *</label>
              <select value={form.toLocationId} onChange={e => setF("toLocationId", e.target.value)}
                className="w-full px-3 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors">
                <option value="">Seleccionar…</option>
                {locations.filter(l => l.id !== form.fromLocationId).map(l => <option key={l.id} value={l.id}>{l.name}{l.code ? ` (${l.code})` : ""}</option>)}
              </select>
            </div>
          )}

          {/* Producto de TIENDA destino — solo en "Enviar a Tienda" */}
          {isEnvio && (
            <div>
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block flex items-center gap-1.5">
                <Store size={11} className="text-amber-400" /> ¿A qué producto de la tienda se suma? *
              </label>
              <div className="relative" ref={storeAnchorRef}>
                <div className="flex gap-2">
                  <input value={form.storeProductSearch}
                    onChange={e => { setCodeNotice(""); setForm(f => ({ ...f, storeProductSearch: e.target.value, storeProduct: null })); }}
                    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (!form.storeProduct) resolveStoreCode(form.storeProductSearch); } }}
                    placeholder="Producto de tienda: nombre, SKU o código…"
                    className="flex-1 min-w-0 px-3 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                  <button type="button" onClick={() => setScanTarget("store")}
                    aria-label="Escanear código de barras del producto de tienda"
                    className="px-3 bg-slate-900 border border-slate-700 rounded-lg text-amber-400 hover:border-amber-500 transition-colors">
                    <ScanBarcode size={16} />
                  </button>
                </div>
                {codeNotice && codeNotice.includes("tienda") && (
                  <p className="text-[11px] text-amber-400 mt-1.5 flex items-center gap-1"><AlertTriangle size={11} />{codeNotice}</p>
                )}
                {form.storeProduct && (
                  <div className="mt-2 space-y-1">
                    <div className="p-2 bg-sky-500/10 border border-sky-500/30 rounded-lg flex items-center gap-2">
                      <Store size={13} className="text-sky-400 flex-shrink-0" />
                      <span className="text-sm text-sky-300 font-medium truncate">{form.storeProduct.name}</span>
                      <span className="text-xs font-mono text-slate-500 ml-1">{form.storeProduct.sku}</span>
                      <span className="text-xs font-mono text-slate-500 ml-auto">Stock tienda: {form.storeProduct.stock ?? 0}</span>
                      <button onClick={() => { setF("storeProduct", null); setF("storeProductSearch", ""); }} aria-label="Quitar producto seleccionado"><X size={13} className="text-slate-500" /></button>
                    </div>
                    {form.storeProduct.description && <p className="text-[11px] text-slate-500 mt-1">{form.storeProduct.description}</p>}
                    {form.storeProduct.name?.trim().toLowerCase() !== form.product?.name?.trim().toLowerCase() && (
                      <p className="text-[11px] text-amber-400 flex items-center gap-1"><AlertTriangle size={11}/> El nombre no coincide exactamente con "{form.product?.name}". Verifica que sea el producto correcto.</p>
                    )}
                    {form.product?.unitType === "peso" && form.storeProduct.unitType !== "peso" && (
                      <p className="text-[11px] text-red-400 flex items-center gap-1"><AlertTriangle size={11}/> "{form.product.name}" es por Peso (Kg) en Almacén, pero "{form.storeProduct.name}" en Tienda es por Unidad. Los Kg se sumarían como si fueran unidades — edítalo en Inventario para que también sea "Por Peso" antes de enviar.</p>
                    )}
                  </div>
                )}
                {storeFiltered.length > 0 && !form.storeProduct && (
                  <div
                    className={`absolute z-20 w-full bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-y-auto ${storeDropdown.openUp ? "bottom-full mb-1" : "mt-1"}`}
                    style={{ maxHeight: storeDropdown.maxHeight }}
                  >
                    {storeFiltered.slice(0, 6).map(p => {
                      const isMatch = p.name?.trim().toLowerCase() === form.product?.name?.trim().toLowerCase();
                      return (
                        <button key={p.id} onClick={() => pickStoreProduct(p)}
                          className={`w-full text-left px-3 py-2.5 hover:bg-slate-700 flex items-center justify-between gap-2 border-b border-slate-700/50 last:border-0 ${isMatch ? "bg-emerald-500/10" : ""}`}>
                          <div>
                            <p className="text-sm text-slate-200">{p.name} {isMatch && <span className="text-emerald-400 text-[10px]">✓ coincide</span>}</p>
                            <p className="text-xs font-mono text-slate-500">{p.sku}</p>
                          </div>
                          <span className="text-xs font-mono text-sky-400 flex-shrink-0">Stock: {p.stock ?? 0}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {form.storeProductSearch && !form.storeProduct && storeFiltered.length === 0 && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <p className="text-[11px] text-slate-500">Sin resultados. {canCreateProduct ? "Puedes crearlo sin salir de esta pantalla." : "El producto debe existir primero en Inventario (no tienes permiso para crear productos)."}</p>
                    {canCreateProduct && form.product && (
                      <button type="button" onClick={() => setQuickOpen(true)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25">
                        + Crear producto en Tienda
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Cantidad — normalmente en empaques (cajas), tanto para Traslado
              como para Enviar a Tienda (se convierte a unidades reales para
              la tienda, ver preview abajo). Productos por Peso (Kg a
              granel, ver 0021_unit_type_peso.sql): no hay "empaques", la
              cantidad ES directamente el peso — admite decimales. */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[10px] text-amber-400 font-semibold uppercase tracking-wider mb-1 block">
                {form.product?.unitType === "peso" ? "Cantidad (Kg) *" : `Cantidad de ${packName} ${form.product ? `(${packQty} und c/u)` : ""} *`}
              </label>
              {form.product?.unitType !== "peso" && form.product?.packsPerCase > 1 && (
                <p className="text-[10px] text-slate-500 mb-1">1 {packName} = {form.product.packsPerCase} packs × {form.product.unitsPerPack} und</p>
              )}
              <input type="number" min={form.product?.unitType === "peso" ? "0.001" : "1"} step={form.product?.unitType === "peso" ? "0.001" : "1"}
                value={form.qty} onChange={e => setF("qty", e.target.value)} placeholder={form.product?.unitType === "peso" ? "Ej: 12.500" : "Ej: 3"}
                className="w-full px-3 py-2.5 bg-slate-900 border border-amber-500/30 rounded-lg text-sm text-amber-300 font-mono placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors" />
            </div>
            <div>
              <label className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 block">Motivo</label>
              <input value={form.reason} onChange={e => setF("reason", e.target.value)} placeholder={isEnvio ? "Ej: Reposición semanal de tienda" : "Ej: Reordenar almacén"}
                className="w-full px-3 py-2.5 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
            </div>
          </div>

          {/* Preview de conversión caja → unidades en "Enviar a Tienda" —
              si la caja tiene el desglose Packs/Unidades guardado, se
              muestra completo (ej. 2 Cajas = 20 packs × 6 und = 120 und).
              Por Peso: no hay conversión real (1 Kg de almacén = 1 Kg en la
              tienda), así que se muestra un texto simple en vez de la
              fórmula "× 1 und" que se leería rara para kilos. */}
          {isEnvio && packCount > 0 && (
            <div className="flex items-center gap-2 px-3 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-300">
              <span>📦</span>
              {form.product?.unitType === "peso" ? (
                <span>Se suman <strong className="text-amber-400">{unitQty}</strong> Kg al stock de la tienda.</span>
              ) : (
                <span>
                  <strong>{packCount}</strong> {packName}
                  {form.product?.packsPerCase > 1 && <> = <strong>{packCount * form.product.packsPerCase}</strong> packs × <strong>{form.product.unitsPerPack}</strong> und</>}
                  {" "}× <strong>{packQty}</strong> und = se suman <strong className="text-amber-400">{unitQty}</strong> unidades al stock de la tienda
                </span>
              )}
            </div>
          )}

          {isEnvio && packCount > 0 && (
            <p className="text-[11px] text-slate-500 -mt-2">El costo unitario del lote que sale de almacén (costo del empaque ÷ unidades por empaque) pasa a la tienda como un lote propio.</p>
          )}

          <button onClick={handleSubmit}
            disabled={saving || !form.product || (isEnvio && !form.storeProduct) || packCount <= 0}
            className={`w-full py-3 font-bold text-sm rounded-xl transition-all flex items-center justify-center gap-2 ${saving ? "bg-slate-700 text-slate-500" : `${typeInfo.bg} ${typeInfo.color} border hover:opacity-90`}`}>
            {saving ? <RefreshCw size={15} className="animate-spin" /> : typeInfo.icon}
            Registrar {typeInfo.label}
          </button>
        </>)}
      </div>

      {/* Panel de detalle del producto elegido — antes solo se veía el stock
          de la ubicación de origen ya seleccionada (fromStock); esto muestra
          el desglose completo por ubicación (para comparar antes de elegir
          de dónde sacar mercadería) y los lotes de caducidad del producto,
          para poder priorizar mover primero lo que vence antes. */}
      <div className="lg:col-span-2 bg-slate-800/60 border border-slate-700/50 rounded-xl p-5 space-y-4 lg:sticky lg:top-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Package size={15} className="text-amber-400" /> Detalle del Producto
        </h3>

        {!form.product ? (
          <p className="text-xs text-slate-500">Selecciona un producto de almacén para ver su stock por ubicación y lotes de caducidad.</p>
        ) : (
          <>
            <div>
              <p className="text-sm font-semibold text-slate-200">{form.product.name}</p>
              <p className="text-xs font-mono text-slate-500">{form.product.sku}</p>
              {form.product.description && <p className="text-xs text-slate-500 mt-1">{form.product.description}</p>}
            </div>

            <div className="flex items-center justify-between px-3 py-2 bg-slate-900/60 border border-slate-700/50 rounded-lg">
              <span className="text-xs text-slate-400">Stock total (todas las ubicaciones)</span>
              <span className="text-sm font-bold font-mono text-amber-400">{productTotalStock} {packName}</span>
            </div>

            <div>
              <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <MapPin size={11} /> Stock por ubicación
              </p>
              {productStockByLocation.length === 0 ? (
                <p className="text-xs text-slate-600">Sin stock en ninguna ubicación.</p>
              ) : (
                <div className="space-y-1">
                  {productStockByLocation.map(s => (
                    <div key={s.locationId}
                      className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs ${s.locationId === form.fromLocationId ? "bg-amber-500/10 border border-amber-500/30 text-amber-300" : "bg-slate-900/40 text-slate-400"}`}>
                      <span className="truncate">{s.locationName}</span>
                      <span className="font-mono flex-shrink-0">{s.qty} {packName}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Calendar size={11} /> Lotes de caducidad
              </p>
              {productLots.length === 0 ? (
                <p className="text-xs text-slate-600">Sin lotes de caducidad registrados para este producto.</p>
              ) : (
                <div className="space-y-1.5">
                  {productLots.map(lot => {
                    const { status } = getExpiryStatus(lot.expiryDate);
                    return (
                      <div key={lot.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-900/40 rounded-lg text-xs">
                        <div className="min-w-0">
                          <p className="font-mono text-slate-300">{new Date(`${lot.expiryDate}T12:00:00`).toLocaleDateString("es-PE")}</p>
                          {lot.note && <p className="text-[10px] text-slate-500 truncate">{lot.note}</p>}
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <span className="text-slate-500 font-mono">{lot.qty} {packName}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${getExpiryBadgeClass(status)}`}>
                            {status === "expired" ? "Vencido" : status === "soon" ? "Por vencer" : "Vigente"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {quickOpen && form.product && (
        <QuickStoreProductModal whProduct={form.product} currencySymbol={companyCurrency?.currencySymbol || "S/"}
          onCreate={createStoreProduct} onClose={() => setQuickOpen(false)} />
      )}

      {scanTarget && <BarcodeScanner onDetected={onCameraCode} onClose={() => setScanTarget(null)} />}

      <ConfirmDialog
        open={confirmOpen}
        title={isEnvio ? "Confirmar envío a tienda" : "Confirmar traslado"}
        message={confirmMessage}
        confirmLabel={isEnvio ? "Sí, enviar" : "Sí, trasladar"}
        onConfirm={doRegister}
        onClose={() => setConfirmOpen(false)}
      />
    </div>
  );
}
