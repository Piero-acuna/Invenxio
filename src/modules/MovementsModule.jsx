// ─────────────────────────────────────────────────────────────────────────────
// src/modules/MovementsModule.jsx
// Módulo 2 — Movimientos: punto de venta (POS) con carrito, escaneo de
// código de barras, emisión de comprobante PDF, e Historial general.
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import {
  Search, Plus, ShoppingCart, Package, AlertTriangle, CheckCircle,
  Minus, Trash2, Zap, Clock, BookOpen, Loader2, ScanBarcode,
} from "lucide-react";
import { recordSale, getSaleTransactions, getNextInvoiceNumber } from "../services/dataService";
import { emitReceiptDocument } from "../utils/emitReceiptDocument";
import { buildSaleReceipt, round2 } from "../utils/saleReceipt";
import { logAndGetErrorMessage } from "../utils/errors";
import { useCollection } from "../hooks/useCollection";
import { StatusBadge, Spinner } from "../components/shared/StatusUI";
import TransactionHistory from "../components/TransactionHistory";
import { BarcodeScanner } from "../components/BarcodeUI";
import { useAuth } from "../contexts/AuthContext";
import { formatMoney } from "../utils/currency";
import { getSellablePresentations, findPresentationByCode } from "../utils/packaging";
import { groupLotsByProduct, getExpiryStatus, getExpiryBadgeClass } from "../utils/expiry";
import { planFor } from "../config/plans";
import { logError } from "../utils/logger";
import { SunatOptions, SunatResult } from "../components/SunatEmitBox";
import { emitEinvoice, openEinvoicePdf, getEinvoiceStatus } from "../services/sunat";

