// Código de barras repetido entre las presentaciones de UN MISMO formulario (ej. igual en "Unidad" y en "Paquete").
const norm = (c) => String(c ?? "").trim().toLowerCase();

/** Índice de OTRA presentación que ya usa `code`, o -1. La fila `index` se ignora (no choca consigo misma). */
export function findDuplicatePresentationBarcode(presentations, index, code) {
  const target = norm(code);
  if (!target) return -1;
  return (presentations || []).findIndex((p, i) => i !== index && norm(p?.barcode) === target);
}
