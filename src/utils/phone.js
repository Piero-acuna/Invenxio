// ─────────────────────────────────────────────────────────────────────────────
// src/utils/phone.js — celular peruano (9 dígitos, empieza con 9). Misma regla que
// public._normalize_pe_phone() en SQL (migración 0051): el cliente valida para dar el mensaje
// al instante; la base de datos vuelve a validar y es la que manda.
// ─────────────────────────────────────────────────────────────────────────────
export const PHONE_ERROR = "Ingresa un celular válido de 9 dígitos que empiece con 9 (ej: 987 654 321).";

/** "+51 987-654-321" → "987654321". "" → "". Inválido → null. */
export function normalizePePhone(raw) {
  let v = String(raw ?? "").replace(/\D/g, "");
  if (v === "") return "";
  if (v.length === 11 && v.startsWith("51")) v = v.slice(2);
  return /^9\d{8}$/.test(v) ? v : null;
}

/** "987654321" → "+51 987 654 321" (para mostrar). */
export function formatPePhone(phone) {
  const p = normalizePePhone(phone);
  return p ? `+51 ${p.slice(0, 3)} ${p.slice(3, 6)} ${p.slice(6)}` : "";
}
