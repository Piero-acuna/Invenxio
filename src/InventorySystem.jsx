// ─────────────────────────────────────────────────────────────────────────────
// src/InventorySystem.jsx  –  Invenxio v4.1
//
// Punto de entrada del sistema una vez autenticado: header, pestañas visibles
// según permisos, panel de equipo/facturación (RolePanel) y el módulo activo.
//
// Los 4 módulos de contenido (Inventario, Movimientos, Almacén, Proveedores)
// y las piezas compartidas (código de barras, historial, hook de colección)
// viven en archivos separados bajo src/modules/, src/components/ y
// src/hooks/ — este archivo se mantuvo como un monolito de ~2900 líneas
// hasta la refactorización; dividirlo hizo mucho más fácil navegar el
// proyecto y reduce el riesgo de conflictos de merge entre módulos.
// ─────────────────────────────────────────────────────────────────────────────
import { LegalFooter } from "./components/legal/LegalLayout";
import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import {
  AlertTriangle, Box, LogOut, Loader2, Warehouse,
  Package, BarChart2, Truck, LayoutDashboard,
} from "lucide-react";
import { useAuth } from "./contexts/AuthContext";
import {
  subscribeToEmployees, updateUserPermissions, setEmployeeActive,
  subscribeToCompany, updateCompanyBilling, subscribeToSubscription,
} from "./services/dataService";
import RolePanelPage, { RolePanelButton, RoleBadge } from "./components/RolePanel";
import { hasPermission, canSeeTab, TAB_DEFS } from "./config/permissions";
import { planFor } from "./config/plans";
import { useCollection } from "./hooks/useCollection";
import { useWarehouseData } from "./hooks/useWarehouseData";
import { getExpiryStatus, getExpiryBadgeClass } from "./utils/expiry";
import { StatusBadge } from "./components/shared/StatusUI";
import PaywallScreen from "./components/PaywallScreen";
import PlanLock from "./components/PlanLock";
import TrialBanner   from "./components/TrialBanner";
import { logError } from "./utils/logger";

// Cada módulo (y sus dependencias pesadas como jsPDF/html2canvas, que solo
// usan Movimientos y Proveedores para las facturas) se carga bajo demanda,
// solo cuando el usuario abre esa pestaña — en vez de venir todos juntos en
// el bundle inicial. Esto es lo que reduce el aviso de Vite de "bloque de
// más de 500 kB": antes TODO el código de los 5 módulos se descargaba antes
// de poder ver siquiera el login.
const DashboardModule = lazy(() => import("./modules/DashboardModule"));
const InventoryModule  = lazy(() => import("./modules/InventoryModule"));
const MovementsModule  = lazy(() => import("./modules/MovementsModule"));
const SuppliersModule  = lazy(() => import("./modules/SuppliersModule"));
const WarehouseModule  = lazy(() => import("./WarehouseModule"));

// ══════════════════════════════════════════════════════════════════════════════
// ROOT — Invenxio
// ══════════════════════════════════════════════════════════════════════════════
// Wrapper que provee el catálogo de TIENDA al módulo de almacén, solo como
// destino posible del botón "Enviar a Inventario" — el almacén NUNCA elige
// productos de este catálogo para su propio stock, tiene el suyo propio.
// `storeProducts` y los 4 datos de almacén llegan ya cargados desde
// InventorySystem.jsx (compartidos con SuppliersModule.jsx y
// MovementsModule.jsx) — este wrapper ya no abre ninguna suscripción propia.
function WarehouseModuleWrapper({ companyId, userName, canManage, storeProducts, locations, stock, movements, warehouseProducts, loadingWarehouse, expiryLots, canViewFinance, canCreateProduct, plan }) {
  return (
    <WarehouseModule
      companyId={companyId} userName={userName} storeProducts={storeProducts} canManage={canManage}
      locations={locations} stock={stock} movements={movements} warehouseProducts={warehouseProducts} loading={loadingWarehouse}
      expiryLots={expiryLots} canViewFinance={canViewFinance} canCreateProduct={canCreateProduct} plan={plan}
    />
  );
}

