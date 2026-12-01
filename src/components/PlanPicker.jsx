// ─────────────────────────────────────────────────────────────────────────────
// src/components/PlanPicker.jsx
// Selector de plan (Básico / Completo) para la pantalla de pago. Solo elige: el MONTO lo fija el servidor según el
// plan enviado (api/culqi-charge.js) y los límites los hace cumplir la base de datos (0058).
// ─────────────────────────────────────────────────────────────────────────────
import { Check } from "lucide-react";
import { PLANS, PLAN_IDS, planFeatureLines } from "../config/plans";

export default function PlanPicker({ value, onChange, currentTier = null, compact = false, disabled = false }) {
  return (
    <div role="radiogroup" aria-label="Plan" className={`grid gap-2.5 w-full ${compact ? "" : "sm:grid-cols-2 max-w-xl"}`}>
      {PLAN_IDS.map((id) => {
        const p = PLANS[id];
        const selected = value === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(id)}
            className={`text-left rounded-xl border p-3 transition-colors disabled:opacity-60 ${
              selected ? "border-amber-500 bg-amber-500/10" : "border-slate-700 bg-slate-800/40 hover:border-slate-500"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-white">{p.name}</span>
              {currentTier === id && (
                <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded px-1.5 py-0.5">
                  Tu plan
                </span>
              )}
            </div>
            <p className="text-amber-400 font-bold text-base mt-0.5">
              {`S/ ${p.amountSoles.toFixed(2)}`}<span className="text-[11px] font-medium text-slate-400"> / mes</span>
            </p>
            <ul className="mt-2 space-y-1">
              {planFeatureLines(id).map((line) => (
                <li key={line} className="flex items-start gap-1.5 text-[11px] text-slate-300">
                  <Check size={11} className="mt-0.5 flex-shrink-0 text-emerald-400" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </button>
        );
      })}
    </div>
  );
}
