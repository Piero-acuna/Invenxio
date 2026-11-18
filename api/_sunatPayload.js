// Arma el JSON del comprobante (modelo UBL 2.1 / Greenter que usa APIsPERU) desde las
// transacciones de una venta. Puro: sin red ni base de datos (se prueba aislado).
import { lineAmounts, amountInWords, isDni, isRuc, round2, BOLETA_DNI_THRESHOLD } from "../src/utils/sunatValidation.js";

const CLIENT_DOC_CODE = { DNI: "1", RUC: "6", SIN: "0" };

/** Fecha/hora de emisión en horario de Lima (UTC-5, sin horario de verano). */
export function limaIso(now = new Date()) {
  const lima = new Date(now.getTime() - 5 * 3600_000);
  return lima.toISOString().slice(0, 19) + "-05:00";
}

/**
 * Valida y normaliza al cliente según el tipo de comprobante.
 * @returns {{ ok: true, client: object } | { ok: false, error: string }}
 */
export function resolveClient({ tipoDoc, client = {}, total }) {
  const numDoc = String(client.numDoc ?? "").trim();
  const name = String(client.name ?? "").trim().slice(0, 200);
  const address = String(client.address ?? "").trim().slice(0, 250);
  if (tipoDoc === "01") {
    if (!isRuc(numDoc)) return { ok: false, error: "Para una factura necesitas un RUC válido del cliente (11 dígitos)." };
    if (!name) return { ok: false, error: "Para una factura falta la razón social del cliente." };
    return { ok: true, client: { tipoDoc: CLIENT_DOC_CODE.RUC, numDoc, rznSocial: name, address: { direccion: address || "-" } } };
  }
  // Boleta
  if (numDoc) {
    if (isRuc(numDoc)) return { ok: true, client: { tipoDoc: CLIENT_DOC_CODE.RUC, numDoc, rznSocial: name || "CLIENTE", address: { direccion: address || "-" } } };
    if (!isDni(numDoc)) return { ok: false, error: "El documento del cliente no es un DNI (8 dígitos) ni un RUC válido." };
    return { ok: true, client: { tipoDoc: CLIENT_DOC_CODE.DNI, numDoc, rznSocial: name || "CLIENTE", address: { direccion: address || "-" } } };
  }
  if (total >= BOLETA_DNI_THRESHOLD) {
    return { ok: false, error: `Las boletas desde S/ ${BOLETA_DNI_THRESHOLD} requieren el DNI del cliente.` };
  }
  return { ok: true, client: { tipoDoc: CLIENT_DOC_CODE.SIN, numDoc: "0", rznSocial: "CLIENTES VARIOS", address: { direccion: "-" } } };
}

/**
 * @param {object} a
 * @param {object} a.settings  fila de einvoice_settings
 * @param {"01"|"03"} a.tipoDoc
 * @param {string} a.serie
 * @param {number} a.correlativo
 * @param {Array} a.transactions filas de transactions (type = venta)
 * @param {object} a.client resultado de resolveClient().client
 * @param {Date} [a.now]
 */
export function buildInvoicePayload({ settings, tipoDoc, serie, correlativo, transactions, client, now = new Date() }) {
  const igvIncluded = settings.igv_included !== false;
  const details = transactions.map((t, i) => {
    const qty = Number(t.qty);
    const a = lineAmounts({ qty, total: t.total, igvIncluded });
    return {
      codProducto: String(t.sku || `P${String(i + 1).padStart(3, "0")}`).slice(0, 30),
      unidad: "NIU",
      descripcion: String(t.product || "Producto").slice(0, 250),
      cantidad: qty,
      mtoValorUnitario: a.mtoValorUnitario,
      mtoValorVenta: a.mtoValorVenta,
      mtoBaseIgv: a.mtoBaseIgv,
      porcentajeIgv: 18,
      igv: a.igv,
      tipAfeIgv: 10, // gravado – operación onerosa
      totalImpuestos: a.igv,
      mtoPrecioUnitario: a.mtoPrecioUnitario,
      _total: a.total,
    };
  });
  const mtoOperGravadas = round2(details.reduce((s, d) => s + d.mtoValorVenta, 0));
  const total = round2(details.reduce((s, d) => s + d._total, 0));
  const mtoIGV = round2(total - mtoOperGravadas);
  for (const d of details) delete d._total;

  return {
    payload: {
      ublVersion: "2.1",
      tipoOperacion: "0101",
      tipoDoc,
      serie,
      correlativo: String(correlativo),
      fechaEmision: limaIso(now),
      formaPago: { moneda: "PEN", tipo: "Contado" },
      tipoMoneda: "PEN",
      client,
      company: {
        ruc: settings.ruc,
        razonSocial: settings.razon_social,
        nombreComercial: settings.nombre_comercial || settings.razon_social,
        address: {
          ubigeo: settings.ubigeo || "150101",
          departamento: settings.departamento || "LIMA",
          provincia: settings.provincia || "LIMA",
          distrito: settings.distrito || "LIMA",
          urbanizacion: "-",
          direccion: settings.direccion || "-",
          codLocal: "0000",
        },
      },
      mtoOperGravadas,
      mtoIGV,
      totalImpuestos: mtoIGV,
      valorVenta: mtoOperGravadas,
      subTotal: total,
      mtoImpVenta: total,
      details,
      legends: [{ code: "1000", value: `SON ${amountInWords(total)}` }],
    },
    total,
    igv: mtoIGV,
  };
}

/** Total de la venta (con IGV) — se necesita antes de armar el JSON para validar el umbral de la boleta. */
export function saleTotal(transactions, igvIncluded = true) {
  return round2(transactions.reduce((s, t) => s + lineAmounts({ qty: Number(t.qty) || 1, total: t.total, igvIncluded }).total, 0));
}
