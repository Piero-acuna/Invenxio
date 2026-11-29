// ─────────────────────────────────────────────────────────────────────────────
// src/utils/costVariation.js
// Lógica pura de la alerta de variación de costo al comprar a proveedor.
// Cada compra es un LOTE con su propio costo (tabla purchase_lots); la alerta
// compara el costo nuevo contra el del lote anterior y deja decidir el precio.
// ─────────────────────────────────────────────────────────────────────────────
const cents = (n) => Math.round((Number(n) || 0) * 100);

/** Margen sobre el precio de venta, en % ((precio − costo) / precio). null si no hay precio. */
export function marginPct(price, cost) {
  const p = Number(price) || 0;
  if (p <= 0) return null;
  return ((p - (Number(cost) || 0)) / p) * 100;
}

/** Redondea hacia arriba al múltiplo de 0.10 (precio "comercial"). */
export function roundUpTenth(n) {
  return Math.ceil(Math.round(n * 1000) / 100) / 10;
}

/**
 * Precio sugerido que conserva el margen que tenía el producto con el costo anterior.
 * Si no hay margen válido, traslada la diferencia de costo al precio.
 */
export function suggestPrice(price, baseline, newCost) {
  const p = Number(price) || 0, b = Number(baseline) || 0, c = Number(newCost) || 0;
  if (p <= 0 || c <= 0) return null;
  const m = b > 0 ? (p - b) / p : 0;
  const raw = m > 0 && m < 1 ? c / (1 - m) : p + (c - b);
  const out = roundUpTenth(raw);
  return out > 0 ? out : null;
}

/**
 * Compara el costo nuevo contra la base (último lote, o costo del producto).
 * changed = diferencia ≥ 1 centavo. Sin base (primera compra) no hay alerta.
 */
export function analyzeCostChange({ baseline, newCost, price }) {
  const b = Number(baseline) || 0, c = Number(newCost) || 0;
  if (b <= 0 || cents(b) === cents(c)) return { changed: false };
  const diff = c - b;
  return {
    changed: true,
    direction: diff > 0 ? "up" : "down",
    diff,
    pct: (diff / b) * 100,
    marginBefore: marginPct(price, b),
    marginKeep: marginPct(price, c),
    suggestedPrice: suggestPrice(price, b, c),
  };
}
