// ─────────────────────────────────────────────────────────────────────────────
// src/services/data/shared.js
//
// Adaptador Supabase. Conserva las mismas funciones exportadas que tenía el
// adaptador original de Firestore (por eso la carpeta se llamaba "firestore";
// desde L-07 es "data"): así NINGÚN componente de la UI (que importa desde "../services/dataService")
// tiene que cambiar una sola línea.
//
// Piezas clave de este adaptador:
//   1. rowToCamel / paramsToSnake — Postgres devuelve snake_case
//      (company_id, min_stock, ...) y toda la UI espera camelCase
//      (companyId, minStock, ...), igual que los devolvía Firestore. Este
//      archivo hace esa conversión automáticamente en cada lectura/escritura
//      para que el resto del código no note la diferencia.
//   2. subscribeToCollection — mismo contrato que el onSnapshot de Firestore:
//      recibe (companyId, tabla, onData, orderField) y devuelve una función
//      `unsubscribe`. Internamente hace un SELECT inicial + un canal de
//      Realtime (postgres_changes) que vuelve a pedir los datos ante
//      cualquier INSERT/UPDATE/DELETE de esa tabla para esa empresa.
// ─────────────────────────────────────────────────────────────────────────────
import { supabase } from "../../lib/supabaseClient";
import { logError } from "../../utils/logger";

export { supabase };

// ── camelCase ⇄ snake_case (solo llaves de primer nivel — los campos jsonb
//    como `billing` o `permissions` se guardan y devuelven TAL CUAL, sin
//    tocar sus llaves internas, porque son objetos opacos para la capa de
//    datos, no columnas). ─────────────────────────────────────────────────
const snakeToCamelStr = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const camelToSnakeStr = (s) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

export function rowToCamel(row) {
  if (!row || typeof row !== "object") return row;
  const out = {};
  for (const k of Object.keys(row)) out[snakeToCamelStr(k)] = row[k];
  // Compatibilidad con el shape que usaba Firestore: { id, ...datos }.
  // Postgres ya devuelve "id" tal cual, así que no hace falta nada extra.
  return out;
}

export function rowsToCamel(rows) {
  return (rows || []).map(rowToCamel);
}

export function paramsToSnake(obj) {
  if (!obj || typeof obj !== "object") return obj;
  const out = {};
  for (const k of Object.keys(obj)) out[camelToSnakeStr(k)] = obj[k];
  return out;
}

/** Lanza si Supabase devolvió error — mismo patrón que un throw de Firestore. */
export function assertNoError(error, context) {
  if (error) {
    logError(`[supabase] ${context}:`, error);
    throw new Error(error.message || `Error en ${context}`);
  }
}

// ── Nombres de canal ÚNICOS por suscripción ─────────────────────────────
// BUG QUE ESTO EVITA: si dos canales se crean con el MISMO nombre de topic
// mientras el anterior todavía no terminó de cerrarse (ej. React StrictMode
// desmonta y remonta un componente muy rápido, o dos componentes distintos
// se suscriben a la misma tabla a la vez), el cliente de Supabase Realtime
// detecta el topic repetido y devuelve el canal VIEJO ya suscrito en vez de
// crear uno nuevo. Llamar `.on()` sobre un canal ya suscrito lanza:
// "cannot add `postgres_changes` callbacks ... after `subscribe()`" — un
// error no capturado que tira abajo el render de React (pantalla blanca).
// La solución recomendada por Supabase es simple: que el nombre del topic
// sea único por cada suscripción activa, no solo por tabla+empresa.
let channelSeq = 0;
export const uniqueChannelName = (base) => `${base}:${Date.now()}:${channelSeq++}`;

