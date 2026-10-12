// ─────────────────────────────────────────────────────────────────────────────
// src/pages/LegalLayout.jsx — Invenxio
// Layout compartido para páginas legales públicas (Términos, Devoluciones, Libro de Reclamaciones)
// ─────────────────────────────────────────────────────────────────────────────
import { Layers, ArrowLeft, Shield, FileText, BookOpen } from "lucide-react";

export default function LegalLayout({ title, subtitle, badge, children }) {
  const handleGoHome = (e) => {
    e.preventDefault();
    window.location.hash = "";
  };

  const navLinks = [
    { href: "#/terminos", label: "Términos y Condiciones", icon: FileText },
    { href: "#/devoluciones", label: "Políticas de Reembolso", icon: Shield },
    { href: "#/libro-reclamaciones", label: "Libro de Reclamaciones", icon: BookOpen },
  ];

  const currentHash = typeof window !== "undefined" ? window.location.hash.split("?")[0] : "";

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 flex flex-col font-sans selection:bg-amber-500/30 selection:text-amber-200">
      {/* ── Header ── */}
      <header className="sticky top-0 z-30 bg-slate-950/90 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          {/* Logo */}
          <a
            href="#"
            onClick={handleGoHome}
            className="flex items-center gap-3 group transition-transform active:scale-95"
            title="Ir al inicio de Invenxio"
          >
            <div className="inline-flex items-center justify-center w-10 h-10 bg-amber-500 rounded-2xl shadow-md shadow-amber-500/25 group-hover:bg-amber-400 transition-colors">
              <Layers size={20} className="text-slate-900" />
            </div>
            <div>
              <span className="text-lg font-extrabold tracking-tight">
                <span className="text-white">Inven</span>
                <span className="text-amber-400">xio</span>
              </span>
              <span className="hidden sm:inline-block ml-2 text-[10px] uppercase font-mono tracking-widest text-slate-500 border-l border-slate-800 pl-2">
                Legal
              </span>
            </div>
          </a>

          {/* Botón Volver al inicio */}
          <a
            href="#"
            onClick={handleGoHome}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-slate-400 hover:text-white bg-slate-900 border border-slate-800 hover:border-slate-700 transition-all shadow-sm"
          >
            <ArrowLeft size={16} className="text-amber-400" />
            <span>Volver al inicio</span>
          </a>
        </div>
      </header>

      {/* ── Subnav de navegación legal ── */}
      <div className="bg-slate-900/60 border-b border-slate-800/60 py-2.5">
        <div className="max-w-4xl mx-auto px-4 sm:px-6">
          <nav className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar py-0.5 text-xs">
            {navLinks.map((item) => {
              const Icon = item.icon;
              const isActive = currentHash === item.href;
              return (
                <a
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap transition-colors font-medium ${
                    isActive
                      ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                      : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                  }`}
                >
                  <Icon size={14} className={isActive ? "text-amber-400" : "text-slate-500"} />
                  {item.label}
                </a>
              );
            })}
          </nav>
        </div>
      </div>

      {/* ── Main Container ── */}
      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        {/* Cabecera del Documento */}
        {(title || subtitle || badge) && (
          <div className="mb-8 sm:mb-10 pb-6 border-b border-slate-800/80">
            {badge && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20 mb-3">
                {badge}
              </span>
            )}
            {title && (
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                {title}
              </h1>
            )}
            {subtitle && (
              <p className="mt-2 text-sm sm:text-base text-slate-400 leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>
        )}

        {/* Contenido de la página */}
        {children}
      </main>

      {/* ── Footer ── */}
      <footer className="mt-auto border-t border-slate-800/80 bg-slate-950/80 py-8 text-center text-xs text-slate-500">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-3">
          <div className="flex flex-wrap justify-center items-center gap-4 text-xs">
            <a href="#/terminos" className="hover:text-amber-400 transition-colors">
              Términos y Condiciones
            </a>
            <span className="text-slate-700">•</span>
            <a href="#/devoluciones" className="hover:text-amber-400 transition-colors">
              Políticas de Devolución y Reembolso
            </a>
            <span className="text-slate-700">•</span>
            <a href="#/libro-reclamaciones" className="hover:text-amber-400 transition-colors">
              Libro de Reclamaciones
            </a>
          </div>
          <p className="text-slate-400 font-medium">
            © 2024-2026 Invenxio. Todos los derechos reservados.
          </p>
          <p className="text-slate-500">
            Contacto:{" "}
            <a
              href="mailto:soporte@invenxio.com"
              className="text-amber-400/90 hover:text-amber-300 underline underline-offset-2"
            >
              soporte@invenxio.com
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
