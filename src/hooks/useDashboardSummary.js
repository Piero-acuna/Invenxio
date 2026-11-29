// ─────────────────────────────────────────────────────────────────────────────
// src/hooks/useDashboardSummary.js
//
// Reemplaza, SOLO para el Dashboard, la vieja suscripción a la tabla
// `transactions` COMPLETA (ver DashboardModule.jsx) por una llamada a la
// función agregada dashboard_transactions_summary() — ver
// supabase/migrations/0014_dashboard_summary_and_indexes.sql para el
// porqué. El resto de la app (MovementsModule, SuppliersModule) sigue
// usando useCollection normal sin tocar — esto es específico del
// Dashboard, que es la pantalla que más tiempo suele quedar abierta.
//
// Se re-consulta (con el mismo debounce de 300ms que usa
// subscribeToCollection, ver services/data/shared.js) cada vez que
// cambia algo en `transactions` para esta empresa, para que el resumen
// se mantenga al día en tiempo real igual que antes.
//
// Si la RPC falla por cualquier motivo, esto NUNCA tira la excepción hacia
// arriba — no queremos que un error acá tumbe todo el Dashboard. Se
// degrada mostrando el resumen en ceros/vacío y se loguea el error en
// consola, para que el resto de la pantalla (Almacén, Proveedores,
// Inventario) siga funcionando normal.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect } from "react";
import { getDashboardTransactionsSummary, getProductSalesRanking } from "../services/data/transactions";
import { supabase, uniqueChannelName, subscribeToChannel } from "../services/data/shared";
import { logError } from "../utils/logger";

const EMPTY_SUMMARY = {
  salesToday: { count: 0, total: 0 },
  purchasesToday: { count: 0, total: 0 },
  recent: [],
  topProductsAgg: [],
};

export function useDashboardTransactionsSummary(companyId) {
  // L-07: el resumen se guarda con la empresa a la que pertenece; "cargando" se DERIVA
  // (no hay setState síncrono dentro del efecto). Las re-consultas por Realtime no
  // vuelven a poner "cargando": solo cambia de empresa.
  const [state, setState] = useState({ key: null, summary: EMPTY_SUMMARY });
  const summary = companyId && state.key === companyId ? state.summary : EMPTY_SUMMARY;
  const loading = !!companyId && state.key !== companyId;

  useEffect(() => {
    if (!companyId) return undefined;
    let cancelled = false;

    async function fetchSummary() {
      let next;
      try {
        const data = await getDashboardTransactionsSummary(companyId);
        next = { ...EMPTY_SUMMARY, ...data };
      } catch (err) {
        logError("[useDashboardTransactionsSummary]", err);
        next = EMPTY_SUMMARY;
      }
      if (!cancelled) setState({ key: companyId, summary: next });
    }

    fetchSummary();

    let debounceTimer = null;
    const scheduleFetch = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(fetchSummary, 300);
    };

    function buildChannel() {
      return supabase
        .channel(uniqueChannelName(`transactions_summary:${companyId}`))
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "transactions", filter: `company_id=eq.${companyId}` },
          scheduleFetch
        )
        .subscribe();
    }
    // Resiliencia ante bfcache: ver el comentario largo en shared.js. Sin
    // esto, este era justo el hook que más tiempo pasa montado (el
    // Dashboard suele quedar abierto en una pestaña), así que era el más
    // expuesto a quedarse "ciego" en tiempo real tras un back/forward.
    const unsubscribeChannel = subscribeToChannel({ buildChannel, refetch: fetchSummary });

    return () => {
      cancelled = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubscribeChannel();
    };
  }, [companyId]);

  return [summary, loading];
}

/**
 * Ranking de productos vendidos entre `from` y `to` (AAAA-MM-DD, null = sin
 * límite). `refreshKey` es cualquier valor que cambie cuando entran ventas
 * nuevas (el Dashboard le pasa su resumen en tiempo real) para re-consultar.
 * Igual que el hook de arriba: un error NUNCA tumba el Dashboard — se loguea
 * y se devuelve `error` para que el panel lo muestre.
 */
export function useProductSalesRanking(companyId, from, to, refreshKey) {
  // L-07: igual que arriba — resultado guardado con su consulta (empresa + rango) y
  // "cargando" derivado. Cuando solo cambia `refreshKey` (entró una venta) se
  // re-consulta en silencio, sin parpadeo de "cargando".
  const queryKey = companyId ? `${companyId}|${from ?? ""}|${to ?? ""}` : null;
  const [state, setState] = useState({ key: null, rows: [], error: false });
  const current = queryKey !== null && state.key === queryKey;
  const rows    = current ? state.rows : [];
  const error   = current ? state.error : false;
  const loading = queryKey !== null && !current;

  useEffect(() => {
    if (queryKey === null) return undefined;
    let cancelled = false;
    getProductSalesRanking(companyId, from, to)
      .then(data => { if (!cancelled) setState({ key: queryKey, rows: data, error: false }); })
      .catch(err => { logError("[useProductSalesRanking]", err); if (!cancelled) setState({ key: queryKey, rows: [], error: true }); });
    return () => { cancelled = true; };
  }, [companyId, from, to, refreshKey, queryKey]);

  return [rows, loading, error];
}
