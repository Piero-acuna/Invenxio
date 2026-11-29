// ─────────────────────────────────────────────────────────────────────────────
// src/utils/salesRanking.js
//
// Funciones puras del panel "Más / Menos vendidos" (SalesRankingPanel.jsx). Viven
// aparte para que el componente exporte solo componentes (L-07: Fast Refresh) y
// para poder probarlas sin React.
// ─────────────────────────────────────────────────────────────────────────────

const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Rango [from, to] (AAAA-MM-DD, local) para cada preset. */
export function presetRange(id, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const back = (days) => { const d = new Date(today); d.setDate(d.getDate() - days); return d; };
  switch (id) {
    case "today": return { from: iso(today), to: iso(today) };
    case "7d":    return { from: iso(back(6)), to: iso(today) };
    case "30d":   return { from: iso(back(29)), to: iso(today) };
    case "month": return { from: iso(new Date(today.getFullYear(), today.getMonth(), 1)), to: iso(today) };
    case "all":   return { from: null, to: null };
    default:      return null;
  }
}

/**
 * Arma las dos listas a partir del ranking del servidor.
 * Pura (sin React) para poder probarla.
 */
export function buildRankings(rows, products, { includeZero, limit }) {
  const sorted = [...rows].sort((a, b) => b.qty - a.qty);
  const most = sorted.slice(0, Math.min(limit, sorted.length));
  const mostKeys = new Set(most.map(r => r.key));
  let pool = sorted.filter(r => !mostKeys.has(r.key));
  if (includeZero) {
    const soldKeys = new Set(rows.map(r => r.key));
    const zero = (products || [])
      .filter(p => !soldKeys.has(p.sku || p.name))
      .map(p => ({ key: p.sku || p.name, name: p.name, sku: p.sku || null, qty: 0, total: 0 }));
    pool = [...pool, ...zero];
  }
  // El #1 de "menos vendidos" es el de menos unidades.
  const least = pool.sort((a, b) => a.qty - b.qty || String(a.name).localeCompare(String(b.name))).slice(0, limit);
  return { most, least };
}
