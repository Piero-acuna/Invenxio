// Configuración de facturación electrónica SUNAT (solo Dueño). Vive dentro de Panel → Facturación.
import { useEffect, useState } from "react";
import { FileCheck2, Save, RefreshCw, CheckCircle, AlertCircle, Trash2 } from "lucide-react";
import { getEinvoiceSettings, saveEinvoiceSettings, deleteEinvoiceSettings } from "../services/sunat";
import { logAndGetErrorMessage } from "../utils/errors";
import { isRuc } from "../utils/sunatValidation";

const EMPTY = {
  enabled: false, provider: "sunat", environment: "beta", apiToken: "", hasToken: false,
  solUser: "", solPassword: "", hasSolPassword: false, certificate: "", certFileName: "", certPassword: "", hasCertificate: false, certSubject: "", certExpiresAt: null, ruc: "", razonSocial: "", nombreComercial: "",
  direccion: "", ubigeo: "", departamento: "", provincia: "", distrito: "", serieBoleta: "B001", serieFactura: "F001", igvIncluded: true,
};

function Field({ label, value, onChange, placeholder, type = "text", maxLength }) {
  return (
    <div>
      <label className="block text-[10px] text-slate-500 uppercase tracking-wider mb-1">{label}</label>
      <input type={type} value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500/60" />
    </div>
  );
}

