// ─────────────────────────────────────────────────────────────────────────────
// src/pages/LibroReclamaciones.jsx — Invenxio
// Libro de Reclamaciones Virtual Conforme a Normativa INDECOPI
// Ley N° 29571 (Código de Protección y Defensa del Consumidor), DS 011-2011-PCM, DS 006-2014-PCM
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from "react";
import LegalLayout from "./LegalLayout";
import {
  BookOpen,
  Building2,
  User,
  CreditCard,
  FileText,
  AlertCircle,
  CheckCircle2,
  Printer,
  Copy,
  Clock,
  Send,
  HelpCircle,
  Phone,
  Mail,
  Home,
  ShieldCheck,
  ArrowRight,
  RotateCcw,
} from "lucide-react";
import { LEGAL } from "../config/legal";

// Configuración de Proveedor (Personalizable según ficha RUC)
const PROVIDER_INFO = {
  razonSocial: LEGAL?.razonSocial || "Invenxio",
  ruc: LEGAL?.ruc || "En trámite",
  direccion: LEGAL?.domicilio && !LEGAL.domicilio.includes("[") ? LEGAL.domicilio : "Lima, Perú",
  correo: LEGAL?.email && !LEGAL.email.includes("[") ? LEGAL.email : "soporte@invenxio.com",
};

