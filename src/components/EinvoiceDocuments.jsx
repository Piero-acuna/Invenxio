// "Comprobantes emitidos" (solo Dueño): libro de comprobantes electrónicos con PDF/XML/CDR,
// nota de crédito, baja y consulta de ticket. Vive en Panel → Facturación.
import { useCallback, useEffect, useState } from "react";
import { FileText, RefreshCw, FileX2, FilePlus2, Download, Clock } from "lucide-react";
import {
  listEinvoiceDocuments, openEinvoicePdf, downloadEinvoiceFile, emitEinvoiceNote, voidEinvoice, checkEinvoiceTicket,
} from "../services/sunat";
import { logAndGetErrorMessage } from "../utils/errors";

const TIPO = { "01": "Factura", "03": "Boleta", "07": "Nota de crédito", "08": "Nota de débito", RA: "Baja", RC: "Resumen" };
const STATUS = {
  accepted: ["Aceptado", "text-emerald-400"], pending: ["Pendiente", "text-amber-400"], rejected: ["Rechazado", "text-red-400"],
  error: ["Con error", "text-red-400"], voided: ["Dado de baja", "text-slate-400"],
};
const CREDIT_OPTIONS = [
  ["01", "Anulación de la operación"], ["06", "Devolución total"], ["02", "Anulación por error en el RUC"], ["03", "Corrección por error en la descripción"],
  ["07", "Devolución por ítem"], ["04", "Descuento global"], ["05", "Descuento por ítem"], ["09", "Disminución en el valor"],
];
const FULL_COPY = ["01", "02", "03", "06"];
const number = (d) => (/^R[AC]-/.test(d.serie) ? `${d.serie}-${d.correlativo}` : `${d.serie}-${String(d.correlativo).padStart(8, "0")}`);
const canAct = (d) => d.status === "accepted" && d.provider === "sunat" && ["01", "03", "07", "08"].includes(d.tipo_doc);

