// ─────────────────────────────────────────────────────────────────────────────
// src/components/RolePanel.jsx
//
// Botón "Panel" junto a la insignia de rol en el header. Al abrirse muestra:
//   • "Mis Datos" → info del usuario logueado (todos)
//   • "Equipo"     → registrar empleados y editar sus PERMISOS GRANULARES
//                    (solo el Dueño, ver canManage)
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect } from "react";
import {
  LayoutPanelLeft, X, UserPlus, Users, Mail, Lock, User as UserIcon,
  Crown, Shield, RefreshCw, AlertCircle, CheckCircle, CheckCircle2, CreditCard,
  Power, PowerOff, ChevronDown, Settings2, Save, Receipt, Building2,
  Package, BarChart2, Warehouse, Truck, Sliders, Zap, Loader2,
  ScanBarcode, LifeBuoy, MessageCircle, Instagram, Copy, ExternalLink, Trash2
} from "lucide-react";
import { SUPPORT, supportLinks } from "../config/support";
import { PERMISSION_GROUPS, defaultPermissions, getEffectivePermissions } from "../config/permissions";
import { logAndGetErrorMessage } from "../utils/errors";
import { normalizePePhone, formatPePhone, PHONE_ERROR } from "../utils/phone";
import { updateMyPhone } from "../services/firestoreService";
import { validatePassword, generateTempPassword } from "../utils/passwordPolicy";
import PaywallScreen from "./PaywallScreen";
import DeviceSettingsView from "./DeviceSettingsView";
import EinvoiceSettings from "./EinvoiceSettings";
import EinvoiceDocuments from "./EinvoiceDocuments";

// Iconos por grupo de permisos (solo visual, permissions.js se queda sin JSX)
const GROUP_ICONS = {
  inventario:   <Package size={12} />,
  movimientos:  <BarChart2 size={12} />,
  almacen:      <Warehouse size={12} />,
  proveedores:  <Truck size={12} />,
  sistema:      <Sliders size={12} />,
};

// Plantillas rápidas de acceso — para no tener que marcar cada casilla a mano
// cada vez que se registra un empleado con un rol típico.
const ACCESS_PRESETS = [
  { id: "vendedor",   label: "🛒 Vendedor",    keys: ["ver_inventario", "registrar_ventas"] },
  { id: "almacenero", label: "🏬 Almacenero",  keys: ["ver_inventario", "ver_almacen", "gestionar_almacen"] },
  { id: "proveedores",label: "🚚 Proveedores", keys: ["ver_inventario", "ver_proveedores", "gestionar_proveedores"] },
  { id: "completo",   label: "👑 Acceso total",keys: null }, // null = todos los permisos
  { id: "basico",     label: "↺ Básico",       keys: [] },   // vacío = solo los default
];
function applyPreset(preset) {
  if (preset.keys === null) {
    const all = {};
    PERMISSION_GROUPS.forEach(g => g.permissions.forEach(p => { all[p.key] = true; }));
    return all;
  }
  if (preset.keys.length === 0) return defaultPermissions();
  const obj = {};
  PERMISSION_GROUPS.forEach(g => g.permissions.forEach(p => { obj[p.key] = preset.keys.includes(p.key); }));
  return obj;
}

