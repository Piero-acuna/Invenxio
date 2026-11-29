// L-07: pestaña "Soporte" del Panel, extraída de RolePanel.jsx sin cambios de comportamiento.
import { useState } from "react";
import { LifeBuoy, Mail, MessageCircle, Instagram, Copy, ExternalLink, CheckCircle2 } from "lucide-react";
import { SUPPORT, supportLinks } from "../../config/support";

// ── Pestaña: Soporte (contacto directo) ──────────────────────────────────────
export default function SupportTab() {
  const [copied, setCopied] = useState(null);

  async function copy(key, text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(c => (c === key ? null : c)), 1500);
    } catch { /* portapapeles no disponible: se ignora */ }
  }

  const channels = [
    {
      key: "whatsapp", label: "WhatsApp", value: `+${SUPPORT.whatsappCountryCode} ${SUPPORT.whatsapp}`,
      copyValue: SUPPORT.whatsapp, href: supportLinks.whatsapp, Icon: MessageCircle,
      color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/30",
    },
    {
      key: "email", label: "Correo", value: SUPPORT.email,
      copyValue: SUPPORT.email, href: supportLinks.email, Icon: Mail,
      color: "text-sky-400 bg-sky-500/10 border-sky-500/30",
    },
    {
      key: "instagram", label: "Instagram", value: `@${SUPPORT.instagram}`,
      copyValue: SUPPORT.instagram, href: supportLinks.instagram, Icon: Instagram,
      color: "text-pink-400 bg-pink-500/10 border-pink-500/30",
    },
  ];

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
          <LifeBuoy size={14} className="text-amber-400" /> ¿Necesitas ayuda?
        </p>
        <p className="text-xs text-slate-500 mt-0.5">Escríbenos por el canal que prefieras.</p>
      </div>

      {channels.map(({ key, label, value, copyValue, href, Icon, color }) => (
        <div key={key} className="flex items-center gap-3 p-3 rounded-lg bg-slate-800/60 border border-slate-700/60">
          <div className={`w-9 h-9 rounded-lg border flex items-center justify-center flex-shrink-0 ${color}`}>
            <Icon size={16} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] text-slate-500 uppercase tracking-wider">{label}</p>
            <p className="text-sm text-slate-200 truncate">{value}</p>
          </div>
          <button type="button" onClick={() => copy(key, copyValue)} title="Copiar"
            className="p-1.5 rounded-md text-slate-500 hover:text-amber-400 hover:bg-slate-700/60 transition-colors">
            {copied === key ? <CheckCircle2 size={14} className="text-emerald-400" /> : <Copy size={14} />}
          </button>
          <a href={href} target="_blank" rel="noopener noreferrer" title={`Abrir ${label}`}
            className="p-1.5 rounded-md text-slate-500 hover:text-amber-400 hover:bg-slate-700/60 transition-colors">
            <ExternalLink size={14} />
          </a>
        </div>
      ))}
    </div>
  );
}
