// ─────────────────────────────────────────────────────────────────────────────
// src/components/shared/CostLotsList.jsx
// Historial de lotes de compra de un producto (purchase_lots): fecha, proveedor, costo del lote,
// cuánto queda de cada uno (FIFO, lo calcula la base de datos) y si esa compra cambió el precio.
// Solo para quien ve finanzas (RLS también lo exige). `refreshKey` (ej. el stock) recarga la lista.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from "react";
import { listPurchaseLots } from "../../services/firestoreService";
import { formatMoney } from "../../utils/currency";
import { logError } from "../../utils/logger";

const fmtDate = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("es-PE") : "—");
const num = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

export default function CostLotsList({ companyId, catalog, productId, refreshKey, unitLabel = "und", currencySymbol = "S/" }) {
  const [lots, setLots] = useState(null); // null = cargando
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    listPurchaseLots(companyId, { catalog, productId, limit: 20 })
      .then(r => { if (alive) { setFailed(false); setLots(r || []); } })
      .catch(e => { logError("Error leyendo lotes de compra:", e); if (alive) { setFailed(true); setLots([]); } });
    return () => { alive = false; };
  }, [companyId, catalog, productId, refreshKey]);

  if (lots === null) return <p className="text-[11px] text-slate-500">Cargando lotes…</p>;
  if (failed) return <p className="text-[11px] text-slate-500">No se pudieron cargar los lotes de compra.</p>;
  if (lots.length === 0) return <p className="text-[11px] text-slate-500">Sin lotes de compra registrados todavía. Se crean al comprar a un proveedor.</p>;

  return (
    <div className="space-y-1.5" data-testid="cost-lots">
      {lots.map(l => {
        const cost = Number(l.unitCost), prev = l.prevUnitCost != null ? Number(l.prevUnitCost) : null;
        const pct = prev > 0 ? ((cost - prev) / prev) * 100 : null;
        const priceChanged = l.priceBefore != null && l.priceAfter != null && Number(l.priceBefore) !== Number(l.priceAfter);
        const left = Number(l.remainingQty) || 0;
        const empty = left <= 0;
        return (
          <div key={l.id} className={`rounded-lg border border-slate-700/50 bg-slate-800/60 px-3 py-2 text-xs ${empty ? "opacity-50" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">{fmtDate(l.receivedAt)}{l.supplierName ? ` · ${l.supplierName}` : ""}</span>
              <span className="font-mono font-semibold text-slate-200">{formatMoney(cost, currencySymbol)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 mt-0.5 text-[11px]">
              <span className={empty ? "text-slate-500" : "text-emerald-400"}>Quedan {num(left)} de {num(l.qty)} {l.unitLabel || unitLabel}</span>
              <span className="text-slate-500">
                {pct != null && Math.abs(pct) >= 0.05 && <span className={pct > 0 ? "text-red-400" : "text-emerald-400"}>{pct > 0 ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}%</span>}
                {priceChanged && <span className="ml-2">Precio {formatMoney(l.priceBefore, currencySymbol)} → {formatMoney(l.priceAfter, currencySymbol)}</span>}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