// Loader liviano mientras se descarga el chunk del módulo elegido.
function ModuleLoader() {
  return (
    <div className="flex items-center justify-center py-24">
      <Loader2 size={24} className="animate-spin text-amber-400" />
    </div>
  );
}

export default function InventoryApp() {
  const { currentUser, userProfile, companyName, companyCurrency, logout, registerEmployee } = useAuth();
  const companyId = userProfile?.companyId;
  const userName  = userProfile?.name || currentUser?.email || "Usuario";
  const isOwner   = userProfile?.role === "owner";
  const canManage = isOwner; // solo el Dueño registra/gestiona empleados

  // M-07: fallos de carga en curso de las suscripciones de empresa/plan (se reintentan solas).
  const [loadErrors, setLoadErrors] = useState({});

  // ── Estado de prueba gratis / pago ──────────────────────────────────────
  // `subscription === undefined` = todavía cargando. `null` = no existe el
  // documento (no debería pasar en una empresa creada normalmente, pero si
  // pasa, se trata como bloqueado — mejor fallar cerrado que dejar pasar).
  const [subscription, setSubscription] = useState(undefined);
  useEffect(() => {
    if (!companyId) return;
    return subscribeToSubscription(companyId, setSubscription,
      (err) => setLoadErrors(prev => (!!prev.subscription === !!err ? prev : { ...prev, subscription: !!err })));
  }, [companyId]);

  // Plan contratado (Básico / Completo): define límites y funciones. El servidor los hace cumplir (0058); aquí solo se
  // muestran o se ocultan. Mientras la suscripción carga (o si no trae plan) vale el plan por defecto, como en la base.
  const plan = planFor(subscription?.tier);

  // ── Permisos del usuario actual: definen qué pestañas y botones ve ────────
  const visibleTabs = ["dashboard", "inventory", "movements", "warehouse", "suppliers"]
    .filter(id => canSeeTab(userProfile, id))
    .map(id => ({ id, ...TAB_DEFS[id] }));

  const perms = {
    verInventario:        hasPermission(userProfile, "ver_inventario"),
    crearProductos:       hasPermission(userProfile, "crear_productos"),
    editarProductos:      hasPermission(userProfile, "editar_productos"),
    registrarVentas:      hasPermission(userProfile, "registrar_ventas"),
    registrarCompras:     hasPermission(userProfile, "registrar_compras"),
    // El Almacén solo existe en el plan Completo: sin él no hay permiso que valga.
    verAlmacen:           plan.warehouse && hasPermission(userProfile, "ver_almacen"),
    gestionarAlmacen:     plan.warehouse && hasPermission(userProfile, "gestionar_almacen"),
    // Igual que el Almacén: Proveedores solo existe en el plan Completo (la pestaña se ve, bloqueada).
    verProveedores:       plan.suppliers && hasPermission(userProfile, "ver_proveedores"),
    gestionarProveedores: plan.suppliers && hasPermission(userProfile, "gestionar_proveedores"),
    verMetricas:          hasPermission(userProfile, "ver_metricas_financieras"),
    eliminarRegistros:    hasPermission(userProfile, "eliminar_registros"),
  };

  const [requestedTab, setActiveTab] = useState(visibleTabs[0]?.id || "inventory");
  // Si cambian los permisos (o el usuario) y la pestaña elegida ya no está
  // permitida, se muestra la primera pestaña que sí puede ver. Se DERIVA al
  // renderizar (sin efecto): L-07, evita un render extra con la pestaña vieja.
  const activeTab = !visibleTabs.length || visibleTabs.some(t => t.id === requestedTab)
    ? requestedTab
    : visibleTabs[0].id;

  // ── Equipo de la empresa (solo se carga si el usuario puede gestionarlo) ──
  // El estado se guarda junto con la empresa a la que pertenece: "cargando" y la
  // lista se derivan al renderizar (L-07: sin setState síncrono dentro del efecto).
  const [employeesState, setEmployeesState] = useState({ key: null, items: [] });
  const canLoadEmployees = !!(companyId && canManage);
  const employees        = employeesState.key === companyId ? employeesState.items : [];
  const employeesLoading = canLoadEmployees && employeesState.key !== companyId;
  useEffect(() => {
    if (!canLoadEmployees) return undefined;
    const unsub = subscribeToEmployees(companyId, (items) => {
      setEmployeesState({ key: companyId, items });
    });
    return unsub;
  }, [companyId, canLoadEmployees]);

  // HALLAZGO CORREGIDO: estos 5 handlers (los de acá abajo también) no
  // tenían NINGÚN try/catch propio — simplemente reenviaban la llamada tal
  // cual. Hoy no es un bug activo porque cada lugar que los invoca (ver
  // RolePanel.jsx: EmployeeForm.handleSubmit, EmployeeRow.handleSave/
  // handleToggleActive, CurrencySection.handleSave, BillingTab.handleSave)
  // SÍ los envuelve en su propio try/catch con logAndGetErrorMessage — pero
  // que la única red de seguridad esté en el llamador es frágil: si mañana
  // alguien agrega un botón nuevo que llame a uno de estos handlers y se
  // olvida del try/catch, el error se vuelve una promise rejection sin
  // atrapar y sin ningún rastro en consola. Acá se loguea SIEMPRE, en el
  // origen, y se re-lanza tal cual para que el catch de quien llama (que
  // sigue siendo el responsable de mostrarle algo al usuario) seguga
  // funcionando exactamente igual que antes.
  async function handleRegisterEmployee({ name, email, password, permissions }) {
    try {
      await registerEmployee(email, password, name, permissions);
    } catch (err) {
      logError("Error al registrar empleado:", err);
      throw err;
    }
  }
  async function handleChangePermissions(uid, permissions) {
    try {
      await updateUserPermissions(companyId, uid, permissions);
    } catch (err) {
      logError("Error al cambiar permisos del empleado:", err);
      throw err;
    }
  }
  async function handleToggleActive(uid, active) {
    try {
      await setEmployeeActive(companyId, uid, active);
    } catch (err) {
      logError("Error al activar/desactivar empleado:", err);
      throw err;
    }
  }

  // ── Datos de Facturación de la empresa (Razón Social, RUC, etc.) ──────────
  const [billing, setBilling] = useState(null);
  useEffect(() => {
    if (!companyId) return;
    const unsub = subscribeToCompany(companyId, (company) => {
      setBilling(company?.billing || null);
    }, (err) => setLoadErrors(prev => (!!prev.company === !!err ? prev : { ...prev, company: !!err })));
    return unsub;
  }, [companyId]);

  async function handleSaveBilling(data) {
    try {
      await updateCompanyBilling(companyId, data);
    } catch (err) {
      logError("Error al guardar datos de facturación:", err);
      throw err;
    }
  }

  const subLoading = !!companyId && subscription === undefined;
  // El linter del proyecto marca Date.now() como "función impura" en el
  // cuerpo del componente (react-hooks/purity) — new Date().getTime() es
  // equivalente y es el patrón que ya usa el resto de la app (ver
  // DashboardModule.jsx), así que seguimos esa misma convención acá.
  const now = new Date().getTime();
  const trialEndsAt = subscription?.trialEndsAt ? new Date(subscription.trialEndsAt).getTime() : null;
  const paidUntil   = subscription?.paidUntil   ? new Date(subscription.paidUntil).getTime()   : null;

  const isBlocked = !subLoading && (
    !subscription ||
    (subscription.status === "trial"  && (!trialEndsAt || trialEndsAt <= now)) ||
    (subscription.status === "active" && (!paidUntil   || paidUntil   <= now)) ||
    (subscription.status !== "trial" && subscription.status !== "active")
  );
  const blockReason = subscription?.status === "active" ? "expired" : "trial";
  const trialDaysLeft = (subscription?.status === "trial" && trialEndsAt && trialEndsAt > now)
    ? Math.ceil((trialEndsAt - now) / 86400000)
    : null;

  // "products" y "suppliers" se cargan UNA sola vez acá (InventorySystem
  // ya los necesitaba para el indicador de stock bajo del header) y se
  // pasan como prop a Dashboard e Inventario en vez de que cada uno abra su
  // propia suscripción — antes "products" se descargaba y suscribía 4
  // veces por separado (acá, en Dashboard, en Inventario y en Movimientos)
  // para exactamente los mismos datos.
  const [products, loadingProducts, errProducts]   = useCollection(companyId, "products",  "name");
  const [suppliers, loadingSuppliers, errSuppliers] = useCollection(companyId, "suppliers", "name");
  // "supplierSales" compartido entre MovementsModule (Historial) y
  // SuppliersModule (Ventas a Proveedores) — misma tabla, mismo orden, sin
  // límite en ambos casos, así que una sola copia sirve para los dos.
  const [supplierSales, loadingSupplierSales, errSupplierSales] = useCollection(companyId, "supplierSales", "createdAt");
  // Los 4 datos de Almacén (locations, stock, movements, warehouseProducts)
  // se cargan UNA sola vez acá y se comparten entre WarehouseModule,
  // SuppliersModule (necesita los 3 primeros) y MovementsModule (solo
  // necesita `movements`, para su Historial) — antes cada uno abría sus
  // propias suscripciones independientes a las mismas 4 tablas.
  const { locations, stock, movements, warehouseProducts, loading: loadingWarehouse, error: errWarehouse } = useWarehouseData(companyId);
  // Lotes de caducidad (Inventario + Almacén, ver 0023_product_expiry_
  // lots.sql) — una sola suscripción compartida entre InventoryModule
  // (badges de producto) y WarehouseModule→ProductosTab, igual que el
  // resto de datos de esta pantalla.
  const [expiryLots, , errExpiryLots] = useCollection(companyId, "productExpiryLots", "expiryDate");
  // M-07: algún dato no pudo cargarse (red caída, servidor…). Las suscripciones reintentan solas; mientras
  // tanto se avisa, en vez de dejar pantallas "cargando" sin explicación o listas vacías que parecen reales.
  const loadFailed = !!(errProducts || errSuppliers || errSupplierSales || errWarehouse || errExpiryLots
    || loadErrors.company || loadErrors.subscription);
  const lowStock     = products.filter(p => p.status !== "En Stock").length;
  // Productos (de cualquiera de los 2 catálogos) con al menos un lote ya
  // vencido o por vencer (≤30 días, ver EXPIRY_SOON_DAYS) — un solo conteo
  // por producto aunque tenga varios lotes urgentes a la vez.
  const expiringCount = useMemo(() => {
    const seen = new Set();
    expiryLots.forEach(lot => {
      const { status } = getExpiryStatus(lot.expiryDate);
      if (status === "expired" || status === "soon") seen.add(`${lot.catalog}:${lot.productId}`);
    });
    return seen.size;
  }, [expiryLots]);
  // Plan Básico: solo alertas de stock bajo y agotados (sin vencimientos).
  const alertCount = lowStock + (plan.smartAlerts ? expiringCount : 0);
  const [showAlerts, setShowAlerts] = useState(false);
  // El Panel es una vista completa (no un modal): mientras está abierto se oculta el módulo activo
  // —sin desmontarlo, para conservar su estado— y el botón del navbar pasa a "← Volver".
  const [panelOpen, setPanelOpen] = useState(false);
  const panelVisible = panelOpen && !isBlocked && !subLoading;
  useEffect(() => { if (panelVisible) window.scrollTo?.(0, 0); }, [panelVisible]);

  // Mapas id → nombre para poder mostrar el nombre del producto en el panel
  // de alertas (los lotes solo guardan productId, ver product_expiry_lots) —
  // separados por catálogo porque un mismo id puede existir en Inventario y
  // en Almacén como productos distintos.
  const productNameById = useMemo(() => {
    const map = {};
    products.forEach(p => { map[p.id] = p.name; });
    return map;
  }, [products]);
  const warehouseProductNameById = useMemo(() => {
    const map = {};
    warehouseProducts.forEach(p => { map[p.id] = p.name; });
    return map;
  }, [warehouseProducts]);

  // Detalle (nombre + fecha) de cada LOTE vencido o por vencer, para el
  // panel de alertas — a diferencia de `expiringCount` (que cuenta 1 vez
  // por producto), acá se lista cada lote urgente por separado, ordenado
  // del más vencido/próximo a vencer al que menos urge.
  const expiringItems = useMemo(() => {
    const items = [];
    if (!plan.smartAlerts) return items;
    expiryLots.forEach(lot => {
      const { status, days } = getExpiryStatus(lot.expiryDate);
      if (status !== "expired" && status !== "soon") return;
      const name = lot.catalog === "inventario" ? productNameById[lot.productId] : warehouseProductNameById[lot.productId];
      if (!name) return; // producto ya eliminado — no hay nada que mostrarle al usuario
      items.push({ id: lot.id, name, catalog: lot.catalog, expiryDate: lot.expiryDate, status, days });
    });
    return items.sort((a, b) => new Date(`${a.expiryDate}T12:00:00`) - new Date(`${b.expiryDate}T12:00:00`));
  }, [expiryLots, productNameById, warehouseProductNameById, plan.smartAlerts]);

  const lowStockItems = useMemo(() => products.filter(p => p.status !== "En Stock"), [products]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100" style={{ fontFamily: "'IBM Plex Sans','DM Sans',system-ui,sans-serif" }}>
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur-sm sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 md:px-6">
          <div className="flex items-center justify-between h-13 sm:h-14 gap-2">
            {/* LEFT: logo + insignia + panel */}
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <div className="w-7 h-7 sm:w-8 sm:h-8 bg-amber-500 rounded-lg flex items-center justify-center shadow-md shadow-amber-500/30">
                  <Box size={14} className="text-slate-900" />
                </div>
                <div className="hidden xs:block sm:block">
                  <span className="font-extrabold text-white text-sm sm:text-base tracking-tight">Inven</span>
                  <span className="font-extrabold text-amber-400 text-sm sm:text-base tracking-tight">xio</span>
                  <span className="text-xs text-slate-600 ml-1 font-mono">v1</span>
                </div>
              </div>
              <RoleBadge role={userProfile?.role} />
              {/*
                Bloqueo estricto de capa 1 (UI): si la suscripción está
                inactiva (isBlocked), el panel NO se oculta con CSS ni se
                deja "disabled" — se deja de renderizar por completo, así
                que React lo desmonta del DOM. Esto elimina el "Registrar
                Empleado" (EquipoTab) como vector: no existe ningún nodo
                del árbol que un usuario pueda reabrir con devtools/estado
                de React para volver a mostrarlo mientras isBlocked siga
                en true. El pago (PaywallScreen) tiene su propio flujo de
                cobro independiente del Panel, así que no se pierde ninguna
                función necesaria durante el bloqueo.
              */}
              {!isBlocked && (
                <RolePanelButton active={panelVisible} onClick={() => setPanelOpen(o => !o)} />
              )}
            </div>

            {/* RIGHT: alertas + usuario + cerrar sesión */}
            <div className="flex items-center gap-1.5 sm:gap-3 flex-shrink-0">
              {alertCount > 0 && (
                <div className="relative">
                  <button
                    onClick={() => setShowAlerts(v => !v)}
                    title={plan.smartAlerts ? `${lowStock} de stock bajo/agotado · ${expiringCount} por vencer o vencidos` : `${lowStock} de stock bajo/agotado`}
                    className="flex items-center gap-1 sm:gap-1.5 text-xs text-amber-400 bg-amber-500/10 border border-amber-500/30 px-2 sm:px-3 py-1.5 rounded-lg hover:bg-amber-500/20 transition-colors"
                  >
                    <AlertTriangle size={11} />
                    <span className="hidden sm:inline">{alertCount} alertas</span>
                    <span className="sm:hidden">{alertCount}</span>
                  </button>
                  {showAlerts && (
                    <div className="absolute right-0 mt-2 w-72 sm:w-80 max-h-96 overflow-y-auto bg-slate-800 border border-slate-700 rounded-xl shadow-2xl z-50 p-3 space-y-4">
                      {expiringItems.length > 0 && (
                        <div>
                          <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5">Por vencer / vencidos</p>
                          <div className="space-y-1.5">
                            {expiringItems.map(item => (
                              <div key={item.id} className="flex items-center justify-between gap-2 text-xs">
                                <div className="min-w-0">
                                  <p className="text-slate-200 truncate">{item.name}</p>
                                  <p className="text-[10px] text-slate-500">{item.catalog === "inventario" ? "Tienda" : "Almacén"}</p>
                                </div>
                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border flex-shrink-0 ${getExpiryBadgeClass(item.status)}`}>
                                  {new Date(`${item.expiryDate}T12:00:00`).toLocaleDateString("es-PE")}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {lowStockItems.length > 0 && (
                        <div>
                          <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5">Stock bajo / agotado</p>
                          <div className="space-y-1.5">
                            {lowStockItems.map(p => (
                              <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
                                <p className="text-slate-200 truncate">{p.name}</p>
                                <StatusBadge status={p.status} />
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              <div className="flex items-center gap-1.5">
                <div className="w-7 h-7 rounded-full bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center text-xs font-bold text-slate-900 flex-shrink-0">
                  {userName[0]?.toUpperCase()}
                </div>
                <span className="text-xs text-slate-400 hidden sm:block truncate max-w-24">{userName}</span>
              </div>
              <button onClick={logout} title="Cerrar sesión" aria-label="Cerrar sesión"
                className="p-1.5 sm:p-2 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors flex-shrink-0">
                <LogOut size={14} />
              </button>
            </div>
          </div>
        </div>
      </header>

      {loadFailed && (
        <div role="alert" data-testid="load-error-banner" className="bg-red-50 border-b border-red-200 text-red-800 text-sm px-4 py-2 text-center">
          No se pudieron cargar algunos datos (¿sin conexión?). Reintentando automáticamente… lo que ves puede estar incompleto.
        </div>
      )}

      {trialDaysLeft != null && !isBlocked && (
        <TrialBanner daysLeft={trialDaysLeft} isOwner={userProfile?.role === "owner"} />
      )}

      <div className="max-w-7xl mx-auto px-3 sm:px-4 md:px-6 py-4 sm:py-6">
        {subLoading ? (
          <div className="flex items-center justify-center py-24"><Loader2 size={28} className="animate-spin text-amber-400" /></div>
        ) : isBlocked ? (
          <PaywallScreen
            isOwner={userProfile?.role === "owner"}
            companyId={companyId}
            companyName={companyName}
            getIdToken={() => currentUser.getIdToken()}
            reason={blockReason}
            currentTier={subscription?.tier}
          />
        ) : (
          <>
            {panelVisible && (
              <RolePanelPage
                userProfile={userProfile}
                companyName={companyName}
                canManage={canManage}
                employees={employees}
                employeesLoading={employeesLoading}
                onRegisterEmployee={handleRegisterEmployee}
                onChangePermissions={handleChangePermissions}
                onToggleActive={handleToggleActive}
                billing={billing}
                onSaveBilling={handleSaveBilling}
                companyCurrency={companyCurrency}
                subscription={subscription}
                plan={plan}
                isBlocked={isBlocked}
                trialDaysLeft={trialDaysLeft}
                companyId={companyId}
                getIdToken={() => currentUser.getIdToken()}
              />
            )}
            {/* El módulo activo se oculta (no se desmonta) mientras se ve el Panel: al volver
                conserva formularios, filtros y scroll de donde el usuario estaba. */}
            <div className={panelVisible ? "hidden" : undefined} aria-hidden={panelVisible || undefined}>
            {visibleTabs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500 gap-2">
            <AlertTriangle size={28} className="text-amber-400" />
            <p className="text-sm">Tu cuenta no tiene permisos asignados todavía.</p>
            <p className="text-xs text-slate-600">Pídele al Dueño que te asigne acceso desde el Panel.</p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1 bg-slate-800/50 p-1 sm:p-1.5 rounded-xl sm:rounded-2xl border border-slate-700/50 mb-5 sm:mb-6 w-full sm:w-fit overflow-x-auto">
              {visibleTabs.map(tab => {
                const icon = tab.id === "dashboard" ? <LayoutDashboard size={14} />
                  : tab.id === "inventory" ? <Package size={14} />
                  : tab.id === "movements" ? <BarChart2 size={14} />
                  : tab.id === "warehouse" ? <Warehouse size={14} />
                  : <Truck size={14} />;
                return (
                  <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center gap-1.5 px-3 sm:px-5 py-2 sm:py-2.5 rounded-lg sm:rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap flex-1 sm:flex-none justify-center ${activeTab === tab.id ? "bg-amber-500 text-slate-900 shadow-lg shadow-amber-500/25" : "text-slate-400 hover:text-slate-200"}`}>
                    {icon}<span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {!companyId ? (
              <div className="flex items-center justify-center py-20"><Loader2 size={28} className="animate-spin text-amber-400" /></div>
            ) : (
              <Suspense fallback={<ModuleLoader />}>
                {activeTab === "dashboard" && (
                  <DashboardModule companyId={companyId} userName={userName} companyName={companyName}
                    perms={perms} onNavigate={setActiveTab} plan={plan}
                    products={products} loadingProducts={loadingProducts}
                    suppliers={suppliers} loadingSuppliers={loadingSuppliers}
                    supplierSales={supplierSales} loadingSupplierSales={loadingSupplierSales}
                    locations={locations} warehouseStock={stock} warehouseProducts={warehouseProducts}
                    loadingWarehouse={loadingWarehouse} expiryLots={expiryLots} />
                )}
                {activeTab === "inventory" && (
                  <InventoryModule companyId={companyId} userName={userName}
                    canCreate={perms.crearProductos} canEdit={perms.editarProductos}
                    canDelete={perms.eliminarRegistros} canViewFinance={perms.verMetricas}
                    canManageWarehouse={perms.gestionarAlmacen} plan={plan}
                    products={products} loadingProducts={loadingProducts}
                    suppliers={suppliers} locations={locations} warehouseProducts={warehouseProducts}
                    expiryLots={expiryLots} />
                )}
                {activeTab === "movements" && (
                  <MovementsModule companyId={companyId} userName={userName}
                    canPurchase={perms.registrarCompras} canSell={perms.registrarVentas}
                    canViewFinance={perms.verMetricas} billing={billing}
                    products={products} loadingProducts={loadingProducts}
                    warehouseMovements={movements} supplierSales={supplierSales}
                    expiryLots={expiryLots} plan={plan} />
                )}
                {activeTab === "warehouse" && !plan.warehouse && (
                  <PlanLock feature="Almacén" currentPlan={plan} isOwner={userProfile?.role === "owner"} onUpgrade={() => setPanelOpen(true)}
                    benefits={["Hasta 3 ubicaciones de almacén", "Entradas, salidas y traslados al stock de la tienda", "Alertas de vencimiento y de almacén"]} />
                )}
                {activeTab === "warehouse" && plan.warehouse && (
                  <WarehouseModuleWrapper companyId={companyId} userName={userName}
                    canManage={perms.gestionarAlmacen} plan={plan}
                    storeProducts={products}
                    locations={locations} stock={stock} movements={movements}
                    warehouseProducts={warehouseProducts} loadingWarehouse={loadingWarehouse}
                    expiryLots={expiryLots} canViewFinance={perms.verMetricas} canCreateProduct={perms.crearProductos} />
                )}
                {activeTab === "suppliers" && !plan.suppliers && (
                  <PlanLock feature="Proveedores" currentPlan={plan} isOwner={userProfile?.role === "owner"} onUpgrade={() => setPanelOpen(true)}
                    benefits={["Catálogo de proveedores", "Compras a proveedor y ventas de almacén a proveedor", "Seguimiento de pedidos pendientes"]} />
                )}
                {activeTab === "suppliers" && plan.suppliers && (
                  <SuppliersModule companyId={companyId} userName={userName}
                    canManageSuppliers={perms.gestionarProveedores} canDelete={perms.eliminarRegistros}
                    canViewFinance={perms.verMetricas} billing={billing}
                    suppliers={suppliers} loadingSuppliers={loadingSuppliers}
                    supplierSales={supplierSales} loadingSupplierSales={loadingSupplierSales}
                    warehouseProducts={warehouseProducts} warehouseStock={stock} warehouseLocations={locations}
                    products={products} canEditProductPrice={perms.editarProductos} canEditWarehousePrice={perms.gestionarAlmacen} />
                )}
              </Suspense>
            )}
          </>
        )}
            </div>
          </>
        )}
      </div>
      <LegalFooter className="py-5 px-4 border-t border-slate-800/60" />
    </div>
  );
}
