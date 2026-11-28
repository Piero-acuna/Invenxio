// ─────────────────────────────────────────────────────────────────────────────
// src/services/firestore/transactions.js — versión Supabase
//
// Las 3 operaciones acá abajo eran runTransaction() en Firestore; ahora son
// llamadas a funciones RPC de Postgres (SECURITY DEFINER + row locks), que
// dan la misma garantía de atomicidad — ver supabase/migrations/0003_functions.sql.
// ─────────────────────────────────────────────────────────────────────────────
import { supabase, assertNoError, rowsToCamel } from "./shared";
import { getLocalDateTimeParams } from "../../utils/localDateTime";

export async function recordPurchase(companyId, {
  supplierId, supplierName, productId, productName, sku, description,
  qty, unitCost, total, note, userName,
  packMode = false, packQty = 0, packName = "", baseUnitName = "",
  newPrice = null, // nuevo precio de venta (decisión de la alerta de costo); null = mantener
}) {
  const { clientDate } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("record_purchase", {
    p_company: companyId,
    p_supplier_id: supplierId || null,
    p_supplier_name: supplierName,
    p_product_id: productId,
    p_product_name: productName,
    p_sku: sku,
    p_description: description || "",
    p_qty: qty,
    p_unit_cost: unitCost,
    p_total: total,
    p_note: note || "",
    p_user_name: userName,
    p_pack_mode: packMode,
    p_pack_qty: packQty,
    p_pack_name: packName,
    p_base_unit_name: baseUnitName,
    p_client_date: clientDate,
    p_new_price: newPrice ?? null,
  });
  assertNoError(error, "recordPurchase");
  return data; // id de la transacción
}

export async function recordWarehousePurchase(companyId, {
  supplierId, supplierName,
  warehouseProductId, warehouseProductName, sku, description,
  locationId, locationName,
  packCount, packName, packQty,
  unitCost, note, userName, newPrice = null,
}) {
  const { clientDate, clientTime } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("record_warehouse_purchase", {
    p_company: companyId,
    p_supplier_id: supplierId || null,
    p_supplier_name: supplierName,
    p_warehouse_product_id: warehouseProductId,
    p_warehouse_product_name: warehouseProductName,
    p_sku: sku,
    p_description: description || "",
    p_location_id: locationId,
    p_location_name: locationName,
    p_pack_count: packCount,
    p_pack_name: packName,
    p_pack_qty: packQty,
    p_unit_cost: unitCost,
    p_note: note || "",
    p_user_name: userName,
    p_client_date: clientDate,
    p_client_time: clientTime,
    p_new_price: newPrice ?? null,
  });
  assertNoError(error, "recordWarehousePurchase");
  return data; // total
}

/**
 * Resumen agregado (ventas/compras de hoy, últimos movimientos, ranking de
 * productos) calculado EN la base de datos — ver
 * 0014_dashboard_summary_and_indexes.sql y useDashboardTransactionsSummary().
 * Reemplaza, solo para el Dashboard, la descarga de la tabla `transactions`
 * completa que antes hacía falta para lo mismo.
 */
export async function getDashboardTransactionsSummary(companyId) {
  const { clientDate } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("dashboard_transactions_summary", {
    p_company: companyId,
    p_client_date: clientDate,
  });
  assertNoError(error, "getDashboardTransactionsSummary");
  return data; // { salesToday, purchasesToday, recent, topProductsAgg }
}

/**
 * Venta completa (carrito) como una sola llamada RPC atómica. Cada ítem
 * puede traer `presentationId` (qué presentación se vendió — Unidad, Pack,
 * "legacy_pack" para productos sin presentaciones propias, o ausente/null
 * para venta simple por unidad) — el multiplicador de unidades a descontar
 * y el precio cobrado los recalcula SIEMPRE el servidor contra
 * products.presentations / pack_qty / price reales, nunca contra `qty` o
 * cualquier precio que mande el carrito (ver record_sale() SQL).
 */
export async function recordSale(companyId, { cartItems, userName, clientName = "Cliente", paymentMethod = "Efectivo", requestId = null }) {
  const cart = cartItems.map((item) => ({
    id: item.id,
    name: item.name,
    sku: item.sku,
    qty: item.qty,
    presentationId: item.presentationId || null,
  }));

  const { clientDate } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("record_sale", {
    p_company: companyId,
    p_cart: cart,
    p_user_name: userName,
    p_client_name: clientName || "Cliente",
    p_payment_method: paymentMethod || "Efectivo",
    p_client_date: clientDate,
    p_request_id: requestId || null,
  });
  assertNoError(error, "recordSale");
  return data; // array de ids de transacción creadas
}

/**
 * Transacciones de venta recién registradas (las que devolvió record_sale), en el orden de `ids`.
 * Es la fuente del comprobante (M-08): lo que realmente quedó guardado en el servidor.
 * Un cajero con registrar_ventas puede leer las ventas de su empresa (RLS transactions_select).
 */
export async function getSaleTransactions(companyId, ids) {
  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  if (list.length === 0) return [];
  const { data, error } = await supabase
    .from("transactions")
    .select("*")
    .eq("company_id", companyId)
    .in("id", list);
  assertNoError(error, "getSaleTransactions");
  const byId = new Map(rowsToCamel(data).map((r) => [r.id, r]));
  return list.map((id) => byId.get(id)).filter(Boolean);
}

/**
 * Ranking de productos vendidos en un rango de fechas (ver
 * 0036_product_sales_ranking.sql). `from` / `to` son "AAAA-MM-DD" locales,
 * inclusivos; null = sin límite. Devuelve [{ key, name, sku, qty, total }]
 * ordenado de más a menos vendido.
 */
export async function getProductSalesRanking(companyId, from = null, to = null) {
  const { data, error } = await supabase.rpc("product_sales_ranking", {
    p_company: companyId,
    p_from: from || null,
    p_to: to || null,
  });
  assertNoError(error, "getProductSalesRanking");
  return (data || []).map(r => ({ ...r, qty: Number(r.qty) || 0, total: Number(r.total) || 0 }));
}

/**
 * Lotes de compra de un producto (el más reciente primero) — ver 0048_purchase_lots_cost.sql.
 * catalog: "inventario" | "almacen". Requiere registrar_compras o ver_metricas_financieras (RLS).
 */
export async function listPurchaseLots(companyId, { catalog, productId, limit = 20 }) {
  const { data, error } = await supabase
    .from("purchase_lots")
    .select("*")
    .eq("company_id", companyId).eq("catalog", catalog).eq("product_id", productId)
    .order("received_at", { ascending: false }).order("created_at", { ascending: false })
    .limit(limit);
  assertNoError(error, "listPurchaseLots");
  return rowsToCamel(data);
}