// ── Insignia de rol reutilizable (solo distingue Dueño / Empleado) ───────────
export const RoleBadge = ({ role }) => {
  const isOwner = role === "owner";
  const Icon = isOwner ? Crown : Shield;
  return (
    <div className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 ${
      isOwner ? "bg-amber-500/10 border-amber-500/30 text-amber-400" : "bg-sky-500/10 border-sky-500/30 text-sky-400"
    } border rounded-lg`}>
      <Icon size={11} />
      <span className="text-xs font-medium">{isOwner ? "Dueño" : "Empleado"}</span>
    </div>
  );
};

// ── Editor de "Permisos de Acceso" reutilizable (alta y edición) ─────────────
function PermissionsEditor({ value, onChange, disabled, showPresets }) {
  const toggle = (key) => {
    if (disabled) return;
    onChange({ ...value, [key]: !value[key] });
  };
  const toggleGroup = (group, allOn) => {
    if (disabled) return;
    const next = { ...value };
    group.permissions.forEach(p => { next[p.key] = allOn; });
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {showPresets && (
        <div>
          <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 flex items-center gap-1"><Zap size={10} />Plantillas rápidas</p>
          <div className="flex flex-wrap gap-1.5">
            {ACCESS_PRESETS.map(preset => (
              <button key={preset.id} type="button" disabled={disabled}
                onClick={() => onChange(applyPreset(preset))}
                className="text-[11px] px-2.5 py-1 rounded-full border border-slate-700 bg-slate-800 text-slate-300 hover:border-amber-500/50 hover:text-amber-400 transition-colors disabled:opacity-50">
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {PERMISSION_GROUPS.map(group => {
        const allOn = group.permissions.every(p => !!value[p.key]);
        return (
        <div key={group.id}>
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-[10px] text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <span className="text-amber-400/70">{GROUP_ICONS[group.id]}</span>{group.label}
            </p>
            <button type="button" disabled={disabled} onClick={() => toggleGroup(group, !allOn)}
              className="text-[10px] text-slate-500 hover:text-amber-400 transition-colors disabled:opacity-50">
              {allOn ? "Quitar todo" : "Activar todo"}
            </button>
          </div>
          <div className="space-y-1.5">
            {group.permissions.map(perm => {
              const checked = !!value[perm.key];
              const danger  = perm.danger;
              return (
                <label
                  key={perm.key}
                  title={perm.help}
                  className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${
                    danger && checked
                      ? "bg-red-500/10 border-red-500/40"
                      : checked
                      ? "bg-amber-500/5 border-amber-500/20"
                      : "bg-slate-800/40 border-slate-700/60 hover:border-slate-600"
                  } ${disabled ? "opacity-60 cursor-not-allowed" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => toggle(perm.key)}
                    className={`mt-0.5 accent-amber-500 ${danger ? "accent-red-500" : ""}`}
                  />
                  <div className="min-w-0">
                    <p className={`text-xs font-medium ${danger && checked ? "text-red-400" : "text-slate-200"}`}>
                      {perm.label}
                      {danger && checked && <span className="ml-1.5 text-[10px] font-bold uppercase">⚠ Riesgoso</span>}
                    </p>
                    {perm.help && <p className="text-[11px] text-slate-500 leading-snug">{perm.help}</p>}
                  </div>
                </label>
              );
            })}
          </div>
        </div>
        );
      })}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Botón del navbar. Fuera del Panel abre la vista; dentro del Panel se transforma en
// "← Volver" (activo) y regresa al módulo en el que estaba el usuario.
export function RolePanelButton({ active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={active ? "Volver al módulo anterior" : "Abrir panel"}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
        active ? "bg-amber-500 text-slate-900 border-amber-500 hover:bg-amber-400" : "bg-slate-800 text-slate-300 border-slate-700 hover:border-slate-600"
      }`}
    >
      {active ? "← Volver" : <><LayoutPanelLeft size={13} /> Panel</>}
    </button>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Vista completa del Panel: se renderiza dentro del layout principal (debajo del navbar fijo),
// ya no como modal flotante. InventorySystem decide cuándo mostrarla y conserva el módulo anterior.
export default function RolePanelPage({
  userProfile, companyName, canManage,
  employees, employeesLoading,
  onRegisterEmployee, onChangePermissions, onToggleActive,
  billing, onSaveBilling,
  companyCurrency,
  subscription, isBlocked, trialDaysLeft, companyId, getIdToken,
}) {
  const [tab,      setTab]      = useState("perfil"); // "perfil" | "equipo" | "facturacion" | "dispositivos" | "soporte"
  const [showForm, setShowForm] = useState(false);
  const isOwner = userProfile?.role === "owner";
  const tabCls = (id) => `flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${tab === id ? "text-amber-400 border-b-2 border-amber-400" : "text-slate-500 hover:text-slate-300"}`;

  return (
    <section aria-label="Panel" className="max-w-3xl mx-auto">
      <h1 className="text-lg sm:text-xl font-bold text-white mb-4 flex items-center gap-2">
        <LayoutPanelLeft size={18} className="text-amber-400" /> Panel
      </h1>
      <div className="bg-slate-900 border border-slate-700 rounded-xl overflow-hidden">
        <div className="flex border-b border-slate-800 overflow-x-auto">
          <button onClick={() => setTab("perfil")} className={tabCls("perfil")}><UserIcon size={13} /> Mis Datos</button>
          {canManage && <button onClick={() => setTab("equipo")} className={tabCls("equipo")}><Users size={13} /> Equipo</button>}
          {isOwner && <button onClick={() => setTab("facturacion")} className={tabCls("facturacion")}><Receipt size={13} /> Facturación</button>}
          <button onClick={() => setTab("dispositivos")} title="Configurar lector de código de barras e impresora" className={tabCls("dispositivos")}>
            <ScanBarcode size={13} /> Dispositivos
          </button>
          <button onClick={() => setTab("soporte")} className={tabCls("soporte")}><LifeBuoy size={13} /> Soporte</button>
        </div>

        <div className="p-4 sm:p-6">
          {tab === "perfil" && (
            <PerfilTab
              userProfile={userProfile} companyName={companyName}
              companyCurrency={companyCurrency}
              subscription={subscription} isBlocked={isBlocked} trialDaysLeft={trialDaysLeft}
              companyId={companyId} getIdToken={getIdToken}
            />
          )}
          {tab === "equipo" && canManage && (
            <EquipoTab
              employees={employees}
              loading={employeesLoading}
              showForm={showForm}
              setShowForm={setShowForm}
              onRegisterEmployee={onRegisterEmployee}
              onChangePermissions={onChangePermissions}
              onToggleActive={onToggleActive}
              currentUid={userProfile?.id}
            />
          )}
          {tab === "facturacion" && isOwner && (
            <BillingTab billing={billing} onSave={onSaveBilling} companyId={companyId} />
          )}
          {tab === "dispositivos" && <DeviceSettingsView />}
          {tab === "soporte" && <SupportTab />}
        </div>
      </div>
    </section>
  );
}

// ── Pestaña: Soporte (contacto directo) ──────────────────────────────────────
function SupportTab() {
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

// ── Pestaña: Mis Datos ────────────────────────────────────────────────────────
function PerfilTab({ userProfile, companyName, subscription, isBlocked, trialDaysLeft, companyId, getIdToken }) {
  if (!userProfile) return null;
  const isOwner = userProfile.role === "owner";
  const perms = getEffectivePermissions(userProfile);
  const activeKeys = Object.entries(perms).filter(([, v]) => v).map(([k]) => k);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 pb-3 border-b border-slate-800">
        <div className="w-11 h-11 rounded-full bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center text-sm font-bold text-slate-900">
          {(userProfile.name || userProfile.email || "?")[0]?.toUpperCase()}
        </div>
        <div>
          <p className="text-sm font-semibold text-white">{userProfile.name || "Sin nombre"}</p>
          <p className="text-xs text-slate-500">{userProfile.email}</p>
        </div>
      </div>

      <Row label="Rol" value={isOwner ? "Dueño" : "Empleado"} />
      <Row label="Empresa" value={companyName} />
      <PhoneRow initialPhone={userProfile.phone} />
      <Row label="Estado" value={userProfile.active === false ? "Desactivado" : "Activo"} />

      {isOwner && (
        <SubscriptionSection
          subscription={subscription} isBlocked={isBlocked} trialDaysLeft={trialDaysLeft}
          companyId={companyId} companyName={companyName} getIdToken={getIdToken}
        />
      )}

      {!isOwner && (
        <div className="pt-2 border-t border-slate-800">
          <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">Mis permisos activos</p>
          {activeKeys.length === 0 ? (
            <p className="text-xs text-slate-600">Sin permisos asignados todavía.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {activeKeys.map(k => (
                <span key={k} className="text-[11px] px-2 py-0.5 bg-slate-800 border border-slate-700 rounded-full text-slate-300">
                  {labelFor(k)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Celular del usuario (se pide al crear la cuenta; aquí se ve y se puede agregar/corregir) ──
function PhoneRow({ initialPhone }) {
  const [phone, setPhone] = useState(initialPhone || "");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    const normalized = normalizePePhone(draft);
    if (draft.trim() !== "" && !normalized) { setError(PHONE_ERROR); return; }   // vacío = borrar el dato
    setSaving(true); setError("");
    try {
      const saved = await updateMyPhone(normalized);
      setPhone(saved || "");
      setEditing(false);
    } catch (e) {
      setError(logAndGetErrorMessage(e, "Error al guardar el celular:", "No se pudo guardar el celular."));
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-500 uppercase tracking-wider">Celular</span>
        <span className="flex items-center gap-2">
          <span className={phone ? "text-slate-200 font-medium" : "text-slate-500"}>{phone ? formatPePhone(phone) : "Sin registrar"}</span>
          <button type="button" onClick={() => { setDraft(phone); setError(""); setEditing(true); }}
            className="text-amber-400 hover:text-amber-300 underline text-[11px]">{phone ? "Cambiar" : "Agregar"}</button>
        </span>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <label htmlFor="my-phone" className="text-xs text-slate-500 uppercase tracking-wider block">Celular</label>
      <div className="flex gap-2">
        <input id="my-phone" type="tel" inputMode="tel" value={draft} onChange={e => setDraft(e.target.value)} placeholder="Ej: 987 654 321"
          className="flex-1 px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500" />
        <button type="button" onClick={save} disabled={saving} className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-900 hover:bg-amber-400 disabled:opacity-50">Guardar</button>
        <button type="button" onClick={() => setEditing(false)} disabled={saving} className="px-3 py-1.5 rounded-lg text-xs text-slate-300 border border-slate-700 hover:bg-slate-800">Cancelar</button>
      </div>
      {error && <p className="text-[11px] text-red-400">{error}</p>}
    </div>
  );
}

// ── Sección: Suscripción (pagar / renovar / estado — solo Dueño) ────────────
// A diferencia del bloqueo total de PaywallScreen.jsx (que solo aparece
// cuando ya venció), esto vive siempre visible en "Mis Datos" — así el
// Dueño puede ver de un vistazo si está al día, y pagar por adelantado
// cuando quiera, sin esperar a quedarse bloqueado. Reutiliza PaywallScreen
// en su modo `embedded` para no duplicar la lógica de cobro con Culqi
// (ver ese archivo).
function SubscriptionSection({ subscription, isBlocked, trialDaysLeft, companyId, companyName, getIdToken }) {
  const [showPay, setShowPay] = useState(false);

  const paidUntilDate = subscription?.paidUntil ? new Date(subscription.paidUntil) : null;
  const now = new Date().getTime();
  const isPaidActive = subscription?.status === "active" && paidUntilDate && paidUntilDate.getTime() > now;

  let statusLabel, tone;
  if (isBlocked) {
    tone = "red";
    statusLabel = "Vencida — renueva para seguir usando Invenxio";
  } else if (isPaidActive) {
    tone = "emerald";
    statusLabel = `Pagado hasta el ${paidUntilDate.toLocaleDateString("es-PE", { day: "2-digit", month: "long", year: "numeric" })}`;
  } else if (subscription?.status === "trial" && trialDaysLeft != null) {
    tone = "amber";
    statusLabel = `Prueba gratis — quedan ${trialDaysLeft} día${trialDaysLeft === 1 ? "" : "s"}`;
  } else {
    tone = "slate";
    statusLabel = "Sin información de suscripción todavía";
  }

  const TONE_CLASSES = {
    emerald: "bg-emerald-500/10 border-emerald-500/30 text-emerald-400",
    amber:   "bg-amber-500/10 border-amber-500/30 text-amber-400",
    red:     "bg-red-500/10 border-red-500/30 text-red-400",
    slate:   "bg-slate-800/60 border-slate-700 text-slate-400",
  };

  return (
    <div className="pt-3 border-t border-slate-800">
      <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
        <CreditCard size={11} /> Suscripción
      </p>

      {/* flex-wrap: en pantallas angostas el ícono + texto pueden pasar a
          dos líneas sin romper el recuadro (ej. "Pagado hasta el 15 de
          septiembre de 2026" es largo). */}
      <div className={`flex flex-wrap items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium mb-2 ${TONE_CLASSES[tone]}`}>
        {tone === "emerald" && <CheckCircle2 size={13} className="flex-shrink-0" />}
        {tone === "red" && <AlertCircle size={13} className="flex-shrink-0" />}
        <span className="min-w-0 break-words">{statusLabel}</span>
      </div>

      {!showPay ? (
        <button
          onClick={() => setShowPay(true)}
          className={`w-full text-xs font-semibold px-3 py-2 rounded-lg transition-colors ${
            isPaidActive
              ? "bg-transparent border border-slate-700 text-slate-400 hover:border-amber-500/50 hover:text-amber-400"
              : "bg-amber-500 hover:bg-amber-400 text-slate-900"
          }`}
        >
          {isBlocked ? "Renovar ahora" : isPaidActive ? "Pagar por adelantado" : "Pagar ahora"}
        </button>
      ) : (
        <div className="p-3 bg-slate-800/50 border border-slate-700/60 rounded-lg">
          <PaywallScreen
            embedded isOwner
            companyId={companyId}
            companyName={companyName}
            getIdToken={getIdToken}
          />
        </div>
      )}
    </div>
  );
}

function labelFor(key) {
  for (const g of PERMISSION_GROUPS) {
    const p = g.permissions.find(p => p.key === key);
    if (p) return p.label;
  }
  return key;
}

const Row = ({ label, value }) => (
  <div className="flex items-center justify-between text-xs">
    <span className="text-slate-500 uppercase tracking-wider">{label}</span>
    <span className="text-slate-200 font-medium">{value}</span>
  </div>
);

// ── Pestaña: Equipo (registrar empleados + lista con permisos editables) ────
function EquipoTab({
  employees, loading, showForm, setShowForm,
  onRegisterEmployee, onChangePermissions, onToggleActive, currentUid,
}) {
  return (
    <div className="space-y-3">
      {!showForm ? (
        <button onClick={() => setShowForm(true)}
          className="w-full flex items-center justify-center gap-2 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-semibold text-xs rounded-lg transition-colors">
          <UserPlus size={14} /> Registrar Empleado
        </button>
      ) : (
        <EmployeeForm
          onCancel={() => setShowForm(false)}
          onSubmit={async (data) => { await onRegisterEmployee(data); setShowForm(false); }}
        />
      )}

      <div className="pt-2 border-t border-slate-800">
        <p className="text-xs text-slate-500 uppercase tracking-wider mb-2">
          {loading ? "Cargando equipo…" : `Equipo (${employees.length})`}
        </p>

        {loading ? (
          <div className="flex justify-center py-4"><RefreshCw size={16} className="animate-spin text-slate-500" /></div>
        ) : (
          // max-h + overflow-y-auto SOLO en la lista (no en todo el panel):
          // así, con muchos empleados, el botón "Registrar Empleado" de
          // arriba se queda siempre visible en vez de perderse al scrollear
          // buscando un empleado más abajo.
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {employees.map(emp => (
              <EmployeeRow
                key={emp.uid}
                emp={emp}
                isSelf={emp.uid === currentUid}
                onChangePermissions={onChangePermissions}
                onToggleActive={onToggleActive}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Pestaña: Facturación (Datos del Dueño para emitir comprobantes) ─────────
function BillingTab({ billing, onSave, companyId }) {
  const [form, setForm] = useState(() => ({
    razonSocial: billing?.razonSocial || "",
    ruc:         billing?.ruc         || "",
    direccion:   billing?.direccion   || "",
    telefono:    billing?.telefono    || "",
    email:       billing?.email       || "",
    serie:       billing?.serie       ?? "F001",
    printFormat: billing?.printFormat || "a4",
  }));
  const [saving,  setSaving]  = useState(false);
  const [saved,   setSaved]   = useState(false);
  const [error,   setError]   = useState("");
  // BUG QUE ESTO CORRIGE: antes el guard de abajo era solo `if (!saving)`,
  // así que si `billing` se refrescaba desde afuera (ej. la suscripción de
  // Realtime de la empresa disparando de nuevo, con los mismos valores de
  // siempre pero un objeto nuevo) MIENTRAS el Dueño estaba a media edición
  // sin haber apretado "Guardar" todavía (`saving` seguía en `false`), el
  // formulario se pisaba con lo que hubiera en el servidor y se perdía lo
  // que estaba escribiendo. `dirty` marca "hay cambios sin guardar" desde
  // el primer tecleo hasta que se guarda con éxito — ahí sí es seguro
  // sincronizar con lo que llega de afuera.
  const [dirty,   setDirty]   = useState(false);

  // Si llegan datos nuevos desde Supabase (o se cargan por primera vez),
  // refrescamos el formulario solo si el Dueño no tiene cambios sin guardar.
  useEffect(() => {
    if (!dirty) {
      setForm({
        razonSocial: billing?.razonSocial || "",
        ruc:         billing?.ruc         || "",
        direccion:   billing?.direccion   || "",
        telefono:    billing?.telefono    || "",
        email:       billing?.email       || "",
        serie:       billing?.serie       ?? "F001",
        printFormat: billing?.printFormat || "a4",
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billing]);

  function set(key, value) {
    setForm(f => ({ ...f, [key]: value }));
    setDirty(true);
    setSaved(false);
  }

  const [confirmClear, setConfirmClear] = useState(false);
  async function handleClear() {
    setError(""); setSaving(true);
    const empty = { razonSocial: "", ruc: "", direccion: "", telefono: "", email: "", serie: "", printFormat: "a4" };
    try {
      await onSave(empty);
      setForm(empty); setDirty(false); setSaved(false); setConfirmClear(false);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al borrar datos de facturación:", "No se pudieron borrar los datos."));
    }
    setSaving(false);
  }

  async function handleSave() {
    setError("");
    if (!form.razonSocial.trim()) {
      setError("La razón social / nombre del negocio es obligatoria.");
      return;
    }
    setSaving(true);
    try {
      await onSave(form);
      setDirty(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al guardar datos de facturación:", "No se pudo guardar."));
    }
    setSaving(false);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 p-2.5 bg-sky-500/10 border border-sky-500/30 rounded-lg text-[11px] text-sky-300 leading-snug">
        <Building2 size={13} className="flex-shrink-0 mt-0.5" />
        Estos datos aparecen en los comprobantes (PDF) que se generan al registrar una venta o al marcar una compra a proveedor como "Entregado". Son comprobantes de uso interno; para boletas y facturas con validez SUNAT activa la facturación electrónica más abajo.
      </div>

      {error && (
        <div className="flex items-start gap-2 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-[11px] text-red-400">
          <AlertCircle size={12} className="flex-shrink-0 mt-0.5" />{error}
        </div>
      )}

      <FieldMini label="Razón Social / Nombre del negocio *" value={form.razonSocial} onChange={v => set("razonSocial", v)} placeholder="Ej: Invenxio E.I.R.L." />
      <div className="grid grid-cols-2 gap-2">
        <FieldMini label="RUC / DNI" value={form.ruc} onChange={v => set("ruc", v)} placeholder="20123456789" />
        <FieldMini label="Serie comprobante" value={form.serie} onChange={v => set("serie", v.toUpperCase())} placeholder="F001" />
      </div>
      <FieldMini label="Dirección" value={form.direccion} onChange={v => set("direccion", v)} placeholder="Av. Ejemplo 123, Lima" />
      <div className="grid grid-cols-2 gap-2">
        <FieldMini label="Teléfono" value={form.telefono} onChange={v => set("telefono", v)} placeholder="987 654 321" />
        <FieldMini label="Email" value={form.email} onChange={v => set("email", v)} placeholder="contacto@negocio.com" type="email" />
      </div>

      <div>
        <label className="block text-[10px] text-slate-500 uppercase tracking-wider mb-1">Formato de impresión</label>
        <div className="grid grid-cols-3 gap-1.5">
          {[
            { id: "a4",         label: "PDF (A4)" },
            { id: "termica_80", label: "Térmica 80mm" },
            { id: "termica_58", label: "Térmica 58mm" },
          ].map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => set("printFormat", opt.id)}
              className={`px-2 py-2 rounded-lg text-[11px] font-semibold border transition-colors ${
                form.printFormat === opt.id
                  ? "bg-amber-500 border-amber-500 text-slate-900"
                  : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-500"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-slate-500 mt-1.5 leading-snug">
          "Térmica" imprime un ticket angosto con el diálogo de impresión del navegador — funciona con cualquier
          impresora de tickets que el dispositivo reconozca como impresora (USB/Bluetooth con su driver, o apps
          puente como RawBT en Android). En cualquier momento se puede reimprimir un comprobante puntual en el otro
          formato desde Historial.
        </p>
      </div>

      <button
        onClick={handleSave}
        disabled={saving}
        className="w-full flex items-center justify-center gap-1.5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold text-xs rounded-lg transition-colors"
      >
        {saving ? <RefreshCw size={13} className="animate-spin" /> : saved ? <CheckCircle size={13} /> : <Save size={13} />}
        {saved ? "Guardado" : "Guardar datos de facturación"}
      </button>
      {!confirmClear ? (
        <button onClick={() => setConfirmClear(true)} disabled={saving}
          className="w-full flex items-center justify-center gap-1.5 py-2 text-[11px] text-red-400 hover:text-red-300 border border-red-500/30 hover:border-red-500/50 rounded-lg transition-colors">
          <Trash2 size={12} /> Borrar datos de facturación
        </button>
      ) : (
        <div role="alertdialog" aria-label="Confirmar borrado" className="p-2.5 bg-red-500/10 border border-red-500/30 rounded-lg space-y-2">
          <p className="text-[11px] text-red-300 leading-snug">Se vaciarán razón social, RUC, serie, dirección, teléfono y email de tus comprobantes. Hasta que los vuelvas a llenar, los PDF saldrán como "Mi Empresa".</p>
          <div className="flex gap-2">
            <button onClick={handleClear} disabled={saving} className="flex-1 py-2 bg-red-500 hover:bg-red-400 disabled:bg-slate-700 text-white text-xs font-semibold rounded-lg">Sí, borrar</button>
            <button onClick={() => setConfirmClear(false)} className="px-3 py-2 text-xs text-slate-400 hover:text-slate-200">Cancelar</button>
          </div>
        </div>
      )}

      {companyId && <EinvoiceSettings companyId={companyId} />}
      {companyId && <EinvoiceDocuments companyId={companyId} />}
    </div>
  );
}

const FieldMini = ({ label, value, onChange, ...props }) => (
  <div>
    <label className="block text-[10px] text-slate-500 uppercase tracking-wider mb-1">{label}</label>
    <input
      {...props}
      value={value}
      onChange={e => onChange(e.target.value)}
      autoComplete="off"
      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"
    />
  </div>
);

function EmployeeRow({ emp, isSelf, onChangePermissions, onToggleActive }) {
  const isOwner  = emp.role === "owner";
  const isActive = emp.active !== false;
  const [editing, setEditing] = useState(false);
  const [draft,   setDraft]   = useState(() => getEffectivePermissions(emp));
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState("");
  // HALLAZGO CORREGIDO: no existía estado de error en este componente, y
  // onToggleActive() se llamaba sin await ni try/catch (fire-and-forget) —
  // si onChangePermissions u onToggleActive fallaban (RLS, red, etc.), no
  // pasaba NADA visible: el spinner se apagaba (gracias al `finally`, que sí
  // existía) pero sin ningún mensaje, como si el permiso se hubiera
  // guardado cuando en realidad no se guardó nada.
  const [togglingActive, setTogglingActive] = useState(false);

  async function handleSave() {
    setSaving(true); setError("");
    try {
      await onChangePermissions(emp.uid, draft);
      setEditing(false);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al guardar permisos:", "No se pudieron guardar los permisos."));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive() {
    setTogglingActive(true); setError("");
    try {
      await onToggleActive(emp.uid, !isActive);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al cambiar el acceso del empleado:", "No se pudo cambiar el acceso."));
    } finally {
      setTogglingActive(false);
    }
  }

  return (
    <div className="bg-slate-800/60 border border-slate-700/60 rounded-lg overflow-hidden">
      <div className="flex items-center gap-2 p-2">
        <div className="w-7 h-7 rounded-full bg-slate-700 flex items-center justify-center text-[11px] font-bold text-slate-300 flex-shrink-0">
          {(emp.name || emp.email || "?")[0]?.toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium text-slate-200 truncate">
            {emp.name || emp.email} {isSelf && <span className="text-slate-500">(tú)</span>}
          </p>
          <p className="text-[11px] text-slate-500 truncate">{emp.email}</p>
        </div>

        {isOwner ? (
          <span className="text-[11px] text-amber-400 font-semibold flex items-center gap-1">
            <Crown size={11} /> Dueño
          </span>
        ) : (
          <>
            <button
              onClick={() => setEditing(e => !e)}
              title="Editar permisos"
              aria-label="Editar permisos"
              className={`p-1.5 rounded-lg transition-colors ${editing ? "bg-amber-500/20 text-amber-400" : "text-slate-400 hover:bg-slate-700 hover:text-slate-200"}`}
            >
              <Settings2 size={13} />
            </button>
            <button
              title={isActive ? "Desactivar acceso" : "Activar acceso"}
              aria-label={isActive ? "Desactivar acceso" : "Activar acceso"}
              disabled={isSelf || togglingActive}
              onClick={handleToggleActive}
              className={`p-1.5 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${isActive ? "text-emerald-400 hover:bg-emerald-500/10" : "text-slate-600 hover:bg-slate-700"}`}
            >
              {togglingActive ? <RefreshCw size={13} className="animate-spin" /> : isActive ? <Power size={13} /> : <PowerOff size={13} />}
            </button>
            <ChevronDown size={13} className={`text-slate-600 transition-transform ${editing ? "rotate-180" : ""}`} />
          </>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-1.5 mx-2 mb-2 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-[11px] text-red-400">
          <AlertCircle size={12} className="flex-shrink-0 mt-0.5" />{error}
        </div>
      )}

      {!isOwner && editing && (
        <div className="p-3 pt-1 border-t border-slate-700/60 bg-slate-900/40">
          <PermissionsEditor value={draft} onChange={setDraft} showPresets />
          <button
            onClick={handleSave}
            disabled={saving}
            className="w-full mt-3 flex items-center justify-center gap-1.5 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold text-xs rounded-lg transition-colors"
          >
            {saving ? <RefreshCw size={13} className="animate-spin" /> : <Save size={13} />} Guardar permisos
          </button>
        </div>
      )}
    </div>
  );
}

// ── Mini formulario de alta de empleado ───────────────────────────────────────
export function EmployeeForm({ onSubmit, onCancel }) {
  const [name,        setName]        = useState("");
  const [email,       setEmail]       = useState("");
  const [password,    setPassword]    = useState("");
  const [permissions, setPermissions] = useState(() => defaultPermissions());
  const [loading,     setLoading]     = useState(false);
  const [error,       setError]       = useState("");
  const [success,     setSuccess]     = useState(false);
  const [showPw,      setShowPw]      = useState(false);

  async function handleSubmit() {
    setError("");
    if (!name || !email) { setError("Completa nombre y correo."); return; }
    // Misma política que valida el servidor (api/create-employee.js): ahí es obligatoria.
    const pw = validatePassword(password, { email, name });
    if (!pw.ok) { setError(pw.message); return; }
    setLoading(true);
    try {
      await onSubmit({ name, email, password, permissions });
      setSuccess(true);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al registrar empleado:", "No se pudo registrar al empleado."));
    }
    setLoading(false);
  }

  if (success) {
    return (
      <div className="flex items-center gap-2 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-xs text-emerald-400">
        <CheckCircle size={14} className="flex-shrink-0" />
        <span>
          ¡Empleado registrado! Ya puede iniciar sesión. Contraseña temporal:{" "}
          <code className="px-1 py-0.5 bg-slate-900 rounded text-emerald-300 select-all">{password}</code>
          {" "}— deberá cambiarla en su primer ingreso.
        </span>
      </div>
    );
  }

  return (
    <div className="p-3 bg-slate-800/60 border border-slate-700 rounded-lg space-y-3">
      {error && (
        <div className="flex items-start gap-2 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-[11px] text-red-400">
          <AlertCircle size={12} className="flex-shrink-0 mt-0.5" />{error}
        </div>
      )}
      <InputMini icon={<UserIcon size={12} />} placeholder="Nombre del empleado" value={name} onChange={setName} />
      <InputMini icon={<Mail size={12} />} placeholder="correo@empresa.com" value={email} onChange={setEmail} type="email" />
      <div className="flex gap-2">
        <div className="flex-1">
          <InputMini icon={<Lock size={12} />} placeholder="Contraseña temporal (mín. 10)" value={password} onChange={setPassword} type={showPw ? "text" : "password"} />
        </div>
        <button type="button" onClick={() => { setPassword(generateTempPassword()); setShowPw(true); }}
          className="px-2.5 text-[11px] text-amber-400 hover:text-amber-300 border border-slate-700 rounded-lg transition-colors whitespace-nowrap">
          Generar
        </button>
        <button type="button" onClick={() => setShowPw(!showPw)} aria-label={showPw ? "Ocultar contraseña" : "Mostrar contraseña"}
          className="px-2.5 text-[11px] text-slate-400 hover:text-slate-200 border border-slate-700 rounded-lg transition-colors">
          {showPw ? "Ocultar" : "Ver"}
        </button>
      </div>
      <p className="text-[10px] text-slate-500 -mt-1.5">El empleado deberá cambiarla en su primer inicio de sesión.</p>

      <div>
        <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5">Permisos de Acceso</p>
        <PermissionsEditor value={permissions} onChange={setPermissions} showPresets />
      </div>

      <div className="flex gap-2 pt-1">
        <button onClick={onCancel} className="flex-1 py-2 text-xs text-slate-400 hover:text-slate-200 border border-slate-700 rounded-lg transition-colors">
          Cancelar
        </button>
        <button
          onClick={handleSubmit}
          disabled={loading}
          aria-label="Crear cuenta"
          className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold text-xs rounded-lg transition-colors"
        >
          {loading ? <RefreshCw size={13} className="animate-spin" /> : "Crear cuenta"}
        </button>
      </div>
    </div>
  );
}

const InputMini = ({ icon, value, onChange, ...props }) => (
  <div className="relative">
    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500">{icon}</span>
    <input
      {...props}
      value={value}
      onChange={e => onChange(e.target.value)}
      autoComplete="off"
      className="w-full pl-7 pr-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"
    />
  </div>
);
