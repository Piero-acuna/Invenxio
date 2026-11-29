// ─────────────────────────────────────────────────────────────────────────────
// src/components/legal/LegalLayout.jsx
// Marco común de las páginas legales públicas (no requieren iniciar sesión).
// Incluye también los bloques de texto (H2, P, UL…) para que todas las páginas
// se vean igual sin depender del plugin de tipografía de Tailwind.
// ─────────────────────────────────────────────────────────────────────────────
import { Layers, ArrowLeft, AlertTriangle } from "lucide-react";
import { LEGAL, LEGAL_LINKS, legalPending } from "../../config/legal";
import LegalLink from "./LegalLink";
import { useLegalModal } from "./legalModalContext";

export const H2 = ({ children }) => <h2 className="text-lg font-bold text-white mt-8 mb-2">{children}</h2>;
export const P  = ({ children }) => <p className="text-sm text-slate-300 leading-relaxed mb-3">{children}</p>;
export const UL = ({ children }) => <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-300 leading-relaxed mb-3">{children}</ul>;
export const A  = ({ href, children }) => (
  <LegalLink href={href} className="text-amber-400 hover:text-amber-300 underline underline-offset-2">{children}</LegalLink>
);

/** Datos del proveedor, reutilizados en varias páginas. */
export function ProviderData() {
  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 text-sm text-slate-300 space-y-1 mb-3">
      <p><span className="text-slate-500">Razón social / titular:</span> {LEGAL.razonSocial}</p>
      <p><span className="text-slate-500">RUC:</span> {LEGAL.ruc}</p>
      <p><span className="text-slate-500">Domicilio:</span> {LEGAL.domicilio}</p>
      <p><span className="text-slate-500">Correo:</span> {LEGAL.email}</p>
      <p><span className="text-slate-500">Teléfono / WhatsApp:</span> {LEGAL.telefono}</p>
    </div>
  );
}

/** Enlaces legales + acceso visible al Libro de Reclamaciones (lo exige INDECOPI en la web). */
export function LegalFooter({ className = "" }) {
  return (
    <footer className={`text-center text-xs text-slate-500 ${className}`}>
      <nav aria-label="Información legal" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
        {LEGAL_LINKS.map((l) => (
          <LegalLink key={l.path} href={l.path}
             className={l.path === "/libro-de-reclamaciones"
               ? "inline-flex items-center gap-1.5 font-semibold text-slate-300 hover:text-amber-400"
               : "hover:text-amber-400"}>
            {l.path === "/libro-de-reclamaciones" && <BookIcon />}
            {l.label}
          </LegalLink>
        ))}
      </nav>
      <p className="mt-2 text-slate-600">© {new Date().getFullYear()} {LEGAL.brand}</p>
    </footer>
  );
}

function BookIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z" />
      <path d="M8 7h8M8 11h6" />
    </svg>
  );
}

export default function LegalLayout({ title, updated = true, children }) {
  const { inModal } = useLegalModal();
  const banner = legalPending() && (
    <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/40 text-red-300 text-xs rounded-lg p-3 mb-6 print:hidden">
      <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
      <span>Faltan datos del proveedor (razón social, RUC, domicilio, correo…). Complétalos en <code>src/config/legal.js</code> antes de publicar. Este aviso desaparece solo al completarlos.</span>
    </div>
  );
  // Dentro de la ventana emergente: solo el contenido (sin cabecera ni pie de página completa).
  if (inModal) {
    return (
      <div className="px-5 sm:px-8 py-8" style={{ fontFamily: "'IBM Plex Sans','DM Sans',system-ui,sans-serif" }}>
        {banner}
        <h1 className="text-2xl font-extrabold text-white pr-10">{title}</h1>
        {updated && <p className="text-xs text-slate-500 mt-1 mb-6">Última actualización: {LEGAL.updatedAt}</p>}
        {children}
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100" style={{ fontFamily: "'IBM Plex Sans','DM Sans',system-ui,sans-serif" }}>
      <header className="border-b border-slate-800 print:hidden">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center justify-between">
          <a href="/" className="flex items-center gap-2">
            <span className="w-8 h-8 bg-amber-500 rounded-lg flex items-center justify-center"><Layers size={16} className="text-slate-900" /></span>
            <span className="text-lg font-extrabold tracking-tight"><span className="text-white">Inven</span><span className="text-amber-400">xio</span></span>
          </a>
          <a href="/" className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"><ArrowLeft size={14} /> Volver al inicio</a>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-8">
        {banner}
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white">{title}</h1>
        {updated && <p className="text-xs text-slate-500 mt-1 mb-6">Última actualización: {LEGAL.updatedAt}</p>}
        {children}
      </main>

      <LegalFooter className="border-t border-slate-800 py-6 px-4 print:hidden" />
    </div>
  );
}