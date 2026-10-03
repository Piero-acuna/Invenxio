// ─────────────────────────────────────────────────────────────────────────────
// src/components/ErrorBoundary.jsx
//
// HALLAZGO QUE ESTO CORRIGE: no había NINGÚN Error Boundary en toda la app.
// React, al no encontrar uno, desmonta el árbol completo ante cualquier
// excepción durante el render (un `undefined.algo`, un `.map()` sobre algo
// que no es array, etc.) — el usuario queda ante una pantalla en blanco, sin
// ningún mensaje ni forma de recuperarse salvo adivinar que tiene que
// refrescar. Esto atrapa esos errores y muestra una pantalla de recuperación
// en vez de la pantalla en blanco.
//
// LÍMITES IMPORTANTES (son de React, no de esta implementación — ver
// https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary):
//  - Solo atrapa errores de RENDER (y de los métodos de ciclo de vida de
//    componentes de clase). NO atrapa errores dentro de event handlers
//    (onClick, onChange...) ni dentro de código async (then/catch, promesas) —
//    esos hay que seguir atrapándolos con try/catch en el propio handler
//    (ver los handlers de InventorySystem.jsx y EmployeeRow.handleSave en
//    RolePanel.jsx, corregidos aparte). Por eso un Error Boundary NUNCA
//    reemplaza al try/catch de un handler: son dos capas de la misma
//    defensa, no una alternativa a la otra.
//  - Debe ser un componente de CLASE: no existe (todavía) un equivalente de
//    getDerivedStateFromError/componentDidCatch como hook.
// ─────────────────────────────────────────────────────────────────────────────
import { Component } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  // Se llama durante el render del hijo que falló, para decidir el próximo
  // render (el fallback) — no debe tener efectos secundarios, solo actualizar
  // el estado (ver componentDidCatch de abajo para el logging).
  static getDerivedStateFromError(error) {
    return { error };
  }

  // Acá sí se puede loguear — se llama DESPUÉS de que React ya conmutó al
  // fallback. `info.componentStack` indica en qué componente reventó, muy
  // útil para reproducir el bug.
  componentDidCatch(error, info) {
    console.error("[ErrorBoundary] Error no atrapado en el árbol de React:", error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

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
          {/* Detalle técnico — solo en desarrollo (`npm run dev`), nunca en
              producción: un stack trace crudo no le sirve de nada al usuario
              final y puede filtrar detalles internos. */}
          {import.meta.env?.DEV && (
            <pre className="mt-5 p-3 bg-slate-900 border border-slate-800 rounded-lg text-left text-[10px] text-red-400/80 overflow-auto max-h-40">
              {String(this.state.error?.stack || this.state.error)}
            </pre>
          )}
        </div>
      </div>
    );
  }
}