// ══════════════════════════════════════════════════════════════════════════════
// MODULE 2 — MOVEMENTS
// ══════════════════════════════════════════════════════════════════════════════
const MovementsModule = ({
  companyId, userName, canPurchase, canSell, canViewFinance, billing,
  products, loadingProducts: loadingP, warehouseMovements, supplierSales, expiryLots = [], plan = null,
}) => {
  const { companyCurrency } = useAuth();
  // Plan Básico: sin avisos de vencimiento (las fechas se siguen mostrando como dato).
  const smartAlerts = (plan || planFor()).smartAlerts;
  const currencySymbol = companyCurrency.currencySymbol;
  // "products", "warehouseMovements" y "supplierSales" YA NO se suscriben
  // acá — llegan como prop desde InventorySystem.jsx (compartidas también
  // con Dashboard/Inventario/Almacén/Proveedores), en vez de que este
  // módulo abra 3 suscripciones independientes a exactamente los mismos
  // datos.
  // "transactions" sí se queda con su propia suscripción acá, aparte —
  // limit=500 porque solo alimenta la lista/gráfico de "reciente" del
  // Historial (TransactionHistory.jsx agrupa por período — últimos N días/
  // semanas), nunca un total histórico completo, así que no hace falta
  // descargar la tabla entera cada vez.
  // OJO: DashboardModule.jsx SÍ necesita el histórico COMPLETO de
  // "transactions" para su ranking de "más vendidos" (histórico, todas las
  // ventas) — por eso su propio useCollection("transactions") se dejó
  // deliberadamente SIN límite y por separado; no se puede compartir una
  // sola copia entre los dos sin romper a uno de los dos.
  const [transactions, loadingT] = useCollection(companyId, "transactions", "createdAt", 500);

  // BUG QUE ESTO CORRIGE: los ajustes MANUALES de stock (botón "+/-" en la
  // ficha de un producto en Inventario — mercadería dañada/vencida/perdida,
  // o una corrección de conteo) se guardan en `product_history`, no en
  // `transactions` — así que nunca aparecían en "Historial general" ni se
  // contaban en "Total Egresos" (ver TransactionHistory.jsx). `product_history`
  // solo guarda `product_id` (no el nombre ni el costo del producto), así
  // que acá se resuelve contra `products` (ya cargado arriba) antes de
  // pasarlo al Historial.
  const [productHistory, loadingPH] = useCollection(companyId, "productHistory", "createdAt", 500);
  const productAdjustments = useMemo(() => {
    const byId = {};
    products.forEach(p => { byId[p.id] = p; });
    return productHistory
      .filter(h => h.action === "Ajuste +" || h.action === "Ajuste -")
      .map(h => {
        const prod = byId[h.productId];
        return {
          ...h,
          productName: prod?.name || "Producto eliminado",
          sku: prod?.sku || "",
          // Costo ACTUAL del producto × cantidad — es una aproximación (no
          // se guarda el costo histórico exacto de cada ajuste), pero es lo
          // más cercano disponible para reflejar el valor de la merma.
          amount: h.action === "Ajuste -" ? Number(h.qty || 0) * Number(prod?.cost || 0) : null,
        };
      });
  }, [productHistory, products]);

  const innerTabs = [
    canSell     && { id: "sale",     label: "🛒 Registrar Venta" },
    (canPurchase || canSell) && { id: "history", label: "📋 Historial" },
  ].filter(Boolean);
  const [mvTab, setMvTab] = useState(innerTabs[0]?.id || "history");
  useEffect(() => {
    if (innerTabs.length && !innerTabs.some(t => t.id === mvTab)) setMvTab(innerTabs[0].id);
  }, [canPurchase, canSell]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── SALE / POS ─────────────────────────────────────────────────────────────
  const [sSearch,      setSSearch]      = useState("");
  const [cart,         setCart]         = useState([]);
  // Anti doble-venta: `saleLockRef` bloquea de forma SÍNCRONA (el estado
  // `sSaving` tarda un render en reflejarse, así que un doble clic rápido
  // llegaba dos veces a handleSale) y `saleRequestIdRef` es la clave de
  // idempotencia que viaja al RPC: se reutiliza en los reintentos del mismo
  // carrito (ej. falló la red tras guardar) y se descarta si el carrito cambia.
  const saleLockRef      = useRef(false);
  const saleRequestIdRef = useRef(null);
  const [sSaving,      setSSaving]      = useState(false);
  const [sSuccess,     setSSuccess]     = useState(false);
  const [clientName,   setClientName]   = useState("");

  // BUG QUE ESTO CORRIGE: el carrito guarda una "foto" de cada producto al
  // agregarlo (precio, nombre, stock). Si alguien cambia el precio de ese
  // producto (otro empleado, otra pestaña) MIENTRAS sigue en el carrito de
  // una venta que todavía no se cobra, el carrito se quedaba mostrando el
  // precio VIEJO — el cobro real nunca corría riesgo (record_sale siempre
  // recalcula el precio actual server-side, nunca confía en lo que manda
  // el carrito), pero el cajero podía ver un total distinto al que
  // finalmente se registraba. `products` es una prop en vivo (suscripción
  // en tiempo real desde InventorySystem.jsx), así que acá se mantiene
  // cada ítem del carrito sincronizado con los datos actuales mientras
  // siga en él — y si un producto se agotó o se borró mientras tanto, se
  // ajusta la cantidad o se lo saca del carrito en vez de dejarlo con
  // datos que ya no existen.
  useEffect(() => {
    setCart(prev => {
      let changed = false;
      const next = prev
        .filter(item => {
          const stillExists = products.some(p => p.id === item.id);
          if (!stillExists) changed = true;
          return stillExists;
        })
        .map(item => {
          const live = products.find(p => p.id === item.id);
          const liveStock = live.stock || 0;
          const liveUnitType = live.unitType || "unidad";
          // La presentación vendida puede haber cambiado de precio, o
          // incluso haber sido borrada (se editó el producto mientras
          // seguía en el carrito) — se re-resuelve contra las
          // presentaciones vendibles ACTUALES; si ya no existe, se cae a
          // la presentación base ("Unidad"/"Kg") en vez de dejar el ítem
          // con datos que ya no corresponden a nada.
          const livePresentations = getSellablePresentations(live);
          const livePres = livePresentations.find(p => p.id === item.presentationId) || livePresentations[0];
          const liveMultiplier = Number(livePres?.multiplier) || 1;
          const livePrice = Number(livePres?.price) || 0;
          const rawMaxQty = liveStock / liveMultiplier;
          const maxQty = liveUnitType === "peso" ? rawMaxQty : Math.floor(rawMaxQty);
          const cappedQty = Math.min(item.qty, maxQty);
          if (
            livePrice !== item.price || liveMultiplier !== item.multiplier || livePres?.id !== item.presentationId ||
            live.name !== item.name || live.description !== item.description || cappedQty !== item.qty || liveUnitType !== item.unitType
          ) {
            changed = true;
            return {
              ...item, price: livePrice, multiplier: liveMultiplier, presentationId: livePres?.id,
              presentationName: livePres?.name, name: live.name, description: live.description,
              stock: liveStock, qty: cappedQty, unitType: liveUnitType,
            };
          }
          return item;
        })
        .filter(item => item.qty > 0);
      return changed ? next : prev;
    });
  }, [products]);
  const [paymentMethod, setPaymentMethod] = useState("Efectivo");
  const [invoiceMsg,   setInvoiceMsg]   = useState("");
  // ── Facturación electrónica SUNAT (opcional; ver api/sunat.js) ──
  const NO_SUNAT = { on: false, tipoDoc: "03", numDoc: "", name: "", address: "" };
  const [sunatEnabled, setSunatEnabled] = useState(false);
  const [sunatOpts,    setSunatOpts]    = useState(NO_SUNAT);
  const [sunatState,   setSunatState]   = useState(null); // { status, result, ids, busy }
  useEffect(() => {
    let alive = true;
    const check = () => { if (canSell) getEinvoiceStatus(companyId).then(on => { if (alive) setSunatEnabled(on); }); };
    check();
    // Si el Dueño activa la facturación electrónica en el Panel, se refleja al volver a esta pestaña (sin recargar).
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    return () => { alive = false; document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", check); };
  }, [companyId, canSell]);

  const runSunat = async (ids, opts) => {
    setSunatState({ status: "emitting", ids, result: null });
    let result;
    try {
      result = await emitEinvoice(companyId, {
        transactionIds: ids, tipoDoc: opts.tipoDoc,
        client: { numDoc: opts.numDoc, name: opts.name, address: opts.address },
      });
    } catch (err) {
      result = { ok: false, retryable: true, error: logAndGetErrorMessage(err, "Error al emitir comprobante electrónico:", "No se pudo emitir el comprobante electrónico.") };
    }
    setSunatState({ status: "done", ids, result, busy: false });
    if (result.ok) setSunatOpts(o => ({ ...NO_SUNAT, on: o.on, tipoDoc: o.tipoDoc }));
  };
  const retrySunat = () => sunatState?.ids && runSunat(sunatState.ids, sunatOpts);
  const viewSunatPdf = async () => {
    const id = sunatState?.result?.document?.id;
    if (!id) return;
    setSunatState(s => ({ ...s, busy: true }));
    try { await openEinvoicePdf(companyId, id); }
    catch (err) { setSunatState(s => ({ ...s, result: { ...s.result, ok: false, retryable: true, error: logAndGetErrorMessage(err, "Error al abrir el PDF:", "No se pudo abrir el PDF.") } })); }
    setSunatState(s => (s ? { ...s, busy: false } : s));
  };
  const [saleError,    setSaleError]    = useState("");
  const [showScanner,  setShowScanner]  = useState(false);
  const [scanFeedback, setScanFeedback] = useState(""); // mensaje tras escanear

  // Lotes de caducidad del catálogo "inventario" (Tienda), agrupados por
  // producto — mismo helper y mismo catalog que usa InventoryModule.jsx
  // para sus badges, así el POS y el Inventario nunca calculan esto de dos
  // formas distintas.
  const lotsByProduct = useMemo(() => groupLotsByProduct(expiryLots, "inventario"), [expiryLots]);

  const recentProducts = useMemo(() => products.filter(p => p.stock > 0).slice(0, 9), [products]);
  const sFiltered = sSearch ? products.filter(p =>
    (p.name?.toLowerCase().includes(sSearch.toLowerCase()) || p.barcode?.includes(sSearch) || p.sku?.toLowerCase().includes(sSearch.toLowerCase())) && p.stock > 0
  ) : [];
  // Total mostrado (estimado con los precios del carrito): redondeado a 2 decimales. El comprobante NO usa
  // este número sino lo que registró el servidor (M-08, ver handleSale).
  const cartTotal = round2(cart.reduce((s, i) => s + i.price * i.qty, 0));


  // Agrega una PRESENTACIÓN de un producto al carrito (no el producto
  // "pelado") — cada combinación producto+presentación es su propia línea,
  // así "Galleta — Unidad" y "Galleta — Pack" pueden convivir en el mismo
  // carrito. `qty` en el carrito es "cuántas de esa presentación" (ej. 2
  // Packs); el tope real es en unidades base (maxQty = stock / multiplier).
  // Productos por Peso (unitType="peso"): el tope NO se redondea hacia
  // abajo (Math.floor) — con stock 10.5 kg se puede vender exactamente
  // 10.5, no solo 10 — y el cajero escribe el peso exacto en vez de tocar
  // "+1" (ver el input decimal en el render del carrito, más abajo).
  const addToCart = useCallback((product, presentation) => {
    setSSearch("");
    const multiplier = Number(presentation.multiplier) || 1;
    const unitType = product.unitType || "unidad";
    const rawMaxQty = (product.stock || 0) / multiplier;
    const maxQty = unitType === "peso" ? rawMaxQty : Math.floor(rawMaxQty);
    // Lotes de caducidad de este producto, del más próximo a vencer al que
    // menos urge (FEFO — first-expired, first-out). Si hay más de uno se
    // preselecciona el que vence primero (la venta recomendada); el
    // cajero puede cambiarlo desde el selector de la línea en el carrito.
    // OJO: esto es solo informativo/de elección para el cajero — record_sale
    // sigue descontando del stock total del producto, no de un lote
    // específico (no hay todavía descuento de stock por lote en el backend).
    const lots = [...(lotsByProduct[product.id] || [])].sort(
      (a, b) => new Date(`${a.expiryDate}T12:00:00`) - new Date(`${b.expiryDate}T12:00:00`)
    );
    setCart(prev => {
      const ex = prev.find(i => i.id === product.id && i.presentationId === presentation.id);
      return ex
        ? prev.map(i => (i === ex ? { ...i, qty: Math.min(i.qty + 1, maxQty) } : i))
        : [...prev, {
            id: product.id, name: product.name, sku: product.sku, description: product.description,
            stock: product.stock || 0, unitType,
            presentationId: presentation.id, presentationName: presentation.name, multiplier,
            price: Number(presentation.price) || 0, qty: Math.min(1, maxQty),
            lotId: lots[0]?.id || null,
          }];
    });
  }, [lotsByProduct]);

  const handleBarcodeScan = useCallback((code) => {
    setShowScanner(false);
    const found = findPresentationByCode(products, code);
    if (found) {
      const { product, presentation } = found;
      if (product.stock <= 0 || Number(presentation.multiplier) > product.stock) {
        setScanFeedback(`⚠️ "${product.name}" ${presentation.name !== "Unidad" ? `(${presentation.name}) ` : ""}está agotado`);
      } else {
        addToCart(product, presentation);
        setScanFeedback(`✅ "${product.name}"${presentation.name !== "Unidad" ? ` — ${presentation.name}` : ""} agregado al carrito`);
      }
    } else {
      setScanFeedback(`❌ No se encontró producto con código: ${code}`);
    }
    setTimeout(() => setScanFeedback(""), 3500);
  }, [products, addToCart]);

  useEffect(() => { saleRequestIdRef.current = null; }, [cart]);

  const handleSale = async () => {
    if (cart.length === 0) return;
    if (saleLockRef.current || sSaving || sSuccess) return;
    // El input decimal de los ítems por Peso permite quedar momentáneamente
    // vacío mientras se escribe (para poder borrar el "0" y tecliar "0.35")
    // — se corrige recién al perder el foco (onBlur). Si el cajero le da a
    // "Cobrar" ANTES de eso (ej. tocó Enter o el botón sin salir del
    // campo), acá se bloquea en vez de mandar una cantidad vacía/0 al RPC.
    if (cart.some(i => !i.qty || Number(i.qty) <= 0)) {
      setSaleError("Hay un producto con cantidad vacía o en 0 en el carrito. Corrígela antes de cobrar.");
      return;
    }
    saleLockRef.current = true;
    setSSaving(true);
    setInvoiceMsg("");
    setSaleError("");
    try {
      if (!saleRequestIdRef.current) saleRequestIdRef.current = crypto.randomUUID();
      const saleIds = await recordSale(companyId, {
        cartItems: cart, userName, clientName, paymentMethod,
        requestId: saleRequestIdRef.current,
      });
      setSSuccess(true);

      // ── Comprobante electrónico SUNAT (si el cajero lo pidió) — reemplaza al PDF interno ──
      const useSunat = sunatEnabled && sunatOpts.on && Array.isArray(saleIds) && saleIds.length > 0;
      if (useSunat) {
        runSunat(saleIds, sunatOpts); // no bloquea: el resultado persiste aparte (con reintento)
      // ── Emitir comprobante de venta en PDF (sin terceros) ──
      } else if (!billing?.razonSocial) {
        setInvoiceMsg("Venta guardada, pero no se generó comprobante: completa tus Datos de Facturación en el Panel.");
      } else {
        try {
          // M-08: el comprobante se arma con lo que el servidor REGISTRÓ (precios vigentes, nombres y
          // total reales), no con el carrito: si un precio cambió mientras la venta estaba en el
          // carrito, el carrito diría otra cosa que lo cobrado. Si no se puede leer lo registrado, no
          // se imprime un comprobante con datos dudosos: se avisa y se puede reimprimir desde el Historial.
          if (!Array.isArray(saleIds) || saleIds.length === 0) throw new Error("La venta no devolvió sus transacciones.");
          const recorded = await getSaleTransactions(companyId, saleIds);
          if (recorded.length !== saleIds.length) throw new Error("No se pudieron leer todas las líneas registradas de la venta.");
          const receipt = buildSaleReceipt(recorded);
          const invoiceNumber = await getNextInvoiceNumber(companyId);
          emitReceiptDocument({
            billing,
            docType: "VENTA",
            partyLabel: "Cliente",
            partyName: clientName.trim() || "Cliente varios",
            items: receipt.items,
            total: receipt.total,
            paymentMethod,
            currencySymbol,
            invoiceNumber,
          });
        } catch (invErr) {
          logError("Error generando comprobante:", invErr);
          setInvoiceMsg("Venta guardada, pero no se pudo generar el comprobante PDF. Puedes reimprimirlo desde el Historial.");
        }
      }

      setTimeout(() => { setSSuccess(false); setCart([]); setClientName(""); setPaymentMethod("Efectivo"); setInvoiceMsg(""); }, 3500);
    } catch (err) {
      // recordSale ahora valida el stock real del servidor dentro de la
      // transacción y lanza un Error con un mensaje legible cuando no
      // alcanza el stock o el producto ya no existe — se lo mostramos
      // directamente al cajero en vez de dejarlo solo en consola.
      setSaleError(logAndGetErrorMessage(err, "Error al registrar la venta:", "No se pudo registrar la venta. Intenta de nuevo."));
    } finally {
      saleLockRef.current = false;
      setSSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Tabs internos */}
      <div className="flex flex-wrap gap-1 bg-slate-800/60 p-1 rounded-xl border border-slate-700/50 w-full sm:w-fit">
        {innerTabs.map(t => (
          <button key={t.id} onClick={() => setMvTab(t.id)}
            className={`flex-1 sm:flex-none px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all whitespace-nowrap ${mvTab === t.id ? "bg-amber-500 text-slate-900" : "text-slate-400 hover:text-slate-200"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── SALE / POS ── */}
      {mvTab === "sale" && (
        <div className="grid md:grid-cols-5 gap-5">
          <div className="md:col-span-2 space-y-4">
            <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-bold text-white flex items-center gap-2"><Search size={16} className="text-amber-400" />Buscar Producto</h3>
                {/* Botón escanear */}
                <button onClick={() => setShowScanner(true)}
                  className="flex items-center gap-2 px-3 py-2 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/40 text-amber-400 rounded-lg text-xs font-semibold transition-colors">
                  <ScanBarcode size={14} /> Escanear
                </button>
              </div>

              {/* Feedback de escaneo */}
              {scanFeedback && (
                <div className={`mb-3 px-3 py-2 rounded-lg text-xs font-medium border ${scanFeedback.startsWith("✅") ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : scanFeedback.startsWith("⚠️") ? "bg-amber-500/10 border-amber-500/30 text-amber-400" : "bg-red-500/10 border-red-500/30 text-red-400"}`}>
                  {scanFeedback}
                </div>
              )}

              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={sSearch} onChange={e => setSSearch(e.target.value)} placeholder="Nombre, SKU o código de barras…"
                  className="w-full pl-9 pr-4 py-3 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
              </div>

              {sSearch ? (
                <div className="mt-3 space-y-2">
                  {sFiltered.length === 0 && <p className="text-slate-500 text-sm text-center py-4">Sin resultados</p>}
                  {sFiltered.slice(0, 6).map(p => {
                    const presentations = getSellablePresentations(p);
                    const single = presentations.length === 1 ? presentations[0] : null;
                    return (
                      <div key={p.id}
                        className={`w-full text-left p-3 bg-slate-700/50 border border-slate-600/50 rounded-xl transition-all ${single ? "hover:bg-slate-700 hover:border-amber-500/40 cursor-pointer" : ""}`}
                        {...(single ? { onClick: () => addToCart(p, single) } : {})}>
                        <div className="flex items-center gap-3 group">
                          <div className="w-9 h-9 bg-slate-600 rounded-lg flex items-center justify-center flex-shrink-0"><Package size={15} className="text-slate-400" /></div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-medium text-slate-200 group-hover:text-amber-400 transition-colors">{p.name}</p>
                              <StatusBadge status={p.status} />
                            </div>
                            <p className="text-xs text-slate-500 font-mono">{p.sku} · Stock: {p.stock}</p>
                            {p.description && <p className="text-xs text-slate-500 truncate mt-0.5">{p.description}</p>}
                          </div>
                          {single && (
                            <>
                              <p className="text-sm font-bold font-mono text-amber-400 mr-2">{formatMoney(single.price, currencySymbol)}</p>
                              <Plus size={16} className="text-slate-500 group-hover:text-amber-400 flex-shrink-0 transition-colors" />
                            </>
                          )}
                        </div>
                        {!single && (
                          <div className="flex flex-wrap gap-1.5 mt-2.5">
                            {presentations.map(pres => {
                              const maxQty = Math.floor((p.stock || 0) / (Number(pres.multiplier) || 1));
                              return (
                                <button key={pres.id} type="button" disabled={maxQty < 1} onClick={() => addToCart(p, pres)}
                                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-amber-500/10 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-600 hover:border-amber-500/40 rounded-lg text-xs font-semibold text-slate-300 hover:text-amber-400 transition-colors flex items-center gap-1.5">
                                  {pres.name} <span className="font-mono text-amber-400">{formatMoney(pres.price, currencySymbol)}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-4">
                  <p className="text-xs text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                    <Clock size={11} className="text-amber-400" />Productos disponibles ({recentProducts.length}) — toca para agregar
                  </p>
                  {loadingP ? <Spinner /> : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {recentProducts.map(p => {
                        const presentations = getSellablePresentations(p);
                        const single = presentations.length === 1 ? presentations[0] : null;
                        // Mismos umbrales visuales que StatusBadge (En Stock /
                        // Stock Bajo / Agotado), pero como color de texto simple
                        // acá — así el cajero ve de un vistazo qué le queda
                        // justo, sin tener que abrir el producto en Inventario.
                        const stockColor = p.stock <= 5 ? "text-red-400" : p.stock <= 20 ? "text-amber-400" : "text-slate-500";
                        return (
                          <div key={p.id}
                            className={`p-3 bg-slate-700/40 border border-slate-600/40 rounded-xl transition-all text-left group ${single ? "hover:bg-slate-700 hover:border-amber-500/40 cursor-pointer" : ""}`}
                            {...(single ? { onClick: () => addToCart(p, single) } : {})}>
                            <div className="w-8 h-8 bg-slate-600 rounded-lg flex items-center justify-center mb-2">
                              <Package size={14} className="text-slate-400 group-hover:text-amber-400 transition-colors" />
                            </div>
                            <p className="text-xs font-semibold text-slate-200 leading-tight line-clamp-2 group-hover:text-amber-400 transition-colors">{p.name}</p>
                            {p.sku && <p className="text-[10px] text-slate-500 font-mono truncate">{p.sku}</p>}
                            {p.description && <p className="text-[11px] text-slate-500 leading-tight line-clamp-1 mt-0.5">{p.description}</p>}
                            {single ? (
                              <>
                                <p className="text-xs font-bold font-mono text-amber-400 mt-1.5">{formatMoney(single.price, currencySymbol)}</p>
                                <div className="flex items-center justify-between mt-1">
                                  <span className={`text-xs font-mono ${stockColor}`}>Stock: {p.stock}</span>
                                  <Plus size={12} className="text-slate-500 group-hover:text-amber-400 transition-colors" />
                                </div>
                              </>
                            ) : (
                              <>
                                <span className={`text-[10px] font-mono block mt-1.5 ${stockColor}`}>Stock: {p.stock}</span>
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {presentations.map(pres => {
                                    const maxQty = Math.floor((p.stock || 0) / (Number(pres.multiplier) || 1));
                                    return (
                                      <button key={pres.id} type="button" disabled={maxQty < 1} onClick={() => addToCart(p, pres)}
                                        className="px-1.5 py-1 bg-slate-800 hover:bg-amber-500/10 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-600 hover:border-amber-500/40 rounded text-[10px] font-semibold text-slate-300 hover:text-amber-400 transition-colors">
                                        {pres.name} <span className="font-mono text-amber-400">{formatMoney(pres.price, currencySymbol)}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Cart */}
          <div className="md:col-span-3 bg-slate-800/60 border border-slate-700/50 rounded-xl p-5 flex flex-col">
            <h3 className="text-base font-bold text-white mb-4 flex items-center gap-2">
              <ShoppingCart size={16} className="text-amber-400" />Lista de Venta
              {cart.length > 0 && <span className="ml-auto text-xs bg-amber-500 text-slate-900 font-bold px-2 py-0.5 rounded-full">{cart.length}</span>}
            </h3>
            <div className="flex-1 space-y-2 overflow-y-auto max-h-[30rem]">
              {cart.length === 0 && (
                <div className="flex flex-col items-center justify-center h-full py-8 text-slate-600">
                  <ShoppingCart size={28} className="mb-2 opacity-30" />
                  <p className="text-xs text-center">Busca, toca o escanea productos</p>
                </div>
              )}
              {cart.map(item => {
                const rawMaxQty = (item.stock || 0) / (Number(item.multiplier) || 1);
                const isPeso = item.unitType === "peso";
                const maxQty = isPeso ? rawMaxQty : Math.floor(rawMaxQty);
                // Cuánto queda de ESTA presentación después de lo que ya está
                // en el carrito — para que el cajero vea el límite real antes
                // de chocar contra el tope silencioso de los botones +/-.
                const remaining = Math.max(0, maxQty - (Number(item.qty) || 0));
                const isSameLine = i => i.id === item.id && i.presentationId === item.presentationId;
                // Lotes de este producto ordenados por caducidad (más próximo
                // primero) — 0, 1 o varios (ver product_expiry_lots).
                const itemLots = [...(lotsByProduct[item.id] || [])].sort(
                  (a, b) => new Date(`${a.expiryDate}T12:00:00`) - new Date(`${b.expiryDate}T12:00:00`)
                );
                const selectedLot = itemLots.find(l => l.id === item.lotId) || itemLots[0] || null;
                return (
                  <div key={`${item.id}:${item.presentationId}`} className="flex items-start gap-2 p-3 bg-slate-700/50 rounded-lg border border-slate-600/40">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-slate-200 truncate">
                        {item.name}
                        {item.presentationName && item.presentationName !== "Unidad" && item.presentationName !== "Kg" && (
                          <span className="ml-1.5 px-1.5 py-0.5 bg-amber-500/10 border border-amber-500/30 text-amber-400 rounded text-[10px] font-semibold align-middle">{item.presentationName}</span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500 font-mono">
                        {item.sku && <span className="mr-1.5">{item.sku}</span>}
                        {formatMoney(item.price, currencySymbol)} {isPeso ? "/kg" : "c/u"}
                      </p>
                      <p className={`text-[10px] font-mono ${remaining <= 2 ? "text-red-400" : remaining <= 5 ? "text-amber-400" : "text-slate-600"}`}>
                        Disponible: {isPeso ? remaining.toFixed(3) : remaining}{isPeso ? " kg" : " más"}
                      </p>
                      {item.description && <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">{item.description}</p>}
                      {/* Caducidad: si el producto tiene 2+ lotes, el cajero
                          elige de cuál está vendiendo (ej. liquidar primero
                          el que vence antes); con 1 solo lote se muestra la
                          fecha fija, sin selector de por medio. */}
                      {itemLots.length > 1 ? (
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-500 whitespace-nowrap">Lote a vender:</span>
                          <select
                            value={selectedLot?.id || ""}
                            onChange={e => {
                              const newLotId = e.target.value;
                              setCart(prev => prev.map(i => isSameLine(i) ? { ...i, lotId: newLotId } : i));
                            }}
                            className="flex-1 min-w-0 px-1.5 py-0.5 bg-slate-800 border border-slate-600 rounded text-[10px] font-mono text-slate-200 focus:outline-none focus:border-amber-500"
                          >
                            {itemLots.map(lot => {
                              const { status, days } = getExpiryStatus(lot.expiryDate);
                              const dateLabel = new Date(`${lot.expiryDate}T12:00:00`).toLocaleDateString("es-PE");
                              const flag = !smartAlerts ? "" : status === "expired" ? " · vencido" : status === "soon" ? ` · ${days}d` : "";
                              return <option key={lot.id} value={lot.id}>{dateLabel}{flag}</option>;
                            })}
                          </select>
                        </div>
                      ) : itemLots.length === 1 ? (
                        <span className={`inline-flex items-center gap-1 mt-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${smartAlerts ? getExpiryBadgeClass(getExpiryStatus(itemLots[0].expiryDate).status) : "bg-slate-700/40 text-slate-300 border-slate-600"}`}>
                          Caduca: {new Date(`${itemLots[0].expiryDate}T12:00:00`).toLocaleDateString("es-PE")}
                        </span>
                      ) : null}
                    </div>
                    {/* Productos por Peso: el cajero teclea el peso exacto
                        (ej. de la balanza) en vez de tocar "+1" trescientas
                        veces para llegar a 0.350 kg. Se acota al stock
                        disponible (maxQty, sin redondear) al perder el foco
                        — mientras escribe se deja el valor libre, si no no
                        se podría borrar el "0" para escribir "0.35". */}
                    {isPeso ? (
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <input
                          type="number" min="0.001" step="0.001" value={item.qty}
                          onChange={e => {
                            const v = e.target.value;
                            setCart(prev => prev.map(i => isSameLine(i) ? { ...i, qty: v === "" ? "" : Number(v) } : i));
                          }}
                          onBlur={() => setCart(prev => prev.map(i => {
                            if (!isSameLine(i)) return i;
                            const n = Number(i.qty);
                            const clamped = !n || n <= 0 ? 0.001 : Math.min(n, maxQty);
                            return { ...i, qty: clamped };
                          }))}
                          className="w-16 px-1.5 py-1 bg-slate-800 border border-slate-600 rounded text-sm font-mono font-bold text-white text-center focus:outline-none focus:border-amber-500"
                        />
                        <span className="text-[10px] text-slate-500">kg</span>
                        <button onClick={() => setCart(prev => prev.filter(i => !isSameLine(i)))} aria-label="Quitar del carrito" className="w-6 h-6 text-red-500 hover:bg-red-500/20 rounded flex items-center justify-center transition-colors ml-1"><Trash2 size={10} /></button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button onClick={() => setCart(prev => prev.map(i => isSameLine(i) ? { ...i, qty: Math.max(1, i.qty - 1) } : i))} aria-label="Restar cantidad" className="w-6 h-6 bg-slate-600 hover:bg-slate-500 rounded flex items-center justify-center transition-colors"><Minus size={10} className="text-slate-300" /></button>
                        <span className="text-sm font-mono font-bold text-white w-5 text-center">{item.qty}</span>
                        <button onClick={() => setCart(prev => prev.map(i => isSameLine(i) && i.qty < maxQty ? { ...i, qty: i.qty + 1 } : i))} aria-label="Sumar cantidad" className="w-6 h-6 bg-slate-600 hover:bg-slate-500 rounded flex items-center justify-center transition-colors"><Plus size={10} className="text-slate-300" /></button>
                        <button onClick={() => setCart(prev => prev.filter(i => !isSameLine(i)))} aria-label="Quitar del carrito" className="w-6 h-6 text-red-500 hover:bg-red-500/20 rounded flex items-center justify-center transition-colors ml-1"><Trash2 size={10} /></button>
                      </div>
                    )}
                    <span className="text-xs font-mono text-amber-400 w-16 text-right flex-shrink-0">{formatMoney((item.price || 0) * (Number(item.qty) || 0), currencySymbol)}</span>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 pt-4 border-t border-slate-700">
              <div className="mb-3">
                <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">Cliente (opcional)</label>
                <input value={clientName} onChange={e => setClientName(e.target.value)} placeholder="Cliente varios"
                  className="w-full px-3 py-2 bg-slate-700 border border-slate-600 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
              </div>
              <div className="mb-3">
                <label className="text-xs text-slate-400 uppercase tracking-wider mb-1.5 block">Método de pago</label>
                {/* flex-wrap: en pantallas angostas los 4 botones pasan a 2
                    filas de 2 en vez de desbordar o achicarse demasiado. */}
                <div className="flex flex-wrap gap-1.5">
                  {["Efectivo", "Yape", "Transferencia"].map(m => (
                    <button key={m} type="button" onClick={() => setPaymentMethod(m)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        paymentMethod === m
                          ? "bg-amber-500 border-amber-500 text-slate-900"
                          : "bg-slate-700/60 border-slate-600 text-slate-300 hover:border-slate-500"
                      }`}>
                      {m}
                    </button>
                  ))}
                </div>
              </div>
              {sunatEnabled && !sSuccess && cart.length > 0 && (
                <SunatOptions value={sunatOpts} onChange={setSunatOpts} total={cartTotal} currencySymbol={currencySymbol} />
              )}
              <div className="flex justify-between items-center mb-4">
                <span className="text-slate-400 text-sm">Total</span>
                <span className="text-2xl font-bold font-mono text-amber-400">{formatMoney(cartTotal, currencySymbol)}</span>
              </div>
              {sSuccess ? (
                <div className="space-y-2">
                  <div className="py-3 px-4 bg-emerald-500/20 border border-emerald-500/40 rounded-xl text-center text-emerald-400 font-semibold flex items-center justify-center gap-2"><CheckCircle size={16} />¡Venta guardada!</div>
                  {invoiceMsg && (
                    <div className="py-2 px-3 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-300 flex items-start gap-2">
                      <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{invoiceMsg}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {saleError && (
                    <div className="py-2 px-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-400 flex items-start gap-2">
                      <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{saleError}
                    </div>
                  )}
                  <button onClick={handleSale} disabled={cart.length === 0 || sSaving}
                    className="w-full py-3.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-xl transition-colors flex items-center justify-center gap-2">
                    {sSaving && <Loader2 size={16} className="animate-spin" />}<Zap size={16} />{sunatEnabled ? (sunatOpts.on ? `Confirmar Venta y Emitir ${sunatOpts.tipoDoc === "01" ? "Factura" : "Boleta"} Electrónica SUNAT` : "Confirmar Venta y Emitir Comprobante interno") : "Confirmar Venta y Emitir Comprobante"}
                  </button>
                </div>
              )}
              {sunatState && (
                <div className="mt-3 space-y-2">
                  <SunatResult state={sunatState} onRetry={retrySunat} onPdf={viewSunatPdf} onClose={() => setSunatState(null)} />
                  {sunatState.status === "done" && sunatState.result && !sunatState.result.ok && !sunatState.result.retryable && (
                    <SunatOptions value={{ ...sunatOpts, on: true }} onChange={o => setSunatOpts({ ...o, on: true })} total={0} currencySymbol={currencySymbol} />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── HISTORY ── */}
      {mvTab === "history" && (
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5">
          <h3 className="text-base font-bold text-white mb-5 flex items-center gap-2">
            <BookOpen size={16} className="text-amber-400" />Historial General
            <span className="ml-auto text-xs bg-slate-700 text-slate-400 px-2 py-0.5 rounded-full font-mono">Inventario · Almacén · Proveedores</span>
          </h3>
          <TransactionHistory transactions={transactions} warehouseMovements={warehouseMovements} supplierSales={supplierSales} productAdjustments={productAdjustments} loading={loadingT || loadingPH} canViewFinance={canViewFinance} canPurchase={canPurchase} canSell={canSell} billing={billing} companyId={companyId} />
        </div>
      )}

      {/* Barcode Scanner Modal */}
      {showScanner && <BarcodeScanner onDetected={handleBarcodeScan} onClose={() => setShowScanner(false)} />}
    </div>
  );
};

export default MovementsModule;
