// COPIA de src/utils/sunatValidation.js para que /api/sunat sea autocontenido en Vercel
// (no importar fuera de api/). Una prueba verifica que ambas sean idénticas: edita las dos.
// Validaciones y cálculos tributarios compartidos (servidor y navegador). Puro, sin dependencias.

/** DNI: 8 dígitos. */
export const isDni = (v) => /^\d{8}$/.test(String(v ?? ""));

/** RUC: 11 dígitos, prefijo 10/15/16/17/20 y dígito verificador módulo 11 (algoritmo SUNAT). */
export function isRuc(v) {
  const s = String(v ?? "");
  if (!/^\d{11}$/.test(s)) return false;
  if (!["10", "15", "16", "17", "20"].includes(s.slice(0, 2))) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = w.reduce((a, k, i) => a + k * Number(s[i]), 0);
  const check = (11 - (sum % 11)) % 10;
  return check === Number(s[10]);
}

export const IGV_RATE = 0.18;
export const BOLETA_DNI_THRESHOLD = 700; // S/ — desde este importe la boleta exige identificar al cliente

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * Desglosa una línea. `price` es el precio unitario como lo ve el cliente.
 * igvIncluded=true: el precio ya trae IGV (caso típico de tienda). false: se le suma.
 * Todo en soles con 2 decimales; el valor de venta se redondea por línea.
 */
export function lineAmounts({ qty, price, total, igvIncluded = true }) {
  const q = Number(qty);
  // `total` (importe real cobrado de la línea) manda sobre qty × price: evita arrastrar redondeos.
  const base = total != null ? Number(total) : q * Number(price);
  const gross = igvIncluded ? round2(base) : round2(base * (1 + IGV_RATE));
  const valorVenta = round2(gross / (1 + IGV_RATE));
  const igv = round2(gross - valorVenta);
  return {
    mtoValorUnitario: round2(valorVenta / q),
    mtoPrecioUnitario: round2(gross / q),
    mtoValorVenta: valorVenta,
    mtoBaseIgv: valorVenta,
    igv,
    total: gross,
  };
}

/** Número a letras en español para la leyenda 1000 ("SON: ... SOLES"). */
const U = ["", "UN", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE", "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE", "DIECISEIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE", "VEINTE", "VEINTIUN", "VEINTIDOS", "VEINTITRES", "VEINTICUATRO", "VEINTICINCO", "VEINTISEIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE"];
const D = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
const C = ["", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS"];
function below1000(n) {
  if (n === 0) return "";
  if (n === 100) return "CIEN";
  const c = Math.floor(n / 100), r = n % 100;
  let out = C[c];
  if (r === 0) return out;
  if (r < 30) return (out ? out + " " : "") + U[r];
  const d = Math.floor(r / 10), u = r % 10;
  return (out ? out + " " : "") + D[d] + (u ? " Y " + U[u] : "");
}
function intToWords(n) {
  if (n === 0) return "CERO";
  const millones = Math.floor(n / 1_000_000), miles = Math.floor((n % 1_000_000) / 1000), resto = n % 1000;
  const parts = [];
  if (millones) parts.push(millones === 1 ? "UN MILLON" : below1000(millones) + " MILLONES");
  if (miles) parts.push(miles === 1 ? "MIL" : below1000(miles) + " MIL");
  if (resto) parts.push(below1000(resto));
  return parts.join(" ").replace(/\bUN MIL\b/, "MIL");
}
export function amountInWords(total) {
  const t = round2(total);
  const ent = Math.floor(t), cent = Math.round((t - ent) * 100);
  return `${intToWords(ent)} CON ${String(cent).padStart(2, "0")}/100 SOLES`;
}