export default function EinvoiceDocuments({ companyId }) {
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [form, setForm] = useState(null); // { mode: "note"|"void", doc, reasonCode, reason, desc, qty, total }

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { setDocs(await listEinvoiceDocuments(companyId)); }
    catch (e) { setError(logAndGetErrorMessage(e, "Error al leer los comprobantes:", "No se pudieron cargar los comprobantes.")); }
    finally { setLoading(false); }
  }, [companyId]);
  // Carga inicial. Se hace aquí (no llamando a load()) porque load() enciende "loading" de forma
  // síncrona y eso, dentro de un efecto, provoca un render en cascada (L-07). `loading` ya parte en true.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await listEinvoiceDocuments(companyId);
        if (!cancelled) setDocs(rows);
      } catch (e) {
        if (!cancelled) setError(logAndGetErrorMessage(e, "Error al leer los comprobantes:", "No se pudieron cargar los comprobantes."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [companyId]);

  const run = async (key, fn) => {
    setBusy(key); setMsg(""); setError("");
    try { await fn(); } catch (e) { setError(logAndGetErrorMessage(e, "Error en comprobantes:", "No se pudo completar la operación.")); }
    finally { setBusy(""); }
  };
  const report = (r, okText) => {
    if (r.ok === false) setError(r.error || "SUNAT no aceptó la operación.");
    else setMsg(r.pending ? (r.message || "SUNAT sigue procesando la baja.") : okText);
  };

  const submit = () => run("form", async () => {
    const f = form;
    if (f.mode === "void") {
      if (!f.reason.trim()) throw new Error("Indica el motivo de la baja.");
      report(await voidEinvoice(companyId, f.doc.id, f.reason.trim()), "Baja aceptada por SUNAT.");
    } else {
      const full = FULL_COPY.includes(f.reasonCode);
      const body = { kind: "07", documentId: f.doc.id, reasonCode: f.reasonCode, reason: f.reason.trim() || undefined, requestId: f.requestId };
      if (!full) {
        if (!f.desc.trim() || !(Number(f.qty) > 0) || !(Number(f.total) > 0)) throw new Error("Indica descripción, cantidad e importe del ítem.");
        body.items = [{ description: f.desc.trim(), qty: Number(f.qty), total: Number(f.total) }];
      }
      report(await emitEinvoiceNote(companyId, body), "Nota de crédito aceptada por SUNAT.");
    }
    setForm(null); await load();
  });

  const openForm = (mode, doc) => setForm({
    mode, doc, reasonCode: "01", reason: "", desc: "", qty: "1", total: "", requestId: crypto.randomUUID(),
  });

  return (
    <div className="mt-4 pt-4 border-t border-slate-800 space-y-3" data-testid="einvoice-docs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-slate-200 text-xs font-semibold"><FileText size={14} className="text-amber-400" /> Comprobantes emitidos</div>
        <button onClick={load} disabled={loading} aria-label="Actualizar" className="text-slate-400 hover:text-slate-200">
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
        </button>
      </div>
      {error && <p role="alert" className="text-[11px] text-red-400">{error}</p>}
      {msg && <p role="status" className="text-[11px] text-emerald-400">{msg}</p>}
      {!loading && docs.length === 0 && !error && <p className="text-[11px] text-slate-500">Aún no hay comprobantes emitidos.</p>}

      <ul className="space-y-1.5">
        {docs.map((d) => {
          const [label, color] = STATUS[d.status] || [d.status, "text-slate-400"];
          const isSummary = d.tipo_doc === "RA" || d.tipo_doc === "RC";
          return (
            <li key={d.id} className="bg-slate-800/60 border border-slate-700/60 rounded-lg p-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-200 font-medium">{TIPO[d.tipo_doc]} {number(d)}</span>
                <span className={color}>{label}</span>
              </div>
              <div className="text-slate-500 mt-0.5">
                {d.client_name || "—"}{!isSummary && ` · S/ ${Number(d.total).toFixed(2)}`}{d.ref_number && ` · ref. ${d.ref_number}`}
              </div>
              {d.status !== "accepted" && d.sunat_message && <div className="text-slate-500 mt-0.5">{d.sunat_message}</div>}
              <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1.5">
                {!isSummary && <button className="text-amber-400 hover:underline" onClick={() => run(`pdf${d.id}`, () => openEinvoicePdf(companyId, d.id))}>PDF</button>}
                {d.hasXml && <button className="text-amber-400 hover:underline inline-flex items-center gap-0.5" onClick={() => run(`x${d.id}`, () => downloadEinvoiceFile(companyId, d.id, "xml", number(d)))}><Download size={10} />XML</button>}
                {d.hasCdr && <button className="text-amber-400 hover:underline inline-flex items-center gap-0.5" onClick={() => run(`c${d.id}`, () => downloadEinvoiceFile(companyId, d.id, "cdr", number(d)))}><Download size={10} />CDR</button>}
                {canAct(d) && ["01", "03"].includes(d.tipo_doc) && (
                  <button className="text-slate-300 hover:underline inline-flex items-center gap-0.5" onClick={() => openForm("note", d)}><FilePlus2 size={10} />Nota de crédito</button>
                )}
                {canAct(d) && (
                  <button className="text-slate-300 hover:underline inline-flex items-center gap-0.5" onClick={() => openForm("void", d)}><FileX2 size={10} />Dar de baja</button>
                )}
                {isSummary && d.status === "pending" && d.ticket && (
                  <button className="text-amber-400 hover:underline inline-flex items-center gap-0.5" disabled={busy === `t${d.id}`}
                    onClick={() => run(`t${d.id}`, async () => { report(await checkEinvoiceTicket(companyId, d.id), "Baja aceptada por SUNAT."); await load(); })}>
                    <Clock size={10} />Consultar ticket
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {form && (
        <div role="dialog" aria-label={form.mode === "void" ? "Dar de baja" : "Nota de crédito"} className="bg-slate-900 border border-slate-700 rounded-lg p-3 space-y-2">
          <p className="text-xs text-slate-200 font-semibold">
            {form.mode === "void" ? `Dar de baja ${number(form.doc)}` : `Nota de crédito sobre ${number(form.doc)}`}
          </p>
          {form.mode === "void" ? (
            <p className="text-[10px] text-slate-500">Solo dentro de los 7 días de la emisión. Pasado ese plazo emite una nota de crédito.</p>
          ) : (
            <>
              <select aria-label="Motivo" value={form.reasonCode} onChange={(e) => setForm({ ...form, reasonCode: e.target.value })}
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2 py-2 text-xs text-slate-200">
                {CREDIT_OPTIONS.map(([c, t]) => <option key={c} value={c}>{t}</option>)}
              </select>
              {!FULL_COPY.includes(form.reasonCode) && (
                <div className="grid grid-cols-3 gap-2">
                  <input aria-label="Descripción del ítem" placeholder="Descripción" value={form.desc} onChange={(e) => setForm({ ...form, desc: e.target.value })} className="col-span-3 bg-slate-800 border border-slate-700 rounded-lg px-2 py-2 text-xs text-slate-200" />
                  <input aria-label="Cantidad" type="number" min="0" step="any" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-2 text-xs text-slate-200" />
                  <input aria-label="Importe con IGV" type="number" min="0" step="0.01" placeholder="Importe con IGV" value={form.total} onChange={(e) => setForm({ ...form, total: e.target.value })} className="col-span-2 bg-slate-800 border border-slate-700 rounded-lg px-2 py-2 text-xs text-slate-200" />
                </div>
              )}
            </>
          )}
          <input aria-label="Motivo o sustento" placeholder={form.mode === "void" ? "Motivo de la baja (obligatorio)" : "Sustento (opcional)"} maxLength={form.mode === "void" ? 100 : 250}
            value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2 py-2 text-xs text-slate-200" />
          <div className="flex gap-2">
            <button onClick={submit} disabled={busy === "form"} className="flex-1 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 text-xs font-semibold rounded-lg">
              {busy === "form" ? "Enviando a SUNAT…" : form.mode === "void" ? "Confirmar baja" : "Emitir nota"}
            </button>
            <button onClick={() => setForm(null)} className="px-3 py-2 text-xs text-slate-400 hover:text-slate-200">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}
