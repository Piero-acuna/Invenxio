// ─────────────────────────────────────────────────────────────────────────────
// src/utils/saleReceipt.js — M-08
//
// El comprobante de una venta se arma con lo que el SERVIDOR registró (las filas de `transactions`
// que devolvió record_sale: nombre, presentación, cantidad, precio y total de cada línea), no con el
// carrito del navegador. record_sale recalcula siempre el precio vigente, así que si alguien cambió un
// precio mientras la venta estaba en el carrito, el carrito y el servidor pueden diferir; el comprobante
// que se entrega al cliente debe coincidir con lo cobrado/registrado.
// ─────────────────────────────────────────────────────────────────────────────

/** Redondea a 2 decimales (evita 0.1 + 0.2 = 0.30000000000000004 en pantalla y en el PDF). */
export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Suma de importes en céntimos enteros (sin deriva de coma flotante), redondeada a 2 decimales. */
export const sumMoney = (values) => values.reduce((cents, v) => cents + Math.round(round2(v) * 100), 0) / 100;

/**
 * Filas de `transactions` (camelCase, ya registradas por record_sale) → líneas del comprobante + total.
 * Una venta por presentación (pack_mode) se muestra como "Producto — Presentación" × cantidad de packs,
 * igual que en el carrito; el resto, por unidad base.
 * @returns {{ items: Array<{name:string, description:string, qty:number, unitPrice:number, total:number}>, total: number }}
 */
export function buildSaleReceipt(rows) {
  const items = (rows || []).map((r) => {
    const total = round2(r.total);
    const packQty = Number(r.packQty) || 0;
    const baseQty = Number(r.qty) || 0;
    if (r.packMode && packQty > 0) {
      const count = Math.round((baseQty / packQty) * 1000) / 1000;      // nº de packs (hasta 3 decimales)
      return {
        name: r.packName && r.packName !== "Unidad" ? `${r.product} — ${r.packName}` : r.product,
        description: r.description || "",
        qty: count,
        unitPrice: count > 0 ? round2(total / count) : 0,
        total,
      };
    }
    return {
      name: r.product,
      description: r.description || "",
      qty: baseQty,
      unitPrice: r.unitPrice != null ? round2(r.unitPrice) : (baseQty > 0 ? round2(total / baseQty) : 0),
      total,
    };
  });
  return { items, total: sumMoney(items.map((i) => i.total)) };
}
