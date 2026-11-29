// Selector (antes de cobrar) y resultado (después) de la emisión electrónica SUNAT en la venta.
import { FileCheck2, Loader2, AlertTriangle, CheckCircle, FileText, RefreshCw } from "lucide-react";

const inputCls = "w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-emerald-500/60";

/** Opciones previas a cobrar. `value` = { on, tipoDoc, numDoc, name, address }. */
export function SunatOptions({ value, onChange, total, currencySymbol }) {
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div className="mb-4 p-3 bg-emerald-500/5 border border-emerald-500/30 rounded-xl space-y-2">
      <label className="flex items-center gap-2 text-xs font-semibold text-emerald-300 cursor-pointer">
        <input type="checkbox" checked={value.on} onChange={(e) => set({ on: e.target.checked })} className="accent-emerald-500" />
        <FileCheck2 size={13} />Emitir comprobante electrónico SUNAT
      </label>
      {value.on && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            {[{ id: "03", label: "Boleta" }, { id: "01", label: "Factura" }].map((o) => (
              <button key={o.id} type="button" onClick={() => set({ tipoDoc: o.id })}
                className={`py-1.5 rounded-lg text-[11px] font-semibold border ${value.tipoDoc === o.id ? "bg-emerald-500 border-emerald-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300"}`}>{o.label}</button>
            ))}
          </div>
          <input className={inputCls} inputMode="numeric" maxLength={11} value={value.numDoc} onChange={(e) => set({ numDoc: e.target.value.replace(/\D/g, "") })}
            placeholder={value.tipoDoc === "01" ? "RUC del cliente (11 dígitos)" : `DNI del cliente (obligatorio desde ${currencySymbol} 700)`} />
          <input className={inputCls} maxLength={200} value={value.name} onChange={(e) => set({ name: e.target.value })}
            placeholder={value.tipoDoc === "01" ? "Razón social del cliente" : "Nombre del cliente (opcional)"} />
          {value.tipoDoc === "01" && (
            <input className={inputCls} maxLength={250} value={value.address} onChange={(e) => set({ address: e.target.value })} placeholder="Dirección del cliente (opcional)" />
          )}
          {value.tipoDoc === "03" && total >= 700 && !value.numDoc && (
            <p className="text-[10px] text-amber-400 flex items-start gap-1"><AlertTriangle size={11} className="mt-0.5 flex-shrink-0" />Esta venta supera {currencySymbol} 700: SUNAT exige DNI del cliente en la boleta.</p>
          )}
        </div>
      )}
    </div>
  );
}

/** Resultado de la emisión (persiste hasta cerrarse; permite reintentar sin volver a vender). */
export function SunatResult({ state, onRetry, onPdf, onClose }) {
  if (!state) return null;
  const { status, result, busy } = state;
  if (status === "emitting") {
    return <div className="py-2 px-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-xs text-emerald-300 flex items-center gap-2"><Loader2 size={13} className="animate-spin" />Emitiendo comprobante a SUNAT…</div>;
  }
  const ok = result?.ok;
  const doc = result?.document;
  return (
    <div className={`py-2 px-3 rounded-lg text-xs border space-y-1.5 ${ok ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300" : "bg-red-500/10 border-red-500/30 text-red-300"}`}>
      <div className="flex items-start gap-2">
        {ok ? <CheckCircle size={13} className="flex-shrink-0 mt-0.5" /> : <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />}
        <div>
          {ok ? <b>{doc.number} aceptado por SUNAT</b> : <b>No se pudo emitir el comprobante{doc?.number ? ` (${doc.number})` : ""}</b>}
          {!ok && <div>{result?.error || "Error desconocido."}</div>}
          {!ok && !result?.retryable && <div className="opacity-80">Corrige los datos del cliente y reintenta.</div>}
          {ok && doc?.message && <div className="opacity-80">{doc.message}</div>}
        </div>
      </div>
      <div className="flex gap-2">
        {ok && <button onClick={onPdf} disabled={busy} className="flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-500 text-slate-900 font-semibold disabled:opacity-60"><FileText size={11} />Ver PDF</button>}
        {!ok && <button onClick={onRetry} disabled={busy} className="flex items-center gap-1 px-2 py-1 rounded-md bg-red-500 text-white font-semibold disabled:opacity-60"><RefreshCw size={11} className={busy ? "animate-spin" : ""} />Reintentar</button>}
        <button onClick={onClose} className="px-2 py-1 rounded-md border border-slate-600 text-slate-300">Cerrar</button>
      </div>
    </div>
  );
}
