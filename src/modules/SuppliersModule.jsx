// ─────────────────────────────────────────────────────────────────────────────
// src/modules/SuppliersModule.jsx
// Módulo 3 — Proveedores: catálogo de proveedores, compras a proveedor con
// destino a almacén, ventas de almacén a proveedor y su cancelación.
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
//
// Este archivo es el "contenedor": todo el estado y los handlers viven acá;
// las 4 vistas (lista, venta, compra, detalle, formulario) son componentes
// de presentación bajo src/components/suppliers/ que solo reciben props.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useMemo, useEffect, useRef } from "react";
import { Plus } from "lucide-react";
import {
  addSupplier, updateSupplier, deleteSupplier,
  recordWarehousePurchase, recordPurchase, listPurchaseLots,
  updateSupplierSaleStatus, sellWarehouseToSupplier, cancelSupplierSale,
  getNextInvoiceNumber,
} from "../services/firestoreService";
import { exportToExcel } from "../utils/exportExcel";
import { emitReceiptDocument } from "../utils/emitReceiptDocument";
import { emitEinvoice, openEinvoicePdf, getEinvoiceStatus } from "../services/sunat";
import { logAndGetErrorMessage } from "../utils/errors";
import { logError } from "../utils/logger";
import { analyzeCostChange } from "../utils/costVariation";
import { useCollection } from "../hooks/useCollection";
import SupplierListTab from "../components/suppliers/SupplierListTab";
import SupplierSaleTab from "../components/suppliers/SupplierSaleTab";
import SupplierPurchaseTab from "../components/suppliers/SupplierPurchaseTab";
import PurchaseCostAlert from "../components/suppliers/PurchaseCostAlert";
import SupplierDetailModal from "../components/suppliers/SupplierDetailModal";
import SupplierFormModal from "../components/suppliers/SupplierFormModal";
import ConfirmDialog from "../components/shared/ConfirmDialog";
import { useAuth } from "../contexts/AuthContext";
import { formatMoney } from "../utils/currency";
import { sumTotals } from "../utils/finance";

