// ─────────────────────────────────────────────────────────────────────────────
// src/components/shared/ErrorBoundary.jsx
//
// QUAL-03: Componente unificado que sirve tanto como boundary de la app entera
// (pantalla completa + "Recargar página") como boundary de un módulo individual
// (inline + "Reintentar"). Se elige con el prop `level`.
//
// React NO tiene un hook equivalente a componentDidCatch (a la fecha de hoy,
// class components son el ÚNICO mecanismo soportado para Error Boundaries).
// ─────────────────────────────────────────────────────────────────────────────
import { Component } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { reportClientError } from "../../utils/telemetry";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error("[ErrorBoundary] Error no atrapado en el árbol de React:", error, info?.componentStack);
    // Una caída de React deja la pantalla en blanco: es el error MÁS importante de enterarse.
    const level = this.props.level || "app";
    reportClientError(error, { level: level === "app" ? "fatal" : "error", context: `ErrorBoundary:${level}`, stackExtra: info?.componentStack });
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    const level = this.props.level || "app";

    // ── App-level: pantalla completa con recarga ──
    if (level === "app") {
      return (
        <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
          <div className="max-w-sm w-full text-center">
            <div className="inline-flex items-center justify-center w-14 h-14 bg-red-500/10 border border-red-500/30 rounded-2xl mb-4">
              <AlertTriangle size={26} className="text-red-400" />
            </div>
            <h1 className="text-lg font-bold text-white mb-1.5">Ocurrió un error inesperado</h1>
            <p className="text-sm text-slate-400 mb-5">
              La aplicación encontró un problema y no pudo seguir. Recarga la página — si el problema persiste, avísanos.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-semibold text-sm rounded-xl transition-colors"
            >
              <RefreshCw size={15} /> Recargar página
            </button>
            {import.meta.env?.DEV && (
              <pre className="mt-5 p-3 bg-slate-900 border border-slate-800 rounded-lg text-left text-[10px] text-red-400/80 overflow-auto max-h-40">
                {String(this.state.error?.stack || this.state.error)}
              </pre>
            )}
          </div>
        </div>
      );
    }

    // ── Module-level: inline con reintentar ──
    return (
      <div className="flex flex-col items-center justify-center py-20 px-4 text-center gap-4">
        <div className="w-14 h-14 bg-red-500/10 border border-red-500/30 rounded-2xl flex items-center justify-center">
          <AlertTriangle size={24} className="text-red-400" />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-200 mb-1">
            Algo salió mal en este módulo
          </h3>
          <p className="text-xs text-slate-500 max-w-xs">
            Ocurrió un error inesperado. Puedes intentar recargar este módulo
            o volver a la pestaña anterior.
          </p>
        </div>
        <button
          onClick={this.handleRetry}
          className="flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-900 text-xs font-bold rounded-lg transition-colors"
        >
          <RefreshCw size={13} />
          Reintentar
        </button>
        {import.meta.env.DEV && this.state.error && (
          <pre className="mt-4 text-[10px] text-red-400/70 max-w-md overflow-auto text-left bg-slate-900 border border-slate-800 rounded-lg p-3">
            {this.state.error.message}
          </pre>
        )}
      </div>
    );
  }
}
