// ─────────────────────────────────────────────────────────────────────────────
// src/config/legal.js
//
// Datos del PROVEEDOR que aparecen en Términos y Condiciones, Política de
// Cambios y Devoluciones, Política de Privacidad y en la Hoja de Reclamación
// del Libro de Reclamaciones. INDECOPI exige que la hoja identifique al
// proveedor (razón social, RUC y domicilio).
//
// ⚠️ COMPLETA los valores marcados con [ ... ] ANTES de enviar la página a
// Culqi. Mientras queden corchetes, las páginas legales muestran un aviso rojo
// de "datos pendientes" para que no se publique a medias.
//
// Este archivo se importa también desde api/libro-reclamaciones.js (correo con
// la copia de la hoja), por eso es JavaScript puro, sin JSX ni import.meta.
// ─────────────────────────────────────────────────────────────────────────────

export const LEGAL = {
  brand: "Invenxio",
  razonSocial: "Piero Alessandro Acuña Llontop",
  ruc: "10732019494",
  domicilio: "heraldos negros, Chiclayo, Lambayeque, Perú",
  email: "llontopalessandro@gmail.com",
  telefono: "938431397",
  /** Ciudad cuyos tribunales se indican en los Términos. */
  ciudad: "Chiclayo",
  /** Fecha de la última revisión de los textos legales. */
  updatedAt: "12 de octubre de 2026",
};

/** true si todavía quedan datos por completar. */
export function legalPending() {
  return Object.values(LEGAL).some((v) => typeof v === "string" && /\[[^\]]+\]/.test(v));
}

/** Páginas legales públicas (rutas absolutas dentro de la misma web). */
export const LEGAL_LINKS = [
  { path: "/terminos", label: "Términos y Condiciones" },
  { path: "/cambios-y-devoluciones", label: "Cambios y Devoluciones" },
  { path: "/privacidad", label: "Política de Privacidad" },
  { path: "/libro-de-reclamaciones", label: "Libro de Reclamaciones" },
];
