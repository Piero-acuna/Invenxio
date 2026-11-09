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
import { useState, useMemo } from "react";
import { Plus } from "lucide-react";
import {
  addSupplier, updateSupplier, deleteSupplier,
  recordWarehousePurchase, recordPurchase,
  updateSupplierSaleStatus, sellWarehouseToSupplier, cancelSupplierSale,
  addProduct, addWarehouseProduct, updateWarehouseProduct,
  cleanupZeroStockProductDuplicates, cleanupZeroStockWarehouseDuplicates,
  getNextInvoiceNumber,
} from "../services/firestoreService";
import { exportToExcel } from "../utils/exportExcel";
import { emitReceiptDocument } from "../utils/emitReceiptDocument";
import { logAndGetErrorMessage } from "../utils/errors";
import { logError } from "../utils/logger";
import {
  getBaseProductName, buildDuplicateProductName,
  buildCostVsPriceNote, appendDescriptionNote,
} from "../utils/productDuplicates";
import { useCollection } from "../hooks/useCollection";
import SupplierListTab from "../components/suppliers/SupplierListTab";
import SupplierSaleTab from "../components/suppliers/SupplierSaleTab";
import SupplierPurchaseTab from "../components/suppliers/SupplierPurchaseTab";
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
  products = [],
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
  const [pError,   setPError]   = useState("");
  const [pMsg,     setPMsg]     = useState("");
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

  const handleSupplierPurchase = async () => {
    setPError(""); setPMsg("");
    if (!pForm.supplier || !pForm.product || !pForm.packCount || !pForm.unitCost) return;
    if (pForm.buyMode !== "unidad" && !pForm.locationId) return;
    setPSaving(true);
    try {
      const sup  = suppliers.find(s => s.name === pForm.supplier);
      const qty  = Number(pForm.packCount);
      const cost = Number(pForm.unitCost);
      // Nombre "de familia" del producto elegido — si ya era en sí mismo un
      // duplicado por costo (ej. "Coca Cola 500ml (S/ 3.20)"), esto lo
      // vuelve a llevar a "Coca Cola 500ml" para poder agrupar/limpiar a
      // TODAS sus variantes, no solo a la elegida ahora mismo.
      const baseName = getBaseProductName(pForm.product.name);

      if (pForm.buyMode === "unidad") {
        // ── Compra por unidad → INVENTARIO (tienda) ──────────────────────
        // Si el costo no coincide con el que ya tenía el producto, se crea
        // un producto de inventario nuevo (mismo criterio que "Por
        // Empaque" en Almacén) en vez de sobrescribir el costo del
        // existente — así no se mezclan compras a costos distintos bajo el
        // mismo registro, y la descripción queda anotando si ese costo
        // nuevo deja o no margen contra el precio de venta vigente.
        let targetProduct = pForm.product;
        let msg = "";
        const storedCost = pForm.product.cost != null ? Number(pForm.product.cost) : 0;

        if (!storedCost) {
          // Sin costo previo real (0 o null) — primera compra de este
          // producto: no hace falta duplicar, solo se registra la compra
          // (record_purchase ya deja cost = este costo en products).
          msg = `Compra registrada: ${qty} unidades de "${pForm.product.name}" a ${formatMoney(cost, currencySymbol)} c/u.`;
        } else if (Math.round(storedCost * 100) !== Math.round(cost * 100)) {
          const newName = buildDuplicateProductName(baseName, cost, currencySymbol);
          const costNote = buildCostVsPriceNote(cost, pForm.product.price, currencySymbol);
          const newDescription = appendDescriptionNote(pForm.product.description, costNote);
          const newProductId = await addProduct(companyId, {
            name: newName,
            sku: pForm.product.sku || "",
            description: newDescription,
            category: pForm.product.category || "",
            price: Number(pForm.product.price) || 0,
            cost,
            stock: 0,
            minStock: pForm.product.minStock ?? 0,
            packQty: pForm.product.packQty || null,
          });
          targetProduct = { id: newProductId, name: newName, sku: pForm.product.sku, description: newDescription };
          msg = `⚠️ El costo ingresado (${formatMoney(cost, currencySymbol)}) no coincide con el registrado para "${pForm.product.name}" (${formatMoney(storedCost, currencySymbol)}). Se creó un nuevo producto de inventario: "${newName}" y la compra se registró ahí.${costNote ? ` ${costNote}` : ""}`;
        } else {
          msg = `✅ El costo coincide con el registrado (${formatMoney(cost, currencySymbol)} por unidad).`;
        }

        const total = qty * cost;
        await recordPurchase(companyId, {
          supplierId: sup?.id || "", supplierName: pForm.supplier,
          productId: targetProduct.id, productName: targetProduct.name, sku: targetProduct.sku || "",
          description: targetProduct.description || pForm.product.description || "",
          qty, unitCost: cost, total, note: pForm.note, userName,
        });

        // Si alguna variante hermana de este producto se quedó en 0 stock
        // (por esta compra apuntando a la otra variante, o por ventas
        // previas), se borra permanentemente — solo si otra variante
        // (la que se acaba de comprar, u otra) sigue con stock.
        try {
          const removed = await cleanupZeroStockProductDuplicates(companyId, baseName);
          if (removed > 0) msg += ` Se eliminó permanentemente ${removed} producto${removed === 1 ? "" : "s"} duplicado${removed === 1 ? "" : "s"} de "${baseName}" que se había${removed === 1 ? "" : "n"} quedado en 0 stock.`;
        } catch (cleanupErr) {
          logError("Error limpiando duplicados de inventario sin stock:", cleanupErr);
        }

        setPSuccess(true);
        setPMsg(msg);
        await emitInvoice({
          partyName: pForm.supplier,
          items: [{ name: targetProduct.name, description: targetProduct.description || pForm.product.description || "", qty, unitPrice: cost, total }],
          total, note: pForm.note, operationType: "compra",
        });
      } else {
        // ── Compra por empaque → ALMACÉN ──────────────────────────────────
        const loc = warehouseLocations.find(l => l.id === pForm.locationId);
        let targetProduct = pForm.product;
        let msg = "";
        const storedCost = pForm.product.cost != null ? Number(pForm.product.cost) : null;

        if (storedCost === null) {
          await updateWarehouseProduct(companyId, pForm.product.id, { cost });
          msg = `Costo de referencia registrado: ${formatMoney(cost, currencySymbol)} por ${pForm.product.packName}.`;
        } else if (Math.round(storedCost * 100) !== Math.round(cost * 100)) {
          const newName = buildDuplicateProductName(baseName, cost, currencySymbol);
          const costNote = buildCostVsPriceNote(cost, pForm.product.unitPrice, currencySymbol);
          const newDescription = appendDescriptionNote(pForm.product.description, costNote);
          // addWarehouseProduct devuelve el id (string) del nuevo producto,
          // no un objeto.
          const newProductId = await addWarehouseProduct(companyId, {
            name: newName,
            sku: pForm.product.sku || "",
            description: newDescription,
            packName: pForm.product.packName,
            packQty: pForm.product.packQty,
            unitPrice: pForm.product.unitPrice || null,
            cost,
          });
          targetProduct = { id: newProductId, name: newName, sku: pForm.product.sku, description: newDescription, packName: pForm.product.packName, packQty: pForm.product.packQty };
          msg = `⚠️ El costo ingresado (${formatMoney(cost, currencySymbol)}) no coincide con el registrado para "${pForm.product.name}" (${formatMoney(storedCost, currencySymbol)}). Se creó un nuevo producto de almacén: "${newName}" y la compra se registró ahí.${costNote ? ` ${costNote}` : ""}`;
        } else {
          msg = `✅ El costo coincide con el registrado (${formatMoney(cost, currencySymbol)} por ${pForm.product.packName}).`;
        }

        const total = await recordWarehousePurchase(companyId, {
          supplierId: sup?.id || "", supplierName: pForm.supplier,
          warehouseProductId: targetProduct.id, warehouseProductName: targetProduct.name, sku: targetProduct.sku || "",
          description: targetProduct.description || pForm.product.description || "",
          locationId: pForm.locationId, locationName: loc?.name || "",
          packCount: qty, packName: targetProduct.packName, packQty: targetProduct.packQty,
          unitCost: cost, note: pForm.note, userName,
        });

        // Misma limpieza que arriba, pero para variantes de almacén (el
        // stock ahí es la suma de warehouse_stock en todas sus ubicaciones).
        try {
          const removed = await cleanupZeroStockWarehouseDuplicates(companyId, baseName);
          if (removed > 0) msg += ` Se eliminó permanentemente ${removed} producto${removed === 1 ? "" : "s"} de almacén duplicado${removed === 1 ? "" : "s"} de "${baseName}" que se había${removed === 1 ? "" : "n"} quedado en 0 stock.`;
        } catch (cleanupErr) {
          logError("Error limpiando duplicados de almacén sin stock:", cleanupErr);
        }

        setPSuccess(true);
        setPMsg(msg);
        await emitInvoice({
          partyName: pForm.supplier,
          items: [{ name: `${targetProduct.name} — ${targetProduct.packName}`, description: targetProduct.description || pForm.product.description || "", qty, unitPrice: cost, total }],
          total, note: pForm.note, operationType: "compra",
        });
      }
      setTimeout(() => { setPSuccess(false); setPMsg(""); setPForm({ supplier: "", buyMode: "empaque", product: null, productSearch: "", locationId: "", packCount: "", unitCost: "", note: "" }); }, 5000);
    } catch (err) {
      setPError(logAndGetErrorMessage(err, "Error al registrar compra a proveedor:", "Error al registrar la compra."));
    }
    setPSaving(false);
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
      await sellWarehouseToSupplier(companyId, {
        warehouseProductId: ssForm.product.id, warehouseProductName: ssForm.product.name, sku: ssForm.product.sku || "",
        description: ssForm.product.description || "",
        locationId: ssForm.locationId, locationName: loc?.name || "",
        packCount: qty, packName: ssForm.product.packName, packQty: ssForm.product.packQty,
        unitPricePerPack: Number(ssForm.unitPrice), supplierId: sup?.id || "", supplierName: ssForm.supplier,
        note: ssForm.note, userName, status: ssForm.status,
      });
      setSsSuccess(true);
      if (ssForm.status === "Entregado") {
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
