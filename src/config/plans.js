// ─────────────────────────────────────────────────────────────────────────────
// src/config/plans.js
//
// Catálogo ÚNICO de planes de Invenxio: precio y límites. Lo importan la interfaz (src/) y los endpoints (api/).
// El servidor es quien manda: api/culqi-charge.js cobra el monto de aquí y la base de datos hace cumplir los
// límites (migración 0058, función plan_limit). La interfaz solo muestra y avisa. Si cambias un número,
// cámbialo también en 0058 (hay una prueba, tests/sql/plans.pglite.itest.mjs, que falla si no coinciden).
//
//   maxProducts   tope de productos en tienda (null = ilimitado)
//   warehouse     ¿incluye el módulo Almacén?
//   suppliers     ¿incluye el módulo Proveedores? (migración 0060)
//   maxWarehouseProducts  productos de Almacén permitidos (0 = sin Almacén; migración 0063)
//   maxLocations  ubicaciones del Almacén (0 si no incluye Almacén)
//   maxEmployees  empleados ACTIVOS además del Dueño (0 = solo la cuenta Dueño; migración 0062: Básico 1)
//   smartAlerts   alertas de vencimiento y de almacén además de "stock bajo / agotado"
//   invoicing     comprobantes electrónicos y tributación
// ─────────────────────────────────────────────────────────────────────────────

export const PLANS = Object.freeze({
  basico: Object.freeze({
    id: "basico",
    name: "Básico",
    amountSoles: 62.99,
    maxProducts: 200,
    warehouse: false,
    suppliers: false,
    maxLocations: 0,
    maxWarehouseProducts: 0,
    maxEmployees: 1,          // 2 usuarios en total contando al Dueño
    smartAlerts: false,
    invoicing: true,
  }),
  completo: Object.freeze({
    id: "completo",
    name: "Completo",
    amountSoles: 75.99,
    maxProducts: null,
    warehouse: true,
    suppliers: true,
    maxLocations: 3,
    maxWarehouseProducts: 300,
    maxEmployees: 4,          // 5 usuarios en total contando al Dueño
    smartAlerts: true,
    invoicing: true,
  }),
});

export const PLAN_IDS = Object.freeze(Object.keys(PLANS));

/** Plan de las empresas sin dato (pruebas gratis, cortesías y clientes anteriores a los planes). */
export const DEFAULT_PLAN_ID = "completo";

export const isPlanId = (id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(PLANS, id);

/** Plan por id; lo desconocido o ausente cae en el plan por defecto (igual que la columna `tier` en la base). */
export const planFor = (id) => (isPlanId(id) ? PLANS[id] : PLANS[DEFAULT_PLAN_ID]);

/** Monto en céntimos (Culqi cobra en la menor unidad de la moneda). */
export const planAmountCents = (id) => Math.round(planFor(id).amountSoles * 100);

/** Texto corto de los límites, para tarjetas y avisos. */
export function planFeatureLines(id) {
  const p = planFor(id);
  return [
    p.maxProducts == null ? "Productos ilimitados" : `Hasta ${p.maxProducts} productos en tienda`,
    p.warehouse ? `Módulo Almacén (${p.maxLocations} ubicaciones, hasta ${p.maxWarehouseProducts} productos)` : "Sin módulo Almacén",
    p.suppliers ? "Módulo Proveedores" : "Sin módulo Proveedores",
    p.smartAlerts ? "Todas las alertas inteligentes" : "Alertas de stock bajo y agotados",
    p.maxEmployees === 0 ? "Solo la cuenta del Dueño" : `${p.maxEmployees + 1} usuarios (Dueño + ${p.maxEmployees} ${p.maxEmployees === 1 ? "empleado" : "empleados"})`,
    "Comprobantes electrónicos y tributación",
  ];
}