export default function EinvoiceSettings({ companyId }) {
  const [form, setForm] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);

  useEffect(() => {
    let alive = true;
    getEinvoiceSettings(companyId)
      .then((s) => { if (alive) setForm({ ...EMPTY, ...s, apiToken: "" }); })
      .catch((e) => { if (alive) setError(logAndGetErrorMessage(e, "Error al leer la facturación electrónica:", "No se pudo cargar la configuración.")); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [companyId]);

  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setSaved(false); };
  const direct = form.provider === "sunat";

  // Lee el .pfx como base64 (el archivo no sale del navegador sin cifrarse: viaja por HTTPS y se guarda cifrado).
  function pickCertificate(file) {
    if (!file) return;
    if (file.size > 200_000) return setError("El certificado es demasiado grande (máx. 200 KB).");
    const reader = new FileReader();
    reader.onload = () => {
      const b64 = String(reader.result).split(",")[1] || "";
      setForm((f) => ({ ...f, certificate: b64, certFileName: file.name })); setSaved(false); setError("");
    };
    reader.onerror = () => setError("No se pudo leer el archivo del certificado.");
    reader.readAsDataURL(file);
  }

  async function handleDelete() {
    setSaving(true); setError("");
    try {
      const s = await deleteEinvoiceSettings(companyId);
      setForm({ ...EMPTY, ...s, apiToken: "", solPassword: "", certificate: "", certPassword: "" });
      setConfirmDel(false); setSaved(false);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al borrar la configuración SUNAT:", "No se pudo borrar la configuración."));
    }
    setSaving(false);
  }

  async function handleSave() {
    setError("");
    if (form.ruc && !isRuc(form.ruc)) return setError("El RUC del negocio no es válido (11 dígitos).");
    if (form.enabled && !direct && !form.hasToken && !form.apiToken.trim()) return setError("Pega el token de tu proveedor para activar la facturación electrónica.");
    if (form.enabled && direct) {
      if (!form.solUser.trim() || (!form.hasSolPassword && !form.solPassword)) return setError("Indica el usuario y la clave SOL (usuario secundario) para emitir directo a SUNAT.");
      if (!form.hasCertificate && !form.certificate) return setError("Sube tu certificado digital (.pfx) para firmar los comprobantes.");
    }
    if (form.certificate && !form.certPassword) return setError("Escribe la contraseña del certificado.");
    setSaving(true);
    try {
      const s = await saveEinvoiceSettings(companyId, form);
      setForm({ ...EMPTY, ...s, apiToken: "", solPassword: "", certificate: "", certPassword: "" });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(logAndGetErrorMessage(e, "Error al guardar la facturación electrónica:", "No se pudo guardar."));
    }
    setSaving(false);
  }

  if (loading) return <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><RefreshCw size={12} className="animate-spin" />Cargando facturación electrónica…</p>;

  return (
    <div className="space-y-3 pt-3 mt-1 border-t border-slate-700/60">
      <h4 className="text-xs font-bold text-white flex items-center gap-1.5"><FileCheck2 size={13} className="text-emerald-400" />Facturación electrónica SUNAT</h4>
      <div className="grid grid-cols-1 gap-1.5">
        {[
          { id: "sunat", title: "Directo a SUNAT (gratis)", desc: "Sin intermediarios ni costo por comprobante. Necesitas tu certificado digital (.pfx) y un usuario SOL secundario." },
          { id: "apisperu", title: "Proveedor APIsPERU", desc: "Ellos firman y envían por ti. Plan gratis de 200 comprobantes al mes; el certificado lo subes en su panel." },
        ].map((o) => (
          <button key={o.id} type="button" onClick={() => set("provider", o.id)}
            className={`text-left p-2.5 rounded-lg border transition-colors ${form.provider === o.id ? "bg-emerald-500/10 border-emerald-500/60" : "bg-slate-800 border-slate-700 hover:border-slate-500"}`}>
            <div className="text-[11px] font-semibold text-white">{o.title}</div>
            <div className="text-[10px] text-slate-400 leading-snug">{o.desc}</div>
          </button>
        ))}
      </div>
      {error && <div className="flex items-start gap-2 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-[11px] text-red-400"><AlertCircle size={12} className="flex-shrink-0 mt-0.5" />{error}</div>}

      <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
        <input type="checkbox" checked={form.enabled} onChange={(e) => set("enabled", e.target.checked)} className="accent-emerald-500" />
        Activar facturación electrónica
      </label>
      <div className="grid grid-cols-2 gap-1.5">
        {[{ id: "beta", label: "Pruebas (beta)" }, { id: "produccion", label: "Producción" }].map((o) => (
          <button key={o.id} type="button" onClick={() => set("environment", o.id)}
            className={`px-2 py-2 rounded-lg text-[11px] font-semibold border transition-colors ${form.environment === o.id ? "bg-emerald-500 border-emerald-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-500"}`}>{o.label}</button>
        ))}
      </div>
      {direct ? (
        <div className="space-y-2 p-2.5 bg-slate-800/60 border border-slate-700 rounded-lg">
          <p className="text-[10px] text-slate-400 leading-snug">
            {form.environment === "beta"
              ? "Modo pruebas: usa usuario MODDATOS y clave MODDATOS; en SUNAT beta cualquier certificado vale. "
              : "Producción: usuario SOL secundario con perfil «Envío de comprobantes electrónicos» y tu certificado vigente registrado en SUNAT. "}
            Todo se guarda cifrado en el servidor.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Usuario SOL" value={form.solUser} onChange={(v) => set("solUser", v.toUpperCase())} placeholder="MODDATOS" maxLength={20} />
            <Field label={form.hasSolPassword ? "Clave SOL (guardada)" : "Clave SOL"} value={form.solPassword} onChange={(v) => set("solPassword", v)} placeholder={form.hasSolPassword ? "•••••• (vacío = conservar)" : "MODDATOS"} type="password" />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 uppercase tracking-wider mb-1">Certificado digital (.pfx / .p12)</label>
            <input type="file" accept=".pfx,.p12,application/x-pkcs12" onChange={(e) => pickCertificate(e.target.files?.[0])}
              className="w-full text-[11px] text-slate-300 file:mr-2 file:py-1.5 file:px-2.5 file:rounded-md file:border-0 file:bg-slate-700 file:text-slate-200" />
            {form.certFileName && <p className="text-[10px] text-emerald-400 mt-1">Listo para subir: {form.certFileName}</p>}
            {!form.certFileName && form.hasCertificate && (
              <p className="text-[10px] text-emerald-400 mt-1">
                Certificado guardado{form.certSubject ? `: ${form.certSubject}` : ""}{form.certExpiresAt ? ` · vence ${String(form.certExpiresAt).slice(0, 10)}` : ""}
              </p>
            )}
          </div>
          {(form.certificate || !form.hasCertificate) && (
            <Field label="Contraseña del certificado" value={form.certPassword} onChange={(v) => set("certPassword", v)} placeholder="Contraseña del .pfx" type="password" />
          )}
        </div>
      ) : (
        <Field label={form.hasToken ? "Token del proveedor (guardado — déjalo vacío para conservarlo)" : "Token del proveedor"} value={form.apiToken} onChange={(v) => set("apiToken", v)} placeholder="eyJ0eXAiOiJKV1Qi…" type="password" />
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label="RUC del negocio" value={form.ruc} onChange={(v) => set("ruc", v.replace(/\D/g, ""))} placeholder="20123456789" maxLength={11} />
        <Field label="Razón social" value={form.razonSocial} onChange={(v) => set("razonSocial", v)} placeholder="MI EMPRESA S.A.C." />
      </div>
      <Field label="Dirección fiscal" value={form.direccion} onChange={(v) => set("direccion", v)} placeholder="Av. Ejemplo 123" />
      <div className="grid grid-cols-2 gap-2">
        <Field label="Ubigeo (6 dígitos)" value={form.ubigeo} onChange={(v) => set("ubigeo", v.replace(/\D/g, ""))} placeholder="150101" maxLength={6} />
        <Field label="Distrito" value={form.distrito} onChange={(v) => set("distrito", v)} placeholder="LIMA" />
        <Field label="Provincia" value={form.provincia} onChange={(v) => set("provincia", v)} placeholder="LIMA" />
        <Field label="Departamento" value={form.departamento} onChange={(v) => set("departamento", v)} placeholder="LIMA" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Serie de boletas" value={form.serieBoleta} onChange={(v) => set("serieBoleta", v.toUpperCase())} placeholder="B001" maxLength={4} />
        <Field label="Serie de facturas" value={form.serieFactura} onChange={(v) => set("serieFactura", v.toUpperCase())} placeholder="F001" maxLength={4} />
      </div>
      <label className="flex items-start gap-2 text-[11px] text-slate-400 cursor-pointer leading-snug">
        <input type="checkbox" checked={form.igvIncluded} onChange={(e) => set("igvIncluded", e.target.checked)} className="accent-emerald-500 mt-0.5" />
        Mis precios ya incluyen IGV (18%). Desmárcalo si tus precios son sin IGV y se les debe sumar.
      </label>
      <button onClick={handleSave} disabled={saving}
        className="w-full flex items-center justify-center gap-1.5 py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold text-xs rounded-lg transition-colors">
        {saving ? <RefreshCw size={13} className="animate-spin" /> : saved ? <CheckCircle size={13} /> : <Save size={13} />}
        {saved ? "Guardado" : "Guardar facturación electrónica"}
      </button>
      {!confirmDel ? (
        <button onClick={() => setConfirmDel(true)} disabled={saving}
          className="w-full flex items-center justify-center gap-1.5 py-2 text-[11px] text-red-400 hover:text-red-300 border border-red-500/30 hover:border-red-500/50 rounded-lg transition-colors">
          <Trash2 size={12} /> Borrar configuración SUNAT
        </button>
      ) : (
        <div role="alertdialog" aria-label="Confirmar borrado" className="p-2.5 bg-red-500/10 border border-red-500/30 rounded-lg space-y-2">
          <p className="text-[11px] text-red-300 leading-snug">Se borrarán el RUC, usuario y clave SOL, certificado y token guardados. Los comprobantes ya emitidos se conservan.</p>
          <div className="flex gap-2">
            <button onClick={handleDelete} disabled={saving} className="flex-1 py-2 bg-red-500 hover:bg-red-400 disabled:bg-slate-700 text-white text-xs font-semibold rounded-lg">Sí, borrar</button>
            <button onClick={() => setConfirmDel(false)} className="px-3 py-2 text-xs text-slate-400 hover:text-slate-200">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}
