// Widget de Cloudflare Turnstile (CAPTCHA) para el Libro de Reclamaciones — OPCIONAL.
// Solo se muestra si defines VITE_TURNSTILE_SITE_KEY (y en el servidor TURNSTILE_SECRET_KEY).
// Sin la variable no renderiza nada y el formulario funciona como antes.
// Si el script de Cloudflare no carga (bloqueador, sin red), NO se impide enviar la hoja:
// es un canal legal obligatorio; el servidor decide qué hacer sin token.
import { useEffect, useRef } from "react";

const SITE_KEY = import.meta.env?.VITE_TURNSTILE_SITE_KEY || "";
const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading = null;

function loadScript() {
  if (typeof window === "undefined") return Promise.reject(new Error("sin ventana"));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SRC; s.async = true; s.defer = true;
      s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile no disponible")));
      s.onerror = () => { loading = null; reject(new Error("no se pudo cargar Turnstile")); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

/** @param {{onToken: (t: string) => void, resetKey?: number}} props — resetKey cambia → se pide un token nuevo. */
export default function Turnstile({ onToken, resetKey = 0 }) {
  const box = useRef(null);
  const widget = useRef(null);

  useEffect(() => {
    if (!SITE_KEY || !box.current) return undefined;
    let cancelled = false;
    loadScript().then((ts) => {
      if (cancelled || !box.current) return;
      if (widget.current != null) { try { ts.remove(widget.current); } catch { /* ya no existe */ } }
      widget.current = ts.render(box.current, {
        sitekey: SITE_KEY, theme: "dark", language: "es",
        callback: (t) => onToken(t),
        "expired-callback": () => onToken(""),
        "error-callback": () => onToken(""),
      });
    }).catch(() => onToken(""));
    return () => {
      cancelled = true;
      if (widget.current != null && window.turnstile) { try { window.turnstile.remove(widget.current); } catch { /* nada */ } }
      widget.current = null;
    };
  }, [resetKey, onToken]);

  if (!SITE_KEY) return null;
  return <div ref={box} data-testid="turnstile" className="min-h-[65px]" />;
}