// ═══════════════════════════════════════════════════════════════════════════
// Resiliencia ante bfcache (Back/Forward Cache)
//
// PROBLEMA: cuando el usuario navega hacia atrás/adelante, el navegador
// puede congelar la página entera en memoria (bfcache) en vez de destruirla
// — y para poder hacerlo, CIERRA el WebSocket de Supabase Realtime por su
// cuenta (es una restricción del propio bfcache, no un bug nuestro: una
// página con un socket abierto puede quedar excluida del bfcache a menos
// que el socket se cierre al congelarla). El componente de React NO se
// desmonta en este proceso — la página completa queda pausada tal cual
// estaba — así que el cleanup normal de useEffect (el `return () => ...`
// de cada subscribeTo*) NUNCA se dispara. El canal queda "vivo" en el
// estado de JS pero con el socket ya muerto: el cliente deja de recibir
// actualizaciones en tiempo real sin ningún aviso, y si el navegador lo
// mata de forma abrupta en vez de un cierre limpio, Supabase puede tardar
// en notar la desconexión del lado del servidor (la "conexión fantasma"
// que se ve en el dashboard de Supabase).
//
// SOLUCIÓN: los eventos `pagehide`/`pageshow` del navegador SÍ se disparan
// en el ciclo de vida del bfcache (a diferencia del unmount de React), y
// `event.persisted === true` distingue "la página va/viene del bfcache" de
// un cierre de pestaña real:
//   • pagehide (persisted): se cierra el canal A PROPÓSITO, antes de que
//     el navegador lo mate solo — así el servidor recibe un cierre limpio
//     en vez de dejar una conexión fantasma.
//   • pageshow (persisted): la página se restauró desde el bfcache con el
//     canal ya cerrado — se crea uno NUEVO. Nunca hay duplicados porque
//     (a) el viejo ya se removió explícitamente en pagehide, y (b)
//     uniqueChannelName() igual garantiza un topic distinto por canal. Se
//     dispara además un refetch inmediato, porque cualquier cambio
//     ocurrido mientras la página estuvo congelada se perdió por completo
//     (no había conexión para recibirlo).
//
// subscribeToChannel() envuelve ese ciclo para que cada suscripción del
// proyecto lo tenga gratis, sin repetir esta lógica en cada archivo.
// `buildChannel` crea y suscribe un canal nuevo (debe devolverlo ya
// `.subscribe()`ado); `refetch` es la función que vuelve a pedir los datos
// actuales cuando se restaura desde bfcache.
export function subscribeToChannel({ buildChannel, refetch }) {
  let channel = buildChannel();

  function handlePageHide(event) {
    if (event.persisted && channel) {
      supabase.removeChannel(channel);
      channel = null;
    }
  }

  function handlePageShow(event) {
    if (event.persisted) {
      if (!channel) channel = buildChannel();
      refetch();
    }
  }

  window.addEventListener("pagehide", handlePageHide);
  window.addEventListener("pageshow", handlePageShow);

  // Limpieza real: se llama tanto en un unmount normal de React como desde
  // pagehide cuando la página NO va al bfcache (persisted === false, ej.
  // cierre de pestaña) — en ese caso el propio removeChannel de más abajo
  // en cada subscribeTo*() ya se encarga; acá solo se retiran los
  // listeners y se cierra el canal si seguía abierto.
  return function cleanup() {
    window.removeEventListener("pagehide", handlePageHide);
    window.removeEventListener("pageshow", handlePageShow);
    if (channel) {
      supabase.removeChannel(channel);
      channel = null;
    }
  };
}

// ── Timestamps: Postgres pone `now()` solo. Para nuevos inserts, dejamos que
//    la columna default/trigger lo genere; NO mandamos created_at/updated_at
//    en los payloads de insert/update (a diferencia de Firestore, donde
//    serverTimestamp() se pasaba explícito en cada escritura).

// ── Reintento con espera creciente (M-07) ─────────────────────────────────
// Antes, si la primera carga fallaba (corte de red, 5xx, JWT vencido) solo se registraba el error:
// la UI se quedaba en "cargando" para siempre y nunca se volvía a intentar. Ahora cada fallo
// avisa a la UI (`onError`) y se reintenta a los 2 s, 4 s, 8 s… (máx. 60 s) hasta lograrlo o
// hasta que se cancele la suscripción. Al lograrlo se avisa `onError(null)`.
export const RETRY_BASE_MS = 2000;
export const RETRY_MAX_MS = 60000;
export const retryDelay = (attempt) => Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(attempt, 10));

export function createRetrier(run, isCancelled) {
  let attempts = 0;
  let timer = null;
  return {
    /** Programa un reintento (si no hay ya uno pendiente). */
    failed() {
      if (timer || isCancelled()) return;
      const delay = retryDelay(attempts++);
      timer = setTimeout(() => { timer = null; if (!isCancelled()) run(); }, delay);
    },
    /** Una carga salió bien: se reinicia la espera. */
    ok() { attempts = 0; if (timer) { clearTimeout(timer); timer = null; } },
    stop() { if (timer) { clearTimeout(timer); timer = null; } },
  };
}

/**
 * Suscripción en tiempo real a una colección de la empresa — mismo contrato
 * que el subscribeToCollection original de Firestore: (companyId, colName,
 * onData, orderField) → unsubscribe(). `onError(error|null)` es opcional: se llama con el error cuando
 * una carga falla (se reintenta sola, ver createRetrier) y con null cuando vuelve a funcionar.
 */
