// /libro-de-reclamaciones — Libro de Reclamaciones virtual (INDECOPI)
// Formulario propio (no externo) → POST /api/libro-reclamaciones → hoja con N.° correlativo.
import { useState, useCallback } from "react";
import { Loader2, CheckCircle2, AlertCircle, Printer } from "lucide-react";
import LegalLayout, { H2, P, ProviderData } from "./LegalLayout";
import { LEGAL } from "../../config/legal";
import LegalLink from "./LegalLink";
import { useLegalModal } from "./legalModalContext";
import Turnstile from "./Turnstile";

const INPUT = "w-full px-3 py-2.5 bg-slate-800 border border-slate-700 focus:border-amber-500 rounded-lg text-sm text-slate-200 placeholder-slate-600 focus:outline-none";
const LABEL = "block text-xs font-medium text-slate-400 uppercase tracking-wider mb-1.5";

const EMPTY = {
  kind: "reclamo", name: "", docType: "DNI", docNumber: "", address: "", phone: "", email: "",
  isMinor: false, guardianName: "", guardianDoc: "",
  itemType: "servicio", itemDescription: "Suscripción a Invenxio", claimedAmount: "", claimedCurrency: "PEN",
  detail: "", request: "", responseChannel: "email", acceptsTerms: false, website: "",
};

const Field = ({ label, children, hint }) => (
  <div><label className={LABEL}>{label}</label>{children}{hint && <p className="text-[11px] text-slate-500 mt-1">{hint}</p>}</div>
);

const fmt = (iso, opts) => new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", ...opts }).format(new Date(iso));

