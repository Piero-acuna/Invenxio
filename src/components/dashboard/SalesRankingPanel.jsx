// ─────────────────────────────────────────────────────────────────────────────
// src/components/dashboard/SalesRankingPanel.jsx
//
// "Más vendidos" y "Menos vendidos" del Dashboard, con filtro por FECHA
// (Hoy, 7 días, 30 días, Este mes, Todo, o un rango propio) y edición rápida
// del producto (con confirmación — ver QuickEditProductModal.jsx).
//
// Las cantidades vienen de product_sales_ranking() (0036_product_sales_
// ranking.sql), ya agrupadas por producto para el rango elegido.
// "Menos vendidos" por defecto solo cuenta productos que SÍ vendieron algo en
// el rango (como antes) y nunca repite uno que ya salió en "Más vendidos";
// con "Incluir sin ventas" también aparecen los del catálogo con 0 ventas.
// ─────────────────────────────────────────────────────────────────────────────
import { useMemo, useState } from "react";
import { Trophy, ArrowDownCircle, Calendar, Pencil, Loader2, AlertTriangle } from "lucide-react";
import { useProductSalesRanking } from "../../hooks/useDashboardSummary";
import QuickEditProductModal from "./QuickEditProductModal";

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

const PRESETS = [
  { id: "today", label: "Hoy" },
  { id: "7d",    label: "7 días" },
  { id: "30d",   label: "30 días" },
  { id: "month", label: "Este mes" },
  { id: "all",   label: "Todo" },
  { id: "custom", label: "Rango" },
];

const TONE = {
  emerald: { icon: "text-emerald-400", bar: "bg-emerald-500", badge: "bg-emerald-500/15 text-emerald-400" },
  slate:   { icon: "text-slate-400",   bar: "bg-slate-500",   badge: "bg-slate-700 text-slate-300" },
};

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

export default function SalesRankingPanel({ companyId, products = [], refreshKey, money, canEdit, canViewMoney, currencySymbol }) {
  const [preset, setPreset] = useState("all");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [includeZero, setIncludeZero] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(null);

  const range = useMemo(() => {
    if (preset === "custom") return { from: custom.from || null, to: custom.to || null };
    return presetRange(preset);
  }, [preset, custom]);
  const invalidRange = preset === "custom" && range.from && range.to && range.from > range.to;

  const [rows, loading, error] = useProductSalesRanking(
    companyId, invalidRange ? "9999-12-31" : range.from, invalidRange ? "9999-12-31" : range.to, refreshKey
  );

  const limit = expanded ? 20 : 7;
  const { most, least } = useMemo(
    () => buildRankings(invalidRange ? [] : rows, products, { includeZero, limit }),
    [rows, products, includeZero, limit, invalidRange]
  );
  const maxQty = most[0]?.qty || 1;

  function findProduct(row) {
    return products.find(p => (row.sku && p.sku === row.sku) || (!row.sku && p.name === row.name)) || null;
  }

  const noSalesAtAll = !loading && !error && rows.length === 0;

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* ── Filtro de fechas ── */}
      <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-3 sm:p-4 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 mr-1">
          <Calendar size={13} className="text-amber-400" /> Ventas por fecha
        </span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Período">
          {PRESETS.map(p => (
            <button key={p.id} type="button" onClick={() => setPreset(p.id)} aria-pressed={preset === p.id}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                preset === p.id ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-900 border-slate-700 text-slate-400 hover:border-slate-600 hover:text-slate-200"
              }`}>
              {p.label}
            </button>
          ))}
        </div>
        {preset === "custom" && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <input type="date" aria-label="Desde" value={custom.from} max={custom.to || undefined} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))}
              className="px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-amber-500" />
            <span>a</span>
            <input type="date" aria-label="Hasta" value={custom.to} min={custom.from || undefined} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))}
              className="px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-amber-500" />
          </div>
        )}
        <label className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
          <input type="checkbox" checked={includeZero} onChange={e => setIncludeZero(e.target.checked)} className="accent-amber-500" />
          Incluir sin ventas
        </label>
        {loading && <Loader2 size={13} className="animate-spin text-slate-500" aria-label="Cargando" />}
      </div>

      {invalidRange && (
        <p className="text-xs text-amber-400 bg-amber-500/10 border border-amber-500/30 px-3 py-2 rounded-lg flex items-center gap-1.5">
          <AlertTriangle size={13} /> La fecha "Desde" es posterior a "Hasta".
        </p>
      )}
      {error && (
        <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-lg flex items-center gap-1.5">
          <AlertTriangle size={13} /> No se pudo cargar el ranking de ventas.
        </p>
      )}

      {noSalesAtAll && !invalidRange && !includeZero ? (
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-5 text-center text-xs text-slate-500">
          No hay ventas en este período.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
          <RankList title="Más vendidos" icon={<Trophy size={14} />} tone="emerald" items={most} maxQty={maxQty}
            money={money} canViewMoney={canViewMoney} canEdit={canEdit} onEdit={r => setEditing(findProduct(r))} hasProduct={r => !!findProduct(r)} />
          <RankList title="Menos vendidos" icon={<ArrowDownCircle size={14} />} tone="slate" items={least} maxQty={maxQty}
            money={money} canViewMoney={canViewMoney} canEdit={canEdit} onEdit={r => setEditing(findProduct(r))} hasProduct={r => !!findProduct(r)}
            empty={includeZero ? "Sin productos." : "Sin más productos con ventas en este período."} />
        </div>
      )}

      {(most.length >= 7 || least.length >= 7 || expanded) && (
        <div className="text-center">
          <button type="button" onClick={() => setExpanded(e => !e)} className="text-xs text-amber-400 hover:text-amber-300">
            {expanded ? "Ver menos" : "Ver más (hasta 20)"}
          </button>
        </div>
      )}

      {editing && (
        <QuickEditProductModal
          key={editing.id}
          product={editing} companyId={companyId} currencySymbol={currencySymbol} canEdit={canEdit}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function RankList({ title, icon, tone, items, maxQty, money, canViewMoney, canEdit, onEdit, hasProduct, empty = "Sin datos." }) {
  const t = TONE[tone];
  return (
    <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-4 sm:p-5">
      <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
        <span className={t.icon}>{icon}</span>{title}
      </h3>
      {items.length === 0 ? (
        <p className="text-xs text-slate-500">{empty}</p>
      ) : (
        <div className="space-y-2.5">
          {items.map((p, i) => (
            <div key={p.key + i} className="flex items-center gap-2.5">
              <span className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-bold flex-shrink-0 ${t.badge}`}>{i + 1}</span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-xs text-slate-300 truncate">{p.name}</span>
                  <span className="text-xs font-mono font-semibold text-slate-200 flex-shrink-0">
                    {p.qty}
                    {canViewMoney && p.total > 0 && <span className="text-slate-500 font-normal"> · {money(p.total)}</span>}
                  </span>
                </div>
                <div className="h-1.5 bg-slate-700/50 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full ${t.bar}`} style={{ width: `${p.qty > 0 ? Math.max(4, (p.qty / maxQty) * 100) : 0}%` }} />
                </div>
              </div>
              {canEdit && hasProduct(p) && (
                <button type="button" onClick={() => onEdit(p)} aria-label={`Editar ${p.name}`} title="Editar producto"
                  className="p-1.5 text-slate-500 hover:text-amber-400 hover:bg-slate-700 rounded-lg transition-colors flex-shrink-0">
                  <Pencil size={12} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
