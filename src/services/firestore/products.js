// ─────────────────────────────────────────────────────────────────────────────
// src/services/firestore/products.js — versión Supabase
// El ajuste de stock (adjustProductStock) ahora es una función RPC atómica
// (ver supabase/migrations/0003_functions.sql) en vez de un runTransaction.
// ─────────────────────────────────────────────────────────────────────────────
import { supabase, paramsToSnake, assertNoError, rowsToCamel, uniqueChannelName, subscribeToChannel, createRetrier } from "./shared";
import { getLocalDateTimeParams } from "../../utils/localDateTime";
import { logError } from "../../utils/logger";

export async function addProduct(companyId, product) {
  const payload = { ...paramsToSnake(product), company_id: companyId };
  const { data, error } = await supabase.from("products").insert(payload).select("id").single();
  assertNoError(error, "addProduct");
  return data.id;
}

export async function updateProduct(companyId, productId, data) {
  const { error } = await supabase
    .from("products")
    .update(paramsToSnake(data))
    .eq("id", productId)
    .eq("company_id", companyId);
  assertNoError(error, "updateProduct");
}

/**
 * Igual que updateProduct, pero LANZA si no se actualizó ninguna fila. Con RLS,
 * un UPDATE sin permiso (o de un producto ya borrado) no da error: simplemente
 * afecta 0 filas — y la UI mostraría "guardado" sin que nada cambiara. Usar
 * donde el usuario espera confirmación real (ej. edición rápida del Dashboard).
 */
export async function updateProductChecked(companyId, productId, data) {
  const { data: rows, error } = await supabase
    .from("products")
    .update(paramsToSnake(data))
    .eq("id", productId)
    .eq("company_id", companyId)
    .select("id");
  assertNoError(error, "updateProductChecked");
  if (!rows || rows.length === 0) {
    throw new Error("No se pudo guardar: el producto no existe o no tienes permiso para editarlo.");
  }
}

export async function deleteProduct(companyId, productId) {
  const { error } = await supabase.from("products").delete().eq("id", productId).eq("company_id", companyId);
  assertNoError(error, "deleteProduct");
}

/**
 * Suscripción al historial de UN producto (equivalente a la subcolección
 * history/ de Firestore, ahora filtrada por product_id).
 */
export function subscribeToProductHistory(companyId, productId, onData, maxEntries = 50, onError = null) {
  let cancelled = false;
  const retrier = createRetrier(() => fetchAll(), () => cancelled);   // M-07: reintenta con espera creciente

  async function fetchAll() {
    let rows;
    try {
      const { data, error } = await supabase
        .from("product_history")
        .select("*")
        .eq("company_id", companyId)
        .eq("product_id", productId)
        .order("created_at", { ascending: false })
        .limit(maxEntries);
      if (error) throw error;
      rows = data;
    } catch (error) {
      logError("[supabase] subscribeToProductHistory:", error);
      if (!cancelled) { onError?.(error); retrier.failed(); }
      return;
    }
    if (!cancelled) { retrier.ok(); onData(rowsToCamel(rows)); onError?.(null); }
  }

  fetchAll();
  let debounceTimer = null;
  const scheduleFetch = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(fetchAll, 300);
  };
  function buildChannel() {
    return supabase
      .channel(uniqueChannelName(`product_history:${productId}`))
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "product_history", filter: `product_id=eq.${productId}` },
        scheduleFetch
      )
      .subscribe();
  }
  const unsubscribeChannel = subscribeToChannel({ buildChannel, refetch: fetchAll });

  return () => {
    cancelled = true;
    retrier.stop();
    if (debounceTimer) clearTimeout(debounceTimer);
    unsubscribeChannel();
  };
}
/**
 * Borra permanentemente las variantes de `baseName` (producto duplicado por
 * un costo de compra distinto — ver utils/productDuplicates.js) que se
 * quedaron en 0 stock, siempre que alguna otra variante hermana siga
 * teniendo stock. RPC con SECURITY DEFINER (ver
 * 0012_cleanup_zero_stock_duplicates.sql) porque quien registra la compra
 * no necesariamente tiene el permiso 'eliminar_registros' que exige el
 * borrado manual normal. Devuelve cuántos productos se borraron.
 */
export async function cleanupZeroStockProductDuplicates(companyId, baseName) {
  const { data, error } = await supabase.rpc("cleanup_zero_stock_products", {
    p_company: companyId,
    p_base_name: baseName,
  });
  assertNoError(error, "cleanupZeroStockProductDuplicates");
  return data || 0;
}

/** Ajuste manual de stock — RPC atómica con row-lock (ver 0003_functions.sql). */
export async function adjustProductStock(companyId, productId, { type, qty, user }) {
  const { clientDate } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("adjust_product_stock", {
    p_company: companyId,
    p_product_id: productId,
    p_type: type,
    p_qty: qty,
    p_user_name: user,
    p_client_date: clientDate,
  });
  assertNoError(error, "adjustProductStock");
  return data; // nuevo stock
}
