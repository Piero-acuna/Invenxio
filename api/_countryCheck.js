// ─────────────────────────────────────────────────────────────────────────────
// api/_countryCheck.js — evidencia de país para el cobro con Culqi.
//
// HALLAZGO MEDIO #4 (auditoría): arbitraje de precio por país. Culqi cobra S/ 62.99 y
// Mercado Pago US$ 39.99, y el Dueño puede declarar el país de su empresa. Culqi
// devuelve, dentro del cargo (`charge.source`, que es el objeto token), DOS señales
// independientes que el cliente no controla:
//     iin.issuer.country_code   → país del banco emisor de la tarjeta
//     client.ip_country_code    → país de la IP desde la que se tokenizó
//
// REGLA (evaluateCountry): se bloquea SOLO si hay evidencia y NINGUNA señal es Perú.
//   • una señal peruana basta: cubre al peruano con tarjeta extranjera (IP de Perú) y al
//     peruano de viaje (tarjeta peruana). Es una barrera contra el abuso casual, no contra
//     alguien decidido que use VPN + tarjeta peruana;
//   • sin ninguna señal (p. ej. token de Yape) → 'unknown': se permite (Yape exige un
//     teléfono peruano) y queda registrado.
// Modo (COUNTRY_CHECK_MODE): 'enforce' (por defecto) | 'monitor' (solo registra) | 'off'.
// ─────────────────────────────────────────────────────────────────────────────

export const REQUIRED_COUNTRY = "PE";
export const MAX_MISMATCHES_PER_DAY = 3;

/** @returns {{issuer: string|null, ip: string|null}} códigos ISO-2 en mayúsculas */
export function countryEvidence(source) {
  const norm = (v) => (typeof v === "string" && /^[A-Za-z]{2}$/.test(v.trim()) ? v.trim().toUpperCase() : null);
  return { issuer: norm(source?.iin?.issuer?.country_code), ip: norm(source?.client?.ip_country_code) };
}

/** @returns {'pass'|'unknown'|'mismatch'|'monitor'|'skipped'} */
export function evaluateCountry({ issuer, ip }, mode = "enforce") {
  if (mode === "off") return "skipped";
  const known = [issuer, ip].filter(Boolean);
  if (known.length === 0) return "unknown";
  if (known.includes(REQUIRED_COUNTRY)) return "pass";
  return mode === "monitor" ? "monitor" : "mismatch";
}