// ══════════════════════════════════════════════════════════════════════════════
// MODULE 3 — SUPPLIERS
// ══════════════════════════════════════════════════════════════════════════════
const SuppliersModule = ({
  companyId, userName, canManageSuppliers, canDelete, canViewFinance, billing,
  suppliers, loadingSuppliers: loadingSup,
  supplierSales, loadingSupplierSales: loadingSS,
  warehouseProducts, warehouseStock, warehouseLocations,
  products = [], canEditProductPrice = false, canEditWarehousePrice = false,
}) => {
  const { companyCurrency } = useAuth();
  const currencySymbol = companyCurrency.currencySymbol;
  // "suppliers", "supplierSales" y los 3 catálogos de almacén YA NO se
  // suscriben acá — llegan como prop desde InventorySystem.jsx (los de
  // almacén se comparten también con WarehouseModule.jsx y
  // MovementsModule.jsx), en vez de que este módulo abra 5 suscripciones
  // independientes a exactamente los mismos datos.
  // "transactions" se deja SIN límite a propósito acá: `supplierOrders` más
  // abajo muestra el historial COMPLETO de compras con un proveedor
  // específico (no solo lo reciente) — capar esto truncaría silenciosamente
  // compras viejas de proveedores con relación larga. (Compárese con
  // MovementsModule.jsx, que sí puede capar su propia copia porque ahí solo
  // alimenta un gráfico de "últimos N períodos".)
  const [transactions]              = useCollection(companyId, "transactions",  "createdAt");

  const stockByProduct = useMemo(() => {
    const map = {};
    warehouseStock.forEach(s => {
      if (!map[s.productId]) map[s.productId] = [];
      map[s.productId].push(s);
    });
    return map;
  }, [warehouseStock]);

  const [supTab,       setSupTab]      = useState("list");
  const [showModal,    setShowModal]   = useState(false);
  const [editSupplier, setEditSupplier] = useState(null);
  const [selSupplier,  setSelSupplier] = useState(null);
  const [detailTab,    setDetailTab]   = useState("ventas");
  const EMPTY_FORM = { name: "", ruc: "", contact: "", phone: "", address: "", productIds: [], status: "Activo" };
  const [form,         setForm]        = useState(EMPTY_FORM);
  const [saving,       setSaving]      = useState(false);
  const [saveError,    setSaveError]   = useState("");

  const [ssForm,    setSsForm]    = useState({ supplier: "", product: null, productSearch: "", locationId: "", qty: "", unitPrice: "", note: "", status: "Entregado" });
  // ── Facturación electrónica SUNAT en "Venta a proveedor" (ver api/sunat.js, source "supplier_sale") ──
  const NO_SUNAT = { on: false, tipoDoc: "01", numDoc: "", name: "", address: "" };
  const [sunatEnabled, setSunatEnabled] = useState(false);
  const [sunatOpts,    setSunatOpts]    = useState(NO_SUNAT);
  const [sunatState,   setSunatState]   = useState(null);
  useEffect(() => {
    let alive = true;
    const check = () => { if (canManageSuppliers) getEinvoiceStatus(companyId).then(on => { if (alive) setSunatEnabled(on); }); };
    check();
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    return () => { alive = false; document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", check); };
  }, [companyId, canManageSuppliers]);
  // Al elegir proveedor se rellenan RUC / razón social / dirección del cliente del comprobante.
  useEffect(() => {
    const sup = suppliers.find(x => x.name === ssForm.supplier);
    if (sup) setSunatOpts(o => ({ ...o, numDoc: String(sup.ruc || "").replace(/\D/g, ""), name: sup.name || "", address: sup.address || "" }));
  }, [ssForm.supplier, suppliers]);
  const runSunat = async (saleId, opts) => {
    setSunatState({ status: "emitting", saleId, result: null });
    let result;
    try {
      result = await emitEinvoice(companyId, {
        source: "supplier_sale", saleId, tipoDoc: opts.tipoDoc,
        client: { numDoc: opts.numDoc, name: opts.name, address: opts.address },
      });
    } catch (err) {
      result = { ok: false, retryable: true, error: logAndGetErrorMessage(err, "Error al emitir comprobante electrónico:", "No se pudo emitir el comprobante electrónico.") };
    }
    setSunatState({ status: "done", saleId, result, busy: false });
  };
  const viewSunatPdf = async () => {
    const id = sunatState?.result?.document?.id;
    if (!id) return;
    setSunatState(st => ({ ...st, busy: true }));
    try { await openEinvoicePdf(companyId, id); }
    catch (err) { setSunatState(st => ({ ...st, result: { ...st.result, ok: false, retryable: true, error: logAndGetErrorMessage(err, "Error al abrir el PDF:", "No se pudo abrir el PDF.") } })); }
    setSunatState(st => (st ? { ...st, busy: false } : st));
  };
  const [ssSaving,  setSsSaving]  = useState(false);
  const [ssSuccess, setSsSuccess] = useState(false);
  const [ssError,   setSsError]   = useState("");
  const ssFiltered = ssForm.productSearch && !ssForm.product
    ? warehouseProducts.filter(p => p.name?.toLowerCase().includes(ssForm.productSearch.toLowerCase()))
    : [];
  const ssFromStock = ssForm.product && ssForm.locationId
    ? (stockByProduct[ssForm.product.id] || []).find(s => s.locationId === ssForm.locationId)
    : null;

  const warehousePurchases = useMemo(
    () => transactions.filter(t => t.type === "compra" && t.target === "almacen"),
    [transactions]
  );
  const [pForm,    setPForm]    = useState({ supplier: "", buyMode: "empaque", product: null, productSearch: "", locationId: "", packCount: "", unitCost: "", note: "" });
  const [pSaving,  setPSaving]  = useState(false);
  const [pSuccess, setPSuccess] = useState(false);
  // Guard SÍNCRONO anti doble-clic (el estado pSaving tarda un render en verse).
  const purchaseLockRef = useRef(false);
  const [pError,   setPError]   = useState("");
  const [pMsg,     setPMsg]     = useState("");
  const [costAlert, setCostAlert] = useState(null); // { info, resolve } — alerta de variación de costo
  // "Por Empaque" y "Por Kg" buscan en el catálogo de ALMACÉN
  // (warehouseProducts) — la compra entra como stock de almacén, en una
  // ubicación. Se filtra por unitType para que cada modo solo ofrezca los
  // productos que se compran así (cajas/packs enteros vs. Kilogramos con
  // decimales — ver ProductosTab.jsx / 0021_unit_type_peso).
  // "Por Unidad" busca en el catálogo de INVENTARIO (products, la tienda) —
  // la compra suma directo al stock de tienda, sin ubicación.
  const pFiltered = pForm.productSearch && !pForm.product
    ? (pForm.buyMode === "unidad" ? products : warehouseProducts)
        .filter(p => pForm.buyMode === "kg" ? p.unitType === "peso" : pForm.buyMode === "empaque" ? p.unitType !== "peso" : true)
        .filter(p => p.name?.toLowerCase().includes(pForm.productSearch.toLowerCase()))
    : [];

  // Alerta de variación de costo: devuelve una promesa que resuelve con la decisión del
  // usuario ({ newPrice: number|null }) o null si cancela la compra.
  const askCostDecision = (info) => new Promise(resolve => setCostAlert({ info, resolve }));
  const resolveCostAlert = (decision) => {
    costAlert?.resolve(decision);
    setCostAlert(null);
  };

  const handleSupplierPurchase = async () => {
    setPError(""); setPMsg("");
    if (!pForm.supplier || !pForm.product || !pForm.packCount || !pForm.unitCost) return;
    if (pForm.buyMode !== "unidad" && !pForm.locationId) return;
    if (purchaseLockRef.current || pSaving || pSuccess) return;
    purchaseLockRef.current = true;
    setPSaving(true);
    try {
      const sup  = suppliers.find(s => s.name === pForm.supplier);
      const qty  = Number(pForm.packCount);
      const cost = Number(pForm.unitCost);
      const isStore = pForm.buyMode === "unidad";
      const unitLabel = isStore ? "unidad" : (pForm.product.packName || "empaque");
      const price = Number(isStore ? pForm.product.price : pForm.product.unitPrice) || 0;

      // Cada compra es un LOTE con su propio costo (purchase_lots): el stock anterior no se
      // toca. Se compara contra el costo del último lote (o el costo registrado del producto).
      let baseline = Number(pForm.product.cost) || 0;
      try {
        const lots = await listPurchaseLots(companyId, { catalog: isStore ? "inventario" : "almacen", productId: pForm.product.id, limit: 1 });
        if (lots[0]?.unitCost != null) baseline = Number(lots[0].unitCost);
      } catch (lotErr) {
        logError("No se pudo leer el último lote de compra:", lotErr);
      }
      const analysis = analyzeCostChange({ baseline, newCost: cost, price });
      let newPrice = null;
      if (analysis.changed) {
        const decision = await askCostDecision({
          productName: pForm.product.name, unitLabel, baseline, newCost: cost, price, analysis,
          canEditPrice: isStore ? canEditProductPrice : canEditWarehousePrice,
        });
        if (!decision) return; // canceló: no se registra nada (el finally libera el candado)
        newPrice = decision.newPrice;
      }
      const costMsg = analysis.changed
        ? `Compra registrada como lote nuevo a ${formatMoney(cost, currencySymbol)} (antes ${formatMoney(baseline, currencySymbol)}, ${analysis.direction === "up" ? "+" : "−"}${Math.abs(analysis.pct).toFixed(1)}%).`
        : `Compra registrada a ${formatMoney(cost, currencySymbol)} por ${unitLabel}.`;
      const priceMsg = newPrice != null ? ` Precio de venta actualizado a ${formatMoney(newPrice, currencySymbol)}.` : (analysis.changed && price > 0 ? " Precio de venta sin cambios." : "");
      const msg = `${costMsg}${priceMsg}`;

      if (isStore) {
        // ── Compra por unidad → INVENTARIO (tienda) ──────────────────────
        const total = qty * cost;
        await recordPurchase(companyId, {
          supplierId: sup?.id || "", supplierName: pForm.supplier,
          productId: pForm.product.id, productName: pForm.product.name, sku: pForm.product.sku || "",
          description: pForm.product.description || "",
          qty, unitCost: cost, total, note: pForm.note, userName, newPrice,
        });
        setPSuccess(true);
        setPMsg(msg);
        await emitInvoice({
          partyName: pForm.supplier,
          items: [{ name: pForm.product.name, description: pForm.product.description || "", qty, unitPrice: cost, total }],
          total, note: pForm.note, operationType: "compra",
        });
      } else {
        // ── Compra por empaque / kg → ALMACÉN ─────────────────────────────
        const loc = warehouseLocations.find(l => l.id === pForm.locationId);
        const total = await recordWarehousePurchase(companyId, {
          supplierId: sup?.id || "", supplierName: pForm.supplier,
          warehouseProductId: pForm.product.id, warehouseProductName: pForm.product.name, sku: pForm.product.sku || "",
          description: pForm.product.description || "",
          locationId: pForm.locationId, locationName: loc?.name || "",
          packCount: qty, packName: pForm.product.packName, packQty: pForm.product.packQty,
          unitCost: cost, note: pForm.note, userName, newPrice,
        });
        setPSuccess(true);
        setPMsg(msg);
        await emitInvoice({
          partyName: pForm.supplier,
          items: [{ name: `${pForm.product.name} — ${pForm.product.packName}`, description: pForm.product.description || "", qty, unitPrice: cost, total }],
          total, note: pForm.note, operationType: "compra",
        });
      }
      setTimeout(() => { setPSuccess(false); setPMsg(""); setPForm({ supplier: "", buyMode: "empaque", product: null, productSearch: "", locationId: "", packCount: "", unitCost: "", note: "" }); }, 5000);
    } catch (err) {
      setPError(logAndGetErrorMessage(err, "Error al registrar compra a proveedor:", "Error al registrar la compra."));
    } finally {
      purchaseLockRef.current = false;
      setPSaving(false);
    }
  };

  const handleSaveSupplier = async () => {
    if (!form.name || !form.contact) return;
    setSaveError("");
    setSaving(true);
    try {
      const selectedProducts = form.productIds
        .map(id => warehouseProducts.find(p => p.id === id))
        .filter(Boolean)
        .map(p => ({ id: p.id, name: p.name }));
      if (editSupplier) {
        if (!editSupplier.id) throw new Error("ID del proveedor no encontrado");
        await updateSupplier(companyId, editSupplier.id, {
          name: form.name, ruc: form.ruc, contact: form.contact, phone: form.phone,
          address: form.address, products: selectedProducts, status: form.status,
        });
      } else {
        await addSupplier(companyId, {
          name: form.name, ruc: form.ruc, contact: form.contact, phone: form.phone,
          address: form.address, products: selectedProducts, status: "Activo",
        });
      }
      setForm(EMPTY_FORM);
      setEditSupplier(null);
      setShowModal(false);
    } catch (err) {
      setSaveError(logAndGetErrorMessage(err, "Error guardando proveedor:", "Error al guardar. Revisa la consola."));
    }
    setSaving(false);
  };

  function closeSupplierForm() {
    setShowModal(false);
    setEditSupplier(null);
    setForm(EMPTY_FORM);
    setSaveError("");
  }

  function openEditSupplier(s) {
    setSaveError("");
    setEditSupplier(s);
    setForm({ name: s.name||"", ruc: s.ruc||"", contact: s.contact||"", phone: s.phone||"", address: s.address||"", productIds: (s.products||[]).map(p => p.id), status: s.status||"Activo" });
    setShowModal(true);
  }

  const [cancelTarget, setCancelTarget] = useState(null);   // { sale, hasReturn, message }
  const [notice, setNotice] = useState("");                 // aviso informativo (reemplaza alert())

  const handleToggleSupplierStatus = async (e, s) => {
    e.stopPropagation();
    const next = s.status === "Activo" ? "Inactivo" : "Activo";
    try { await updateSupplier(companyId, s.id, { status: next }); }
    catch (err) { setNotice(logAndGetErrorMessage(err, "Error cambiando estado del proveedor:", "No se pudo cambiar el estado del proveedor.")); }
  };

  // HALLAZGO CORREGIDO: antes era window.confirm() + alert() nativos — ver
  // el mismo cambio en InventoryModule.jsx (handleDeleteProduct) para el
  // detalle completo. Acá se guarda el proveedor a borrar en estado
  // (deleteSupplierTarget) porque, a diferencia de Inventario, no hay un
  // "proveedor seleccionado" ya en el estado del módulo — este handler
  // recibe el proveedor como parámetro desde SupplierListTab.
  const [deleteSupplierTarget, setDeleteSupplierTarget] = useState(null);
  const handleDeleteSupplier = (supplier) => {
    if (!supplier) return;
    setDeleteSupplierTarget(supplier);
  };
  async function confirmDeleteSupplier() {
    try {
      await deleteSupplier(companyId, deleteSupplierTarget.id);
    } catch (err) {
      throw new Error(logAndGetErrorMessage(err, "Error al eliminar proveedor:", "Hubo un error al eliminar el proveedor."));
    }
  }

  const handleSupplierSale = async () => {
    setSsError("");
    if (!ssForm.supplier || !ssForm.product || !ssForm.locationId || !ssForm.qty || !ssForm.unitPrice) return;
    const qty = Number(ssForm.qty);
    if (ssFromStock && qty > ssFromStock.qty) {
      setSsError(`Solo hay ${ssFromStock.qty} ${ssForm.product.packName} disponibles en esa ubicación.`);
      return;
    }
    setSsSaving(true);
    try {
      const loc = warehouseLocations.find(l => l.id === ssForm.locationId);
      const sup = suppliers.find(s => s.name === ssForm.supplier);
      const saleId = await sellWarehouseToSupplier(companyId, {
        warehouseProductId: ssForm.product.id, warehouseProductName: ssForm.product.name, sku: ssForm.product.sku || "",
        description: ssForm.product.description || "",
        locationId: ssForm.locationId, locationName: loc?.name || "",
        packCount: qty, packName: ssForm.product.packName, packQty: ssForm.product.packQty,
        unitPricePerPack: Number(ssForm.unitPrice), supplierId: sup?.id || "", supplierName: ssForm.supplier,
        note: ssForm.note, userName, status: ssForm.status,
      });
      setSsSuccess(true);
      const useSunat = sunatEnabled && sunatOpts.on && ssForm.status === "Entregado" && typeof saleId === "string";
      if (useSunat) {
        runSunat(saleId, sunatOpts); // no bloquea: el resultado queda a la vista con reintento
      } else if (ssForm.status === "Entregado") {
        await emitInvoice({
          partyName: ssForm.supplier,
          items: [{ name: `${ssForm.product.name} — ${ssForm.product.packName}`, description: ssForm.product.description || "", qty, unitPrice: Number(ssForm.unitPrice), total: qty * Number(ssForm.unitPrice) }],
          total: qty * Number(ssForm.unitPrice),
          note: ssForm.note, operationType: "venta",
        });
      }
      setTimeout(() => { setSsSuccess(false); setSsForm({ supplier: "", product: null, productSearch: "", locationId: "", qty: "", unitPrice: "", note: "", status: "Entregado" }); }, 2500);
    } catch (err) {
      setSsError(logAndGetErrorMessage(err, "Error al registrar venta a proveedor:", "Error al registrar la venta."));
    }
    setSsSaving(false);
  };

  const totalSales   = sumTotals(supplierSales);
  const pendingCnt   = supplierSales.filter(r => r.status === "Pendiente").length;
  const deliveredCnt = supplierSales.filter(r => r.status === "Entregado").length;
  const cancelledCnt = supplierSales.filter(r => r.status === "Cancelado").length;

  const [invoiceMsgSupplier, setInvoiceMsgSupplier] = useState("");

  async function emitInvoice({ partyName, items, total, note, operationType }) {
    if (!billing?.razonSocial) {
      setInvoiceMsgSupplier("No se generó comprobante: completa tus Datos de Facturación en el Panel.");
      setTimeout(() => setInvoiceMsgSupplier(""), 4500);
      return;
    }
    try {
      const invoiceNumber = await getNextInvoiceNumber(companyId);
      emitReceiptDocument({
        billing, docType: "PROVEEDOR", partyLabel: "Proveedor", operationType,
        partyName: partyName || "—", items, total, note: note || "", invoiceNumber,
        currencySymbol,
      });
    } catch (err) {
      setInvoiceMsgSupplier(logAndGetErrorMessage(err, "Error al generar comprobante:", "Ocurrió un error al generar el comprobante."));
      setTimeout(() => setInvoiceMsgSupplier(""), 4500);
    }
  }

  async function handleMarkDelivered(sale) {
    setInvoiceMsgSupplier("");
    try {
      await updateSupplierSaleStatus(companyId, sale.id, "Entregado");
      await emitInvoice({
        partyName: sale.supplier,
        items: [{ name: sale.packName ? `${sale.product} — ${sale.packName}` : sale.product, description: sale.description || "", qty: sale.qty, unitPrice: sale.unitPrice, total: sale.total }],
        total: sale.total,
        note: sale.note, operationType: "venta",
      });
    } catch (err) {
      setInvoiceMsgSupplier(logAndGetErrorMessage(err, "Error al marcar entregado / generar comprobante:", "Ocurrió un error al generar el comprobante."));
      setTimeout(() => setInvoiceMsgSupplier(""), 4500);
    }
  }

  // Pide confirmación (ConfirmDialog al final); la cancelación real está en doCancelSale().
  function handleCancelSale(sale) {
    const hasReturn = sale.warehouseProductId && sale.locationId;
    const confirmMsg = hasReturn
      ? `¿Cancelar esta venta? Se devolverán ${sale.qty} ${sale.packName || "empaque(s)"} de "${sale.product}" al almacén (${sale.locationName}).`
      : `¿Cancelar esta venta? Esta venta es de antes de esta función y no tiene datos de almacén guardados, así que el stock NO se devolverá automáticamente — tendrás que agregarlo tú manualmente si corresponde.`;
    setCancelTarget({ sale, hasReturn, message: confirmMsg });
  }
  async function doCancelSale() {
    const { sale, hasReturn } = cancelTarget;
    try {
      await cancelSupplierSale(companyId, sale, userName);
    } catch (err) {
      throw new Error(logAndGetErrorMessage(err, "Error al cancelar venta a proveedor:", "Ocurrió un error al cancelar la venta."));
    }
    // El diálogo se cierra solo; el aviso final solo cuando hay algo que hacer a mano.
    if (!hasReturn) setNotice("Venta marcada como cancelada. Recuerda ajustar el stock manualmente.");
  }

  function handleExportSupplierSales() {
    const rows = supplierSales.map(sale => {
      const base = {
        "Proveedor": sale.supplier || "—",
        "Producto":  sale.product || "",
        "Cantidad":  sale.qty ?? "",
        "Fecha":     sale.date || "",
        "Estado":    sale.status || "",
      };
      if (canViewFinance) {
        base[`Precio Unitario (${currencySymbol})`] = Number((sale.unitPrice ?? 0).toFixed(2));
        base[`Total (${currencySymbol})`]           = Number((sale.total ?? 0).toFixed(2));
      }
      return base;
    });
    exportToExcel(rows, "Invenxio_Ventas_Proveedores", "Ventas a Proveedores");
  }

  // Emparejar por supplierId cuando la fila ya lo tiene (compras/ventas
  // hechas después de 0024, o backfillada porque el nombre coincidía) — así
  // renombrar un proveedor no le "borra" su historial. Las filas viejas que
  // el backfill no pudo resolver (nombre ya distinto al de hoy) siguen
  // cayendo al match por nombre, igual que antes de este arreglo.
  const supplierOrders = selSupplier
    ? transactions.filter(t => t.type === "compra" && (t.supplierId ? t.supplierId === selSupplier.id : t.supplier === selSupplier.name))
    : [];
  const supplierSalesHistory = selSupplier
    ? supplierSales.filter(sale => sale.supplierId ? sale.supplierId === selSupplier.id : sale.supplier === selSupplier.name)
    : [];
  const totalVendido = sumTotals(supplierSalesHistory);

  function closeSupplierDetail() {
    setSelSupplier(null);
    setDetailTab("ventas");
  }

  function goToPurchaseTabFor(supplierName) {
    setPForm(f => ({ ...f, supplier: supplierName }));
    setSupTab("purchase");
    setSelSupplier(null);
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-lg font-bold text-white">Proveedores</h2>
          <p className="text-sm text-slate-400">{suppliers.length} registrados</p>
        </div>
        {canManageSuppliers && (
          <button onClick={() => setShowModal(true)}
            className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-bold text-sm rounded-xl transition-colors shadow-lg shadow-amber-500/20">
            <Plus size={16} /> Nuevo Proveedor
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1 bg-slate-800/60 p-1 rounded-xl border border-slate-700/50 w-fit">
        {[{ id: "list", label: "📋 Proveedores" }, { id: "sales", label: "📤 Venta a Proveedor" }, { id: "purchase", label: "📥 Registrar Compra de Proveedor" }].map(t => (
          <button key={t.id} onClick={() => setSupTab(t.id)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${supTab === t.id ? "bg-amber-500 text-slate-900" : "text-slate-400 hover:text-slate-200"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {supTab === "list" && (
        <SupplierListTab
          suppliers={suppliers} loadingSup={loadingSup} supplierSales={supplierSales}
          canManageSuppliers={canManageSuppliers} canDelete={canDelete}
          onSelectSupplier={setSelSupplier}
          onToggleStatus={handleToggleSupplierStatus}
          onEditSupplier={openEditSupplier}
          onDeleteSupplier={handleDeleteSupplier}
        />
      )}

      {supTab === "sales" && (
        <SupplierSaleTab
          suppliers={suppliers} warehouseLocations={warehouseLocations} stockByProduct={stockByProduct}
          ssForm={ssForm} setSsForm={setSsForm} ssSaving={ssSaving} ssSuccess={ssSuccess} ssError={ssError}
          ssFiltered={ssFiltered} ssFromStock={ssFromStock}
          onSubmit={handleSupplierSale} canManageSuppliers={canManageSuppliers} canViewFinance={canViewFinance}
          supplierSales={supplierSales} loadingSS={loadingSS}
          totalSales={totalSales} pendingCnt={pendingCnt} deliveredCnt={deliveredCnt} cancelledCnt={cancelledCnt}
          invoiceMsgSupplier={invoiceMsgSupplier}
          sunat={{ enabled: sunatEnabled, opts: sunatOpts, setOpts: setSunatOpts, state: sunatState,
            onRetry: () => sunatState?.saleId && runSunat(sunatState.saleId, sunatOpts), onPdf: viewSunatPdf, onClose: () => setSunatState(null) }}
          onMarkDelivered={handleMarkDelivered} onCancelSale={handleCancelSale}
          onExport={handleExportSupplierSales}
        />
      )}

      {supTab === "purchase" && (
        <SupplierPurchaseTab
          suppliers={suppliers} warehouseLocations={warehouseLocations} stockByProduct={stockByProduct}
          pForm={pForm} setPForm={setPForm} pSaving={pSaving} pSuccess={pSuccess} pError={pError} pMsg={pMsg}
          pFiltered={pFiltered}
          onSubmit={handleSupplierPurchase} canManageSuppliers={canManageSuppliers} canViewFinance={canViewFinance}
          warehousePurchases={warehousePurchases}
        />
      )}

      {costAlert && <PurchaseCostAlert info={costAlert.info} currencySymbol={currencySymbol} onDecide={resolveCostAlert} />}

      <SupplierDetailModal
        supplier={selSupplier} onClose={closeSupplierDetail}
        detailTab={detailTab} setDetailTab={setDetailTab}
        supplierOrders={supplierOrders} supplierSalesHistory={supplierSalesHistory} totalVendido={totalVendido}
        canViewFinance={canViewFinance} canManageSuppliers={canManageSuppliers}
        invoiceMsgSupplier={invoiceMsgSupplier}
        onMarkDelivered={handleMarkDelivered} onCancelSale={handleCancelSale}
        onGoToPurchaseTab={() => goToPurchaseTabFor(selSupplier?.name)}
      />

      <SupplierFormModal
        show={showModal} onClose={closeSupplierForm} editSupplier={editSupplier}
        form={form} setForm={setForm} saveError={saveError}
        warehouseProducts={warehouseProducts} saving={saving} onSave={handleSaveSupplier}
      />

      <ConfirmDialog
        open={!!cancelTarget}
        title="Cancelar venta a proveedor"
        message={cancelTarget?.message || ""}
        confirmLabel="Sí, cancelar venta"
        cancelLabel="No, volver"
        loadingLabel="Cancelando…"
        destructive
        onConfirm={doCancelSale}
        onClose={() => setCancelTarget(null)}
      />
      <ConfirmDialog open={!!notice} title="Aviso" message={notice} confirmLabel="Entendido" hideCancel onConfirm={async () => {}} onClose={() => setNotice("")} />

      <ConfirmDialog
        open={!!deleteSupplierTarget}
        title="Eliminar proveedor"
        message={`¿Estás seguro de que quieres eliminar al proveedor "${deleteSupplierTarget?.name}"? Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={confirmDeleteSupplier}
        onClose={() => setDeleteSupplierTarget(null)}
      />
    </div>
  );
};

export default SuppliersModule;
