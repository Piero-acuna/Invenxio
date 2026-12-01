// ─────────────────────────────────────────────────────────────────────────────
// src/components/PaywallScreen.jsx
// Pantalla de bloqueo TOTAL cuando la prueba gratis terminó o el plan pagado
// venció. Reemplaza el contenido de la app (el header con "Cerrar sesión"
// sigue visible, así nadie queda atrapado sin poder salir).
//
// Solo el Dueño ve el botón de pago — un empleado ve un aviso pidiéndole que
// contacte al Dueño, porque la tarjeta y la decisión de pagar son de él.
//
// Pasarela única: widget "Culqi Checkout" (tarjeta o Yape, en soles). Culqi solo
// afilia comercios en Perú, por eso Invenxio se ofrece solo a empresas peruanas.
//
// El componente NUNCA marca el pago como confirmado por su cuenta: solo recibe el
// token de Culqi y el cobro real + el "ya pagó" ocurre siempre en el backend
// (api/culqi-charge.js).
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect, useRef } from "react";
import { Lock, CreditCard, Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import { logAndGetErrorMessage, parseJsonResponse } from "../utils/errors";

import { PLANS, DEFAULT_PLAN_ID, isPlanId, planAmountCents } from "../config/plans";
import PlanPicker from "./PlanPicker";

const CULQI_SCRIPT_URL = "https://checkout.culqi.com/js/v4";

function loadCulqiScript() {
  return new Promise((resolve, reject) => {
    if (window.Culqi) return resolve();
    const existing = document.querySelector(`script[src="${CULQI_SCRIPT_URL}"]`);
    if (existing) { existing.addEventListener("load", resolve); return; }
    const script = document.createElement("script");
    script.src = CULQI_SCRIPT_URL;
    script.onload = resolve;
    script.onerror = () => reject(new Error("No se pudo cargar Culqi. Revisa tu conexión."));
    document.body.appendChild(script);
  });
}

export default function PaywallScreen({ isOwner, companyId, companyName, getIdToken, reason, embedded = false, currentTier = null }) {
  const [status, setStatus] = useState("idle"); // idle | loading-widget | charging | error | success
  const [errorMsg, setErrorMsg] = useState("");
  const callbackRef = useRef(null);
  // Plan elegido: por defecto el que ya tiene la empresa. El monto lo decide el servidor a partir de este id.
  const [planId, setPlanId] = useState(isPlanId(currentTier) ? currentTier : DEFAULT_PLAN_ID);
  const plan = PLANS[planId];

  // Culqi Checkout llama a una función global window.culqi() cuando el
  // usuario termina de llenar el formulario de tarjeta — la registramos acá
  // y la limpiamos al desmontar para no dejar basura en `window`.
  useEffect(() => {
    window.culqi = () => {
      if (window.Culqi.token) {
        callbackRef.current?.(window.Culqi.token.id);
      } else if (window.Culqi.order) {
        callbackRef.current?.(null, "El pago no se completó. Intenta de nuevo.");
      } else {
        callbackRef.current?.(null, window.Culqi?.error?.user_message || "El pago fue rechazado. Intenta con otra tarjeta.");
      }
    };
    return () => { delete window.culqi; };
  }, []);

  async function handlePay() {
    setErrorMsg("");
    setStatus("loading-widget");
    try {
      await loadCulqiScript();
      const publicKey = import.meta.env.VITE_CULQI_PUBLIC_KEY;
      if (!publicKey) {
        setStatus("error");
        setErrorMsg("Falta configurar VITE_CULQI_PUBLIC_KEY en las variables de entorno.");
        return;
      }
      window.Culqi.publicKey = publicKey;
      window.Culqi.settings({
        title: companyName || "Invenxio",
        currency: "PEN",
        amount: planAmountCents(planId),
      });
      window.Culqi.options({
        lang: "auto",
        installments: false,
        paymentMethods: { tarjeta: true, yape: true, billetera: false, bancaMovil: false, agente: false, cuotealo: false },
      });

      callbackRef.current = async (token, err) => {
        if (err || !token) {
          setStatus("error");
          setErrorMsg(err || "No se recibió el token de pago.");
          return;
        }
        setStatus("charging");
        try {
          const idToken = await getIdToken();
          const res = await fetch("/api/culqi-charge", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({ token, companyId, plan: planId }),
          });
          const data = await parseJsonResponse(res);
          if (!res.ok || !data.ok) throw new Error(data.error || "El cobro no se pudo confirmar.");
          setStatus("success");
          // No hace falta recargar nada: el listener de suscripción en
          // InventorySystem.jsx detecta el cambio en la base de datos (escrito por
          // el backend) y esta pantalla desaparece sola en cuanto llegue.
        } catch (e) {
          setStatus("error");
          setErrorMsg(logAndGetErrorMessage(e, "Error al procesar el cobro:", "No se pudo confirmar el pago. Si tu tarjeta fue cargada, contáctanos."));
        }
      };

      setStatus("idle");
      window.Culqi.open();
    } catch (e) {
      setStatus("error");
      setErrorMsg(logAndGetErrorMessage(e, "Error al abrir ventana de pago:", "No se pudo abrir la ventana de pago."));
    }
  }

  // ── Versión "embebida" (compacta) ────────────────────────────────────────
  // Se usa dentro de RolePanel → Mis Datos → Suscripción, para pagar/renovar
  // SIN estar bloqueado todavía (ej. pagar por adelantado, o revisar el
  // estado). Reutiliza exactamente la misma lógica de arriba (handlePay,
  // los mismos estados) — solo cambia el envoltorio
  // visual: sin el candado grande ni el mensaje de "tu prueba terminó", que
  // no tendrían sentido si la cuenta todavía tiene acceso.
  if (embedded) {
    if (!isOwner) {
      return <p className="text-[11px] text-slate-500">Solo el Dueño puede pagar la suscripción.</p>;
    }
    return (
      <div className="w-full">
        {status !== "success" && status !== "charging" && (
          <div className="mb-3">
            <PlanPicker value={planId} onChange={setPlanId} currentTier={currentTier} compact disabled={status === "loading-widget"} />
            {isPlanId(currentTier) && planId !== currentTier && (
              <p role="note" className="mt-2 text-[11px] text-slate-400">
                Al cambiar de plan, los días que te quedan se convierten al precio del plan {plan.name}; a eso se suman los 30 días de este pago.
              </p>
            )}
          </div>
        )}
        {status === "success" || status === "charging" ? (
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold py-1.5">
            {status === "charging" ? <Loader2 size={14} className="animate-spin flex-shrink-0" /> : <CheckCircle2 size={14} className="flex-shrink-0" />}
            <span>{status === "charging" ? "Confirmando pago…" : "¡Pago confirmado! Actualizando acceso…"}</span>
          </div>
        ) : (
          <button
            onClick={handlePay}
            disabled={status === "loading-widget"}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 disabled:cursor-wait text-slate-900 font-bold text-xs rounded-lg transition-colors"
          >
            {status === "loading-widget"
              ? <Loader2 size={14} className="animate-spin flex-shrink-0" />
              : <CreditCard size={14} className="flex-shrink-0" />}
            <span className="truncate">
              {`Pagar S/ ${plan.amountSoles.toFixed(2)} / mes — Plan ${plan.name}`}
            </span>
          </button>
        )}
        {errorMsg && (
          <div className="flex items-start gap-1.5 text-xs text-red-400 mt-2">
            <AlertCircle size={13} className="flex-shrink-0 mt-0.5" />
            <span className="min-w-0 break-words">{errorMsg}</span>
          </div>
        )}
        <p className="text-[10px] text-slate-600 mt-2 text-center">
          Pago seguro procesado por Culqi · tarjeta o Yape
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center py-16 sm:py-24 px-4 text-center">
      <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-4">
        <Lock size={24} className="text-amber-400" />
      </div>
      <h2 className="text-lg sm:text-xl font-bold text-white mb-1.5">
        {reason === "trial" ? "Tu prueba gratis terminó" : "Tu suscripción venció"}
      </h2>
      <p className="text-sm text-slate-400 max-w-sm mb-6">
        {isOwner
          ? "Para seguir usando Invenxio, elige y activa tu plan mensual. Tus datos siguen guardados y seguros — no se pierde nada."
          : "Pídele al Dueño de tu empresa que renueve la suscripción para poder seguir trabajando aquí."}
      </p>

      {isOwner && (
        <>
          {status !== "success" && status !== "charging" && (
            <div className="mb-5 w-full flex justify-center">
              <PlanPicker value={planId} onChange={setPlanId} currentTier={currentTier} disabled={status === "loading-widget"} />
            </div>
          )}
          {status === "success" || status === "charging" ? (
            <div className="flex items-center gap-2 text-emerald-400 text-sm font-semibold">
              {status === "charging" ? <Loader2 size={18} className="animate-spin" /> : <CheckCircle2 size={18} />}
              {status === "charging" ? "Confirmando pago…" : "¡Pago confirmado! Actualizando acceso…"}
            </div>
          ) : (
            <button
              onClick={handlePay}
              disabled={status === "loading-widget"}
              className="flex items-center gap-2 px-6 py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 disabled:cursor-wait text-slate-900 font-bold text-sm rounded-xl transition-colors shadow-lg shadow-amber-500/20"
            >
              {status === "loading-widget"
                ? <Loader2 size={16} className="animate-spin" />
                : <CreditCard size={16} />}
              {`Pagar S/ ${plan.amountSoles.toFixed(2)} / mes — Plan ${plan.name}`}
            </button>
          )}
          {errorMsg && (
            <div className="flex items-center gap-1.5 text-xs text-red-400 mt-3 max-w-sm">
              <AlertCircle size={13} className="flex-shrink-0" />{errorMsg}
            </div>
          )}
          <p className="text-[11px] text-slate-600 mt-4">
            Pago seguro procesado por Culqi · tarjeta o Yape
          </p>
        </>
      )}
    </div>
  );
}