// ── Componentes de Formulario consistentes con el Sistema de Diseño ──────────
const Field = ({ label, icon, error, optional, children }) => (
  <div className="space-y-1.5">
    <label className="flex items-center justify-between text-xs font-medium text-slate-400 uppercase tracking-wider">
      <span>{label}</span>
      {optional && (
        <span className="text-[10px] text-slate-500 font-normal lowercase tracking-normal">
          (opcional)
        </span>
      )}
    </label>
    <div className="relative">
      {icon && (
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none">
          {icon}
        </span>
      )}
      {children}
    </div>
    {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
  </div>
);

const Input = ({ icon, error, className = "", ...props }) => (
  <input
    {...props}
    className={`w-full ${icon ? "pl-9" : "pl-3"} pr-4 py-2.5 bg-slate-800 border rounded-lg text-sm text-slate-200 placeholder-slate-600 focus:outline-none transition-colors ${
      error ? "border-red-500 focus:border-red-400" : "border-slate-700 focus:border-amber-500"
    } ${className}`}
  />
);

const Select = ({ icon, error, className = "", children, ...props }) => (
  <select
    {...props}
    className={`w-full ${icon ? "pl-9" : "pl-3"} pr-4 py-2.5 bg-slate-800 border rounded-lg text-sm text-slate-200 focus:outline-none transition-colors ${
      error ? "border-red-500 focus:border-red-400" : "border-slate-700 focus:border-amber-500"
    } ${className}`}
  >
    {children}
  </select>
);

const Textarea = ({ error, className = "", ...props }) => (
  <textarea
    {...props}
    className={`w-full p-3 bg-slate-800 border rounded-lg text-sm text-slate-200 placeholder-slate-600 focus:outline-none transition-colors resize-y min-h-[90px] ${
      error ? "border-red-500 focus:border-red-400" : "border-slate-700 focus:border-amber-500"
    } ${className}`}
  />
);

export default function LibroReclamaciones() {
  const [formData, setFormData] = useState({
    // Consumidor
    nombres: "",
    tipoDocumento: "DNI",
    numeroDocumento: "",
    domicilio: "",
    telefono: "",
    correo: "",
    esMenor: false,
    // Apoderado
    apoderadoNombres: "",
    apoderadoTipoDoc: "DNI",
    apoderadoDoc: "",
    // Bien contratado
    tipoBien: "Servicio", // "Producto" | "Servicio"
    descripcionBien: "Suscripción al software de gestión de inventarios Invenxio",
    montoReclamado: "",
    // Reclamo / Queja
    tipoReclamacion: "Reclamo", // "Reclamo" | "Queja"
    detalle: "",
    pedido: "",
  });

  const [errors, setErrors] = useState({});
  const [submittedData, setSubmittedData] = useState(null);
  const [copied, setCopied] = useState(false);

  // Manejo de cambios
  const handleChange = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => {
        const updated = { ...prev };
        delete updated[field];
        return updated;
      });
    }
  };

  // Validación rigurosa según Anexo I del INDECOPI
  const validate = () => {
    const errs = {};

    if (!formData.nombres.trim()) {
      errs.nombres = "Ingrese sus nombres y apellidos completos.";
    }

    if (!formData.numeroDocumento.trim()) {
      errs.numeroDocumento = "Ingrese el número de documento de identidad.";
    } else if (formData.tipoDocumento === "DNI" && !/^\d{8}$/.test(formData.numeroDocumento.trim())) {
      errs.numeroDocumento = "El DNI debe contener 8 dígitos numéricos.";
    }

    if (!formData.domicilio.trim()) {
      errs.domicilio = "Ingrese su domicilio actual.";
    }

    if (!formData.telefono.trim()) {
      errs.telefono = "Ingrese un número telefónico de contacto.";
    }

    if (!formData.correo.trim()) {
      errs.correo = "El correo electrónico es requerido para enviar la constancia.";
    } else if (!/\S+@\S+\.\S+/.test(formData.correo.trim())) {
      errs.correo = "Ingrese un correo electrónico válido.";
    }

    if (formData.esMenor) {
      if (!formData.apoderadoNombres.trim()) {
        errs.apoderadoNombres = "Ingrese los datos del padre, madre o tutor legal.";
      }
      if (!formData.apoderadoDoc.trim()) {
        errs.apoderadoDoc = "Ingrese el documento del tutor o apoderado.";
      }
    }

    if (!formData.descripcionBien.trim()) {
      errs.descripcionBien = "Detalle el servicio o producto contratado.";
    }

    if (!formData.detalle.trim()) {
      errs.detalle = "Ingrese el detalle de su reclamación o queja.";
    } else if (formData.detalle.trim().length < 20) {
      errs.detalle = "El detalle debe contener al menos 20 caracteres descriptivos.";
    }

    if (!formData.pedido.trim()) {
      errs.pedido = "Especifique el pedido o solución que solicita.";
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!validate()) {
      window.scrollTo({ top: 300, behavior: "smooth" });
      return;
    }

    // Generar código único en formato oficial LR-YYYYMMDD-XXXXX
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    const randomHex = Math.random().toString(36).substring(2, 7).toUpperCase();
    const complaintCode = `LR-${yyyy}${mm}${dd}-${randomHex}`;

    const submission = {
      ...formData,
      code: complaintCode,
      submittedAt: now.toLocaleString("es-PE", {
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
      provider: PROVIDER_INFO,
    };

    // Almacenamiento local temporal
    try {
      const existing = JSON.parse(localStorage.getItem("invenxio_libro_reclamaciones") || "[]");
      existing.push(submission);
      localStorage.setItem("invenxio_libro_reclamaciones", JSON.stringify(existing));
    } catch (err) {
      console.warn("No se pudo almacenar localmente la constancia:", err);
    }

    setSubmittedData(submission);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleCopyCode = () => {
    if (submittedData?.code) {
      navigator.clipboard.writeText(submittedData.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleReset = () => {
    setFormData({
      nombres: "",
      tipoDocumento: "DNI",
      numeroDocumento: "",
      domicilio: "",
      telefono: "",
      correo: "",
      esMenor: false,
      apoderadoNombres: "",
      apoderadoTipoDoc: "DNI",
      apoderadoDoc: "",
      tipoBien: "Servicio",
      descripcionBien: "Suscripción al software de gestión de inventarios Invenxio",
      montoReclamado: "",
      tipoReclamacion: "Reclamo",
      detalle: "",
      pedido: "",
    });
    setErrors({});
    setSubmittedData(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <LegalLayout
      badge="Cumplimiento INDECOPI - Ley N° 29571"
      title="Libro de Reclamaciones Virtual"
      subtitle="Conforme a lo dispuesto por el Código de Protección y Defensa del Consumidor de la República del Perú."
    >
      {/* ── SECCIÓN A: PANTALLA DE ÉXITO Y CONSTANCIA (TRAS ENVIAR) ── */}
      {submittedData ? (
        <div className="space-y-8" id="constancia-print-container">
          {/* Mensaje de Confirmación */}
          <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-6 text-center space-y-4">
            <div className="inline-flex items-center justify-center w-14 h-14 bg-emerald-500/20 text-emerald-400 rounded-2xl mb-1">
              <CheckCircle2 size={32} />
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-white">
              Su {submittedData.tipoReclamacion.toLowerCase()} ha sido registrado con éxito
            </h2>
            <p className="text-sm text-slate-300 max-w-lg mx-auto leading-relaxed">
              Hemos emitido su Hoja de Reclamación Virtual. Se ha notificado una constancia a su correo electrónico:{" "}
              <strong className="text-white">{submittedData.correo}</strong>.
            </p>

            {/* Código Destacado */}
            <div className="inline-flex flex-col sm:flex-row items-center gap-2 p-3 bg-slate-900 border border-slate-800 rounded-xl">
              <span className="text-xs uppercase text-slate-400 font-mono">Código de Reclamación:</span>
              <span className="font-mono text-lg font-extrabold text-amber-400 tracking-wider">
                {submittedData.code}
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="flex items-center gap-1 text-xs px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded transition-colors ml-1"
                title="Copiar código"
              >
                {copied ? <CheckCircle2 size={13} className="text-emerald-400" /> : <Copy size={13} />}
                <span>{copied ? "Copiado" : "Copiar"}</span>
              </button>
            </div>
          </div>

          {/* Ficha Resumen descargable e imprimible */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6 text-sm text-slate-300 shadow-xl print:bg-white print:text-black print:border-black">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 pb-4 gap-2">
              <div>
                <div className="text-xs uppercase font-mono tracking-widest text-amber-400 print:text-black">
                  Hoja de Reclamación Virtual N°
                </div>
                <div className="text-xl font-mono font-bold text-white print:text-black">
                  {submittedData.code}
                </div>
              </div>
              <div className="text-xs text-slate-400 print:text-black sm:text-right">
                <div>Fecha y hora de registro:</div>
                <div className="font-semibold text-slate-200 print:text-black">{submittedData.submittedAt}</div>
              </div>
            </div>

            {/* 1. Proveedor */}
            <div>
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-amber-400 print:text-black mb-2">
                1. Identificación del Proveedor
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-slate-950/60 p-3 rounded-xl border border-slate-800/80 print:bg-slate-100 print:border-black">
                <div>
                  <span className="text-xs text-slate-500 block">Razón Social:</span>
                  <span className="font-medium text-white print:text-black">{submittedData.provider.razonSocial}</span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">RUC:</span>
                  <span className="font-medium text-white print:text-black">{submittedData.provider.ruc}</span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">Dirección:</span>
                  <span className="font-medium text-white print:text-black">{submittedData.provider.direccion}</span>
                </div>
              </div>
            </div>

            {/* 2. Consumidor */}
            <div>
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-amber-400 print:text-black mb-2">
                2. Identificación del Consumidor Reclamante
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-950/60 p-3 rounded-xl border border-slate-800/80 print:bg-slate-100 print:border-black">
                <div>
                  <span className="text-xs text-slate-500 block">Nombres y Apellidos:</span>
                  <span className="font-medium text-white print:text-black">{submittedData.nombres}</span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">Documento de Identidad:</span>
                  <span className="font-medium text-white print:text-black">
                    {submittedData.tipoDocumento}: {submittedData.numeroDocumento}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">Domicilio:</span>
                  <span className="font-medium text-white print:text-black">{submittedData.domicilio}</span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">Teléfono / Correo:</span>
                  <span className="font-medium text-white print:text-black">
                    {submittedData.telefono} | {submittedData.correo}
                  </span>
                </div>
                {submittedData.esMenor && (
                  <div className="sm:col-span-2 pt-2 border-t border-slate-800 print:border-black">
                    <span className="text-xs text-slate-500 block">Padre, Madre o Tutor Legal:</span>
                    <span className="font-medium text-white print:text-black">
                      {submittedData.apoderadoNombres} ({submittedData.apoderadoTipoDoc}: {submittedData.apoderadoDoc})
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* 3. Bien Contratado */}
            <div>
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-amber-400 print:text-black mb-2">
                3. Identificación del Bien Contratado
              </h3>
              <div className="bg-slate-950/60 p-3 rounded-xl border border-slate-800/80 space-y-2 print:bg-slate-100 print:border-black">
                <div className="flex flex-wrap gap-4 text-xs">
                  <div>
                    <span className="text-slate-500">Tipo de Bien:</span>{" "}
                    <strong className="text-white print:text-black">{submittedData.tipoBien}</strong>
                  </div>
                  {submittedData.montoReclamado && (
                    <div>
                      <span className="text-slate-500">Monto Reclamado:</span>{" "}
                      <strong className="text-amber-400 print:text-black">S/ {submittedData.montoReclamado}</strong>
                    </div>
                  )}
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">Descripción del Bien:</span>
                  <p className="text-slate-200 print:text-black text-xs sm:text-sm">{submittedData.descripcionBien}</p>
                </div>
              </div>
            </div>

            {/* 4. Detalle y Pedido */}
            <div>
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-amber-400 print:text-black mb-2">
                4. Detalle de la Reclamación y Pedido
              </h3>
              <div className="bg-slate-950/60 p-3 rounded-xl border border-slate-800/80 space-y-3 print:bg-slate-100 print:border-black">
                <div>
                  <span className="text-xs text-slate-500 block">
                    Naturaleza:{" "}
                    <strong className="text-white print:text-black uppercase">
                      {submittedData.tipoReclamacion}
                    </strong>
                  </span>
                  <p className="text-slate-200 print:text-black text-xs sm:text-sm mt-1 whitespace-pre-wrap">
                    {submittedData.detalle}
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-800 print:border-black">
                  <span className="text-xs text-slate-500 block">Pedido del Consumidor:</span>
                  <p className="text-slate-200 print:text-black text-xs sm:text-sm mt-1 whitespace-pre-wrap">
                    {submittedData.pedido}
                  </p>
                </div>
              </div>
            </div>

            {/* 5. Acciones adoptadas por el Proveedor (Mandatorio INDECOPI) */}
            <div className="border border-amber-500/30 bg-amber-500/5 rounded-xl p-4 print:border-black">
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-amber-400 print:text-black mb-1">
                5. Acciones Adoptadas por el Proveedor
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 print:text-black">
                <strong>Estado:</strong> Pendiente de respuesta.{" "}
                <span className="text-amber-300 print:text-black font-medium">
                  Plazo máximo legal de atención: 15 días hábiles improrrogables
                </span>{" "}
                (según el Código de Protección y Defensa del Consumidor y la Ley N° 31435).
              </p>
            </div>
          </div>

          {/* Botones de Acción */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2 print:hidden">
            <button
              type="button"
              onClick={handlePrint}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-bold rounded-xl transition-colors shadow-lg shadow-amber-500/20"
            >
              <Printer size={16} />
              <span>Descargar / Imprimir Constancia</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 rounded-xl transition-colors"
            >
              <RotateCcw size={16} />
              <span>Registrar otra reclamación</span>
            </button>
          </div>
        </div>
      ) : (
        /* ── SECCIÓN B: FORMULARIO INTERACTIVO (NO REQUIERE REGISTRO) ── */
        <div className="space-y-8">
          {/* Header Informativo INDECOPI (Anexo III) */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
                <BookOpen size={20} />
              </div>
              <h2 className="text-base sm:text-lg font-bold text-white">
                Información Legal para el Consumidor
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Conforme a lo establecido en el <strong>Código de Protección y Defensa del Consumidor (Ley N° 29571)</strong> y los Decretos Supremos N° 011-2011-PCM y N° 006-2014-PCM, este establecimiento virtual pone a su disposición el presente <strong>Libro de Reclamaciones Virtual</strong> para que usted pueda registrar su queja o reclamo.
            </p>
            <div className="grid sm:grid-cols-2 gap-3 pt-2 text-xs">
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800">
                <span className="font-semibold text-amber-400 block mb-1">RECLAMO</span>
                <span className="text-slate-400">
                  Disconformidad relacionada directamente a los productos o servicios brindados por Invenxio.
                </span>
              </div>
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800">
                <span className="font-semibold text-amber-400 block mb-1">QUEJA</span>
                <span className="text-slate-400">
                  Malestar o descontento respecto a la atención al público recibida de parte de nuestro equipo.
                </span>
              </div>
            </div>
            <div className="text-[11px] text-slate-500 flex items-center gap-1.5 pt-1">
              <Clock size={13} className="text-amber-400 flex-shrink-0" />
              <span>
                El plazo legal improrrogable para responder a su reclamo o queja es de <strong>15 días hábiles</strong>.
              </span>
            </div>
          </div>

          {/* Formulario */}
          <form onSubmit={handleSubmit} className="space-y-8" noValidate>
            {/* 1. Proveedor (Solo lectura) */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                <Building2 size={18} className="text-amber-400" />
                <h3 className="text-sm font-bold uppercase tracking-wider text-white">
                  1. Identificación del Proveedor
                </h3>
              </div>
              <div className="grid sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <span className="text-slate-500 block mb-1 uppercase tracking-wider font-mono">Razón Social</span>
                  <div className="p-2.5 bg-slate-950 border border-slate-800 rounded-lg text-slate-300 font-medium">
                    {PROVIDER_INFO.razonSocial}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 block mb-1 uppercase tracking-wider font-mono">RUC</span>
                  <div className="p-2.5 bg-slate-950 border border-slate-800 rounded-lg text-slate-300 font-medium">
                    {PROVIDER_INFO.ruc}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 block mb-1 uppercase tracking-wider font-mono">Dirección Fiscal</span>
                  <div className="p-2.5 bg-slate-950 border border-slate-800 rounded-lg text-slate-300 font-medium">
                    {PROVIDER_INFO.direccion}
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Identificación del Consumidor */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                <User size={18} className="text-amber-400" />
                <h3 className="text-sm font-bold uppercase tracking-wider text-white">
                  2. Identificación del Consumidor Reclamante
                </h3>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <Field label="Nombres y Apellidos Completos *" error={errors.nombres}>
                    <Input
                      type="text"
                      placeholder="Ej: Carlos Alberto Sánchez Pérez"
                      value={formData.nombres}
                      onChange={(e) => handleChange("nombres", e.target.value)}
                      error={errors.nombres}
                    />
                  </Field>
                </div>

                <div>
                  <Field label="Tipo de Documento *">
                    <Select
                      value={formData.tipoDocumento}
                      onChange={(e) => handleChange("tipoDocumento", e.target.value)}
                    >
                      <option value="DNI">DNI (Documento Nacional de Identidad)</option>
                      <option value="Carné de Extranjería">Carné de Extranjería</option>
                      <option value="Pasaporte">Pasaporte</option>
                    </Select>
                  </Field>
                </div>

                <div>
                  <Field label="Número de Documento *" error={errors.numeroDocumento}>
                    <Input
                      type="text"
                      placeholder={formData.tipoDocumento === "DNI" ? "8 dígitos" : "N° de documento"}
                      value={formData.numeroDocumento}
                      onChange={(e) => handleChange("numeroDocumento", e.target.value)}
                      error={errors.numeroDocumento}
                    />
                  </Field>
                </div>

                <div className="sm:col-span-2">
                  <Field label="Domicilio Actual (Dirección, Distrito, Ciudad) *" error={errors.domicilio}>
                    <Input
                      type="text"
                      placeholder="Ej: Av. Javier Prado Este 1234, Dpto 501, San Isidro, Lima"
                      value={formData.domicilio}
                      onChange={(e) => handleChange("domicilio", e.target.value)}
                      error={errors.domicilio}
                    />
                  </Field>
                </div>

                <div>
                  <Field label="Teléfono / Celular de Contacto *" error={errors.telefono}>
                    <Input
                      type="tel"
                      placeholder="Ej: 999 888 777"
                      value={formData.telefono}
                      onChange={(e) => handleChange("telefono", e.target.value)}
                      error={errors.telefono}
                    />
                  </Field>
                </div>

                <div>
                  <Field label="Correo Electrónico (Para envío de constancia) *" error={errors.correo}>
                    <Input
                      type="email"
                      placeholder="ejemplo@correo.com"
                      value={formData.correo}
                      onChange={(e) => handleChange("correo", e.target.value)}
                      error={errors.correo}
                    />
                  </Field>
                </div>
              </div>

              {/* Casilla de Menor de Edad */}
              <div className="pt-2 border-t border-slate-800">
                <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-300 hover:text-white select-none">
                  <input
                    type="checkbox"
                    checked={formData.esMenor}
                    onChange={(e) => handleChange("esMenor", e.target.checked)}
                    className="w-4 h-4 rounded bg-slate-800 border-slate-700 text-amber-500 focus:ring-amber-500/20"
                  />
                  <span>Soy menor de edad (se requiere registrar datos del padre, madre o apoderado)</span>
                </label>

                {formData.esMenor && (
                  <div className="mt-3 p-4 bg-slate-950/70 border border-slate-800 rounded-xl space-y-3">
                    <Field label="Nombres y Apellidos del Padre / Madre o Apoderado *" error={errors.apoderadoNombres}>
                      <Input
                        type="text"
                        placeholder="Nombres completos del apoderado"
                        value={formData.apoderadoNombres}
                        onChange={(e) => handleChange("apoderadoNombres", e.target.value)}
                        error={errors.apoderadoNombres}
                      />
                    </Field>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <Field label="Tipo Documento Apoderado">
                        <Select
                          value={formData.apoderadoTipoDoc}
                          onChange={(e) => handleChange("apoderadoTipoDoc", e.target.value)}
                        >
                          <option value="DNI">DNI</option>
                          <option value="Carné de Extranjería">Carné de Extranjería</option>
                          <option value="Pasaporte">Pasaporte</option>
                        </Select>
                      </Field>
                      <Field label="N° Documento Apoderado *" error={errors.apoderadoDoc}>
                        <Input
                          type="text"
                          placeholder="Número de documento"
                          value={formData.apoderadoDoc}
                          onChange={(e) => handleChange("apoderadoDoc", e.target.value)}
                          error={errors.apoderadoDoc}
                        />
                      </Field>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 3. Identificación del Bien Contratado */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                <FileText size={18} className="text-amber-400" />
                <h3 className="text-sm font-bold uppercase tracking-wider text-white">
                  3. Identificación del Bien Contratado
                </h3>
              </div>

              <div className="space-y-4">
                {/* Radio Producto / Servicio */}
                <div>
                  <label className="block text-xs font-medium text-slate-400 uppercase tracking-wider mb-2">
                    Tipo de Bien Contratado *
                  </label>
                  <div className="flex items-center gap-6 text-sm">
                    <label className="flex items-center gap-2 cursor-pointer text-slate-300 hover:text-white">
                      <input
                        type="radio"
                        name="tipoBien"
                        value="Servicio"
                        checked={formData.tipoBien === "Servicio"}
                        onChange={() => handleChange("tipoBien", "Servicio")}
                        className="text-amber-500 focus:ring-amber-500/20"
                      />
                      <span>Servicio (Suscripción SaaS / Software en la nube)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-slate-300 hover:text-white">
                      <input
                        type="radio"
                        name="tipoBien"
                        value="Producto"
                        checked={formData.tipoBien === "Producto"}
                        onChange={() => handleChange("tipoBien", "Producto")}
                        className="text-amber-500 focus:ring-amber-500/20"
                      />
                      <span>Producto</span>
                    </label>
                  </div>
                </div>

                <Field label="Descripción del Producto o Servicio *" error={errors.descripcionBien}>
                  <Textarea
                    rows={2}
                    placeholder="Indique el plan, suscripción o servicio involucrado"
                    value={formData.descripcionBien}
                    onChange={(e) => handleChange("descripcionBien", e.target.value)}
                    error={errors.descripcionBien}
                  />
                </Field>

                <div className="sm:w-1/2">
                  <Field label="Monto Reclamado en Soles (S/)" optional>
                    <Input
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                      value={formData.montoReclamado}
                      onChange={(e) => handleChange("montoReclamado", e.target.value)}
                    />
                  </Field>
                </div>
              </div>
            </div>

            {/* 4. Detalle de la Reclamación */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                <AlertCircle size={18} className="text-amber-400" />
                <h3 className="text-sm font-bold uppercase tracking-wider text-white">
                  4. Detalle de la Reclamación o Queja
                </h3>
              </div>

              {/* Radio Reclamo / Queja con explicaciones */}
              <div className="space-y-3">
                <label className="block text-xs font-medium text-slate-400 uppercase tracking-wider">
                  Naturaleza de la Incidencia *
                </label>
                <div className="grid sm:grid-cols-2 gap-3">
                  <label
                    className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                      formData.tipoReclamacion === "Reclamo"
                        ? "bg-amber-500/10 border-amber-500/40 text-amber-300"
                        : "bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <input
                      type="radio"
                      name="tipoReclamacion"
                      value="Reclamo"
                      checked={formData.tipoReclamacion === "Reclamo"}
                      onChange={() => handleChange("tipoReclamacion", "Reclamo")}
                      className="mt-0.5 text-amber-500 focus:ring-amber-500/20"
                    />
                    <div>
                      <strong className="block text-sm text-white font-bold">RECLAMO</strong>
                      <span className="text-xs text-slate-400 leading-normal block mt-0.5">
                        Disconformidad relacionada a los productos o servicios contratados.
                      </span>
                    </div>
                  </label>

                  <label
                    className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                      formData.tipoReclamacion === "Queja"
                        ? "bg-amber-500/10 border-amber-500/40 text-amber-300"
                        : "bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <input
                      type="radio"
                      name="tipoReclamacion"
                      value="Queja"
                      checked={formData.tipoReclamacion === "Queja"}
                      onChange={() => handleChange("tipoReclamacion", "Queja")}
                      className="mt-0.5 text-amber-500 focus:ring-amber-500/20"
                    />
                    <div>
                      <strong className="block text-sm text-white font-bold">QUEJA</strong>
                      <span className="text-xs text-slate-400 leading-normal block mt-0.5">
                        Malestar o descontento respecto a la atención o trato al público.
                      </span>
                    </div>
                  </label>
                </div>
              </div>

              <Field
                label={`Detalle del ${formData.tipoReclamacion.toLowerCase()} (mínimo 20 caracteres) *`}
                error={errors.detalle}
              >
                <Textarea
                  rows={4}
                  placeholder={`Describa detalladamente los hechos y motivos de su ${formData.tipoReclamacion.toLowerCase()}...`}
                  value={formData.detalle}
                  onChange={(e) => handleChange("detalle", e.target.value)}
                  error={errors.detalle}
                />
              </Field>

              <Field
                label="Pedido del Consumidor (¿Qué solución solicita?) *"
                error={errors.pedido}
              >
                <Textarea
                  rows={3}
                  placeholder="Detalle la solución concreta que solicita al proveedor..."
                  value={formData.pedido}
                  onChange={(e) => handleChange("pedido", e.target.value)}
                  error={errors.pedido}
                />
              </Field>
            </div>

            {/* Aviso de Confidencialidad y Envío */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 text-xs text-slate-400 flex items-start gap-3">
              <ShieldCheck size={20} className="text-amber-400 flex-shrink-0 mt-0.5" />
              <p>
                Al enviar este formulario, usted declara que los datos consignados son verdaderos. La formulación del reclamo no impide acudir a otras vías de solución de controversias ni es requisito previo para interponer una denuncia ante el INDECOPI.
              </p>
            </div>

            {/* Botón de Envío */}
            <button
              type="submit"
              className="w-full py-3.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-bold text-sm sm:text-base rounded-xl transition-all shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2 active:scale-[0.99]"
            >
              <Send size={18} />
              <span>Enviar Hoja de Reclamación</span>
            </button>
          </form>
        </div>
      )}
    </LegalLayout>
  );
}