export default function ComplaintsBookPage() {
  const { inModal, close } = useLegalModal();
  const [f, setF] = useState(EMPTY);
  const [status, setStatus] = useState("idle"); // idle | sending | done
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [captcha, setCaptcha] = useState("");       // token de Turnstile (vacío si no está activado)
  const [captchaReset, setCaptchaReset] = useState(0);
  const onCaptcha = useCallback((t) => setCaptcha(t), []);

  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  async function submit(e) {
    e.preventDefault();
    if (status === "sending") return;
    setError(""); setStatus("sending");
    try {
      const res = await fetch("/api/libro-reclamaciones", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, turnstileToken: captcha || undefined }),
      });
      let data = {};
      try { data = await res.json(); } catch { /* respuesta sin JSON */ }
      if (!res.ok || !data.ok) throw new Error(data.error || "No se pudo registrar la hoja. Inténtalo de nuevo.");
      setSnapshot(f); setResult(data); setStatus("done");
      if (!inModal) window.scrollTo({ top: 0 });
    } catch (err) {
      setError(err.message || "No se pudo registrar la hoja. Inténtalo de nuevo.");
      setStatus("idle");
      setCaptcha(""); setCaptchaReset((n) => n + 1);   // el token de Turnstile es de un solo uso
    }
  }

  if (status === "done" && result && snapshot) {
    const s = snapshot;
    const row = (k, v) => v ? (<div className="flex flex-col sm:flex-row sm:gap-3 py-1.5 border-b border-slate-800 print:border-gray-300"><dt className="sm:w-52 flex-shrink-0 text-xs text-slate-500 print:text-gray-600">{k}</dt><dd className="text-sm text-slate-200 print:text-black whitespace-pre-wrap break-words">{v}</dd></div>) : null;
    return (
      <LegalLayout title="Hoja de Reclamación" updated={false}>
        <div className="flex items-start gap-2 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 rounded-lg p-3 mb-5 text-sm print:hidden">
          <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" />
          <span>
            Tu hoja fue registrada con el N.° <strong>{result.number}</strong>.{" "}
            {result.emailed ? <>Te enviamos una copia a <strong>{s.email}</strong>.</> : <>Guarda o imprime esta hoja como constancia: no pudimos enviarte la copia por correo{LEGAL.email.includes("@") ? <>; escríbenos a {LEGAL.email} si la necesitas.</> : "."}</>}
          </span>
        </div>
        <dl className="bg-slate-900 print:bg-white border border-slate-800 rounded-xl p-4">
          {row("Hoja de reclamación N.°", result.number)}
          {row("Fecha y hora de registro", fmt(result.createdAt, { dateStyle: "long", timeStyle: "short" }))}
          {row("Fecha máxima de respuesta", result.dueAt && fmt(`${result.dueAt}T12:00:00Z`, { dateStyle: "long" }) + " (15 días hábiles)")}
          {row("Tipo", s.kind === "reclamo" ? "Reclamo" : "Queja")}
          {row("Consumidor", s.name)}
          {row("Documento", `${s.docType} ${s.docNumber}`)}
          {row("Domicilio", s.address)}
          {row("Teléfono", s.phone)}
          {row("Correo electrónico", s.email)}
          {s.isMinor && row("Padre, madre o apoderado", `${s.guardianName} (${s.guardianDoc})`)}
          {row(s.itemType === "servicio" ? "Servicio contratado" : "Producto", s.itemDescription)}
          {row("Monto reclamado", s.claimedAmount && `${s.claimedCurrency === "USD" ? "US$" : "S/"} ${s.claimedAmount}`)}
          {row("Detalle", s.detail)}
          {row("Pedido del consumidor", s.request)}
          {row("Medio de respuesta elegido", s.responseChannel === "email" ? "Correo electrónico" : "Domicilio")}
          {row("Proveedor", `${LEGAL.razonSocial} — RUC ${LEGAL.ruc} — ${LEGAL.domicilio}`)}
        </dl>
        <p className="text-xs text-slate-500 mt-3">
          La formulación del reclamo no impide acudir a otras vías de solución de controversias ni es requisito previo para interponer una denuncia ante el INDECOPI.
        </p>
        <div className="flex gap-3 mt-5 print:hidden">
          <button onClick={() => window.print()} className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-bold text-sm rounded-lg">
            <Printer size={15} /> Imprimir / guardar como PDF
          </button>
          {inModal
            ? <button onClick={close} className="px-4 py-2.5 border border-slate-700 text-slate-300 hover:text-white text-sm rounded-lg">Cerrar</button>
            : <a href="/" className="px-4 py-2.5 border border-slate-700 text-slate-300 hover:text-white text-sm rounded-lg">Volver al inicio</a>}
        </div>
      </LegalLayout>
    );
  }

  return (
    <LegalLayout title="Libro de Reclamaciones" updated={false}>
      <P>
        Conforme al Código de Protección y Defensa del Consumidor (Ley N.° 29571), {LEGAL.brand} cuenta con un Libro de
        Reclamaciones virtual. Completa la hoja y, al enviarla, recibirás un número de registro y una copia en tu correo.
      </P>
      <ProviderData />
      <div className="text-xs text-slate-400 bg-slate-900 border border-slate-800 rounded-lg p-3 mb-2 space-y-1">
        <p><strong className="text-slate-300">Reclamo:</strong> disconformidad relacionada con los productos o servicios.</p>
        <p><strong className="text-slate-300">Queja:</strong> malestar o descontento respecto a la atención al público, no relacionado con el producto o servicio.</p>
        <p>La formulación del reclamo no impide acudir a otras vías de solución de controversias ni es requisito previo para interponer una denuncia ante el INDECOPI. Responderemos en un plazo máximo de 15 días hábiles, prorrogable por otro igual cuando la norma lo permita.</p>
      </div>

      <form onSubmit={submit} className="space-y-6 mt-4">
        {/* Honeypot: invisible para personas */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" value={f.website} onChange={set("website")}
               aria-hidden="true" className="absolute -left-[9999px] w-px h-px opacity-0" />

        <section className="space-y-4">
          <H2>1. Identificación del consumidor</H2>
          <Field label="Nombres y apellidos"><input className={INPUT} value={f.name} onChange={set("name")} required maxLength={150} autoComplete="name" /></Field>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Tipo de documento">
              <select className={INPUT} value={f.docType} onChange={set("docType")}>
                <option value="DNI">DNI</option><option value="CE">Carné de extranjería</option>
                <option value="PASAPORTE">Pasaporte</option><option value="RUC">RUC</option>
              </select>
            </Field>
            <div className="sm:col-span-2"><Field label="N.° de documento"><input className={INPUT} value={f.docNumber} onChange={set("docNumber")} required maxLength={20} inputMode={f.docType === "DNI" ? "numeric" : "text"} /></Field></div>
          </div>
          <Field label="Domicilio"><input className={INPUT} value={f.address} onChange={set("address")} required maxLength={250} autoComplete="street-address" /></Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Teléfono"><input className={INPUT} type="tel" value={f.phone} onChange={set("phone")} required maxLength={25} autoComplete="tel" /></Field>
            <Field label="Correo electrónico"><input className={INPUT} type="email" value={f.email} onChange={set("email")} required maxLength={150} autoComplete="email" /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={f.isMinor} onChange={set("isMinor")} className="accent-amber-500" /> Soy menor de edad
          </label>
          {f.isMinor && (
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Padre, madre o apoderado"><input className={INPUT} value={f.guardianName} onChange={set("guardianName")} required maxLength={150} /></Field>
              <Field label="Documento del padre, madre o apoderado"><input className={INPUT} value={f.guardianDoc} onChange={set("guardianDoc")} required maxLength={30} /></Field>
            </div>
          )}
        </section>

        <section className="space-y-4">
          <H2>2. Identificación del bien contratado</H2>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Tipo">
              <select className={INPUT} value={f.itemType} onChange={set("itemType")}>
                <option value="servicio">Servicio</option><option value="producto">Producto</option>
              </select>
            </Field>
            <div className="sm:col-span-2"><Field label="Descripción"><input className={INPUT} value={f.itemDescription} onChange={set("itemDescription")} required maxLength={250} /></Field></div>
          </div>
          <div className="grid grid-cols-3 gap-4">
            <Field label="Moneda">
              <select className={INPUT} value={f.claimedCurrency} onChange={set("claimedCurrency")}><option value="PEN">S/ (soles)</option><option value="USD">US$ (dólares)</option></select>
            </Field>
            <div className="col-span-2"><Field label="Monto reclamado (opcional)"><input className={INPUT} inputMode="decimal" value={f.claimedAmount} onChange={set("claimedAmount")} placeholder="0.00" maxLength={12} /></Field></div>
          </div>
        </section>

        <section className="space-y-4">
          <H2>3. Detalle de la reclamación y pedido del consumidor</H2>
          <Field label="Tipo">
            <div className="flex gap-6 text-sm text-slate-300">
              <label className="flex items-center gap-2"><input type="radio" name="kind" value="reclamo" checked={f.kind === "reclamo"} onChange={set("kind")} className="accent-amber-500" /> Reclamo</label>
              <label className="flex items-center gap-2"><input type="radio" name="kind" value="queja" checked={f.kind === "queja"} onChange={set("kind")} className="accent-amber-500" /> Queja</label>
            </div>
          </Field>
          <Field label="Detalle" hint="Mínimo 20 caracteres. Cuéntanos qué ocurrió, cuándo y cómo."><textarea className={INPUT} rows={5} value={f.detail} onChange={set("detail")} required minLength={20} maxLength={3000} /></Field>
          <Field label="Pedido del consumidor" hint="¿Qué solución esperas?"><textarea className={INPUT} rows={3} value={f.request} onChange={set("request")} required minLength={10} maxLength={2000} /></Field>
          <Field label="¿Cómo prefieres recibir la respuesta?">
            <select className={INPUT} value={f.responseChannel} onChange={set("responseChannel")}>
              <option value="email">Correo electrónico</option><option value="domicilio">Domicilio</option>
            </select>
          </Field>
        </section>

        <label className="flex items-start gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={f.acceptsTerms} onChange={set("acceptsTerms")} required className="accent-amber-500 mt-1" />
          <span>Declaro que la información consignada es veraz y acepto que se trate mis datos para atender esta hoja, conforme a la <LegalLink href="/privacidad" className="text-amber-400 underline">Política de Privacidad</LegalLink>.</span>
        </label>

        <Turnstile onToken={onCaptcha} resetKey={captchaReset} />

        {error && <div className="flex items-start gap-2 text-sm text-red-400"><AlertCircle size={15} className="flex-shrink-0 mt-0.5" />{error}</div>}

        <button type="submit" disabled={status === "sending"}
          className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-900 font-bold text-sm rounded-xl">
          {status === "sending" && <Loader2 size={16} className="animate-spin" />} Enviar hoja de reclamación
        </button>
      </form>
    </LegalLayout>
  );
}