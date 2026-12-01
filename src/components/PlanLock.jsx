// ─────────────────────────────────────────────────────────────────────────────
// src/components/PlanLock.jsx
// Pantalla de un módulo que el plan actual no incluye (Almacén y Proveedores en el plan Básico): la pestaña se ve,
// pero no se puede usar, y se invita a mejorar el plan. El servidor lo hace cumplir (0058 / 0060); esto solo informa.
// ─────────────────────────────────────────────────────────────────────────────
import { Lock, ArrowUpCircle } from "lucide-react";
import { planFor } from "../config/plans";

export default function PlanLock({ feature, benefits = [], currentPlan, isOwner, onUpgrade }) {
  const upgrade = planFor("completo");
  return (
    <div role="region" aria-label={`${feature} no incluido en tu plan`}
      className="max-w-xl mx-auto text-center bg-slate-800/60 border border-slate-700/50 rounded-2xl px-5 py-10 sm:px-8">
      <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-4">
        <Lock size={22} className="text-amber-400" />
      </div>
      <h2 className="text-lg font-bold text-white">{feature} no está incluido en tu plan {currentPlan.name}</h2>
      <p className="text-sm text-slate-400 mt-2">
        Mejora al plan {upgrade.name} (S/ {upgrade.amountSoles.toFixed(2)} / mes) para usar este módulo.
      </p>
      {benefits.length > 0 && (
        <ul className="mt-4 text-left inline-block space-y-1.5">
          {benefits.map((b) => (
            <li key={b} className="text-xs sm:text-sm text-slate-300 flex items-start gap-2">
              <span className="text-emerald-400 mt-0.5">✓</span><span>{b}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-6">
        {isOwner ? (
          <button type="button" onClick={onUpgrade}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-bold text-sm rounded-lg transition-colors">
            <ArrowUpCircle size={16} /> Mejorar mi plan
          </button>
        ) : (
          <p className="text-xs text-slate-500">Pídele al Dueño de la cuenta que mejore el plan.</p>
        )}
      </div>
      <p className="text-[11px] text-slate-500 mt-4">Tus datos siguen guardados: si mejoras el plan, lo encuentras tal como lo dejaste.</p>
    </div>
  );
}