export function subscribeToCollection(companyId, table, onData, orderField = "createdAt", limit = null, onError = null) {
  const tableName = camelToSnakeStr(table);
  const orderCol = camelToSnakeStr(orderField);
  let cancelled = false;
  let currentData = [];

  // PostgREST corta SIEMPRE en 1000 filas (max-rows). Sin `limit` se pagina de 1000 en
  // 1000 para no perder en silencio las filas siguientes (clientes con catálogos grandes).
  const PAGE = 1000;
  const retrier = createRetrier(() => fetchAll(), () => cancelled);
  async function fetchAll() {
    const rows = [];
    try {
      for (let from = 0; ; from += PAGE) {
        const want = limit ? Math.min(PAGE, limit - rows.length) : PAGE;
        if (want <= 0) break;
        const { data, error } = await supabase
          .from(tableName)
          .select("*")
          .eq("company_id", companyId)
          .order(orderCol, { ascending: false })
          .order("id", { ascending: true })          // desempate estable entre páginas
          .range(from, from + want - 1);
        if (error) throw error;
        rows.push(...data);
        if (data.length < want) break;
      }
    } catch (error) {
      logError(`[supabase] subscribeToCollection(${tableName}):`, error);
      if (!cancelled) { onError?.(error); retrier.failed(); }
      return;
    }
    if (!cancelled) {
      retrier.ok();
      currentData = rowsToCamel(rows);
      onData(currentData);
      onError?.(null);
    }
  }

  fetchAll();

  // PERF-01: Manejo incremental de eventos de Realtime.
  // En vez de re-descargar la tabla entera por cada INSERT/UPDATE/DELETE,
  // se aplica el cambio directamente sobre el array local `currentData`.
  // Esto reduce el tráfico de red de O(N) a O(1) por evento.
  function handleRealtimeEvent(payload) {
    if (cancelled) return;
    const { eventType } = payload;

    if (eventType === "INSERT" && payload.new) {
      const newRow = rowToCamel(payload.new);
      // Insertar al inicio (order desc por created_at) y respetar el limit
      currentData = [newRow, ...currentData.filter(r => r.id !== newRow.id)];   // sin duplicar si ya llegó por refetch
      if (limit && currentData.length > limit) currentData = currentData.slice(0, limit);
    } else if (eventType === "UPDATE" && payload.new) {
      const updated = rowToCamel(payload.new);
      const idx = currentData.findIndex(r => r.id === updated.id);
      if (idx >= 0) {
        currentData = [...currentData];
        currentData[idx] = updated;
      } else {
        // Row not in local data (could be new from another filter), refetch
        fetchAll();
        return;
      }
    } else if (eventType === "DELETE" && payload.old) {
      const deletedId = payload.old.id;
      currentData = currentData.filter(r => r.id !== deletedId);
    } else {
      // Evento desconocido o sin payload — fallback a refetch completo
      fetchAll();
      return;
    }

    onData([...currentData]);
  }

  function buildChannel() {
    return supabase
      .channel(uniqueChannelName(`${tableName}:${companyId}`))
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: tableName, filter: `company_id=eq.${companyId}` },
        handleRealtimeEvent
      )
      .subscribe();
  }
  const unsubscribeChannel = subscribeToChannel({ buildChannel, refetch: fetchAll });

  return () => {
    cancelled = true;
    retrier.stop();
    unsubscribeChannel();
  };
}

/**
 * Suscripción en tiempo real a UNA fila (equivalente a onSnapshot de un
 * doc() de Firestore) — usada para companies/{id} y meta/subscription.
 */
export function subscribeToRow(table, matchColumn, matchValue, onData, onError = null) {
  let cancelled = false;
  const retrier = createRetrier(() => fetchOne(), () => cancelled);

  async function fetchOne() {
    let row;
    try {
      const { data, error } = await supabase
        .from(table)
        .select("*")
        .eq(matchColumn, matchValue)
        .maybeSingle();
      if (error) throw error;
      row = data;
    } catch (error) {
      logError(`[supabase] subscribeToRow(${table}):`, error);
      if (!cancelled) { onError?.(error); retrier.failed(); }
      return;
    }
    if (!cancelled) {
      retrier.ok();
      onData(row ? rowToCamel(row) : null);
      onError?.(null);
    }
  }

  fetchOne();

  let debounceTimer = null;
  const scheduleFetch = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(fetchOne, 300);
  };

  function buildChannel() {
    return supabase
      .channel(uniqueChannelName(`${table}:${matchColumn}:${matchValue}`))
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table, filter: `${matchColumn}=eq.${matchValue}` },
        scheduleFetch
      )
      .subscribe();
  }
  const unsubscribeChannel = subscribeToChannel({ buildChannel, refetch: fetchOne });

  return () => {
    cancelled = true;
    retrier.stop();
    if (debounceTimer) clearTimeout(debounceTimer);
    unsubscribeChannel();
  };
}
