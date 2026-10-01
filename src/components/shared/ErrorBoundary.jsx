// ─────────────────────────────────────────────────────────────────────────────
// src/components/shared/ErrorBoundary.jsx
//
// Captura errores de renderizado de React que ocurren DENTRO de un módulo y
// muestra un fallback amigable en vez de matar la app entera (pantalla blanca).
// Cada módulo lazy-loaded se envuelve con su propio <ErrorBoundary> en
// InventorySystem.jsx — así un dato corrupto en el Dashboard no impide que
// el usuario siga vendiendo en Movimientos.
//
// React NO tiene un hook equivalente a componentDidCatch (a la fecha de hoy,
// class components son el ÚNICO mecanismo soportado para Error Boundaries).
// ─────────────────────────────────────────────────────────────────────────────
import { Component } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    // Logueamos a consola para que el desarrollador pueda depurar, pero el
    // usuario NUNCA ve este texto — ve el fallback de abajo.
    if (import.meta.env.DEV) {
      console.error("[ErrorBoundary]", error, errorInfo);
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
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

    return this.props.children;
  }
}
