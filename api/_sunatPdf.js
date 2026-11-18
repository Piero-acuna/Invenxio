// Representación impresa (PDF A4) del comprobante emitido directo a SUNAT: datos, detalle, totales,
// monto en letras, hash y código QR (formato SUNAT: RUC|tipo|serie|número|IGV|total|fecha|tipoDocCli|numDocCli|).
import { jsPDF } from "jspdf";
import QRCode from "qrcode";

const TIPO = { "01": "FACTURA ELECTRÓNICA", "03": "BOLETA DE VENTA ELECTRÓNICA", "07": "NOTA DE CRÉDITO ELECTRÓNICA", "08": "NOTA DE DÉBITO ELECTRÓNICA" };
const fmt = (n) => Number(n).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const qrText = (p) => [
  p.company.ruc, p.tipoDoc, p.serie, String(p.correlativo).padStart(8, "0"), Number(p.mtoIGV).toFixed(2), Number(p.mtoImpVenta).toFixed(2),
  String(p.fechaEmision).slice(0, 10), p.client.tipoDoc, p.client.numDoc, "",
].join("|");

export async function renderDirectPdf({ payload: p, hash }) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, M = 14;
  let y = M;
  doc.setFont("helvetica", "bold").setFontSize(13).text(String(p.company.razonSocial).slice(0, 48), M, y + 4);
  doc.setFont("helvetica", "normal").setFontSize(8.5);
  const dir = doc.splitTextToSize(`${p.company.address.direccion} - ${p.company.address.distrito}, ${p.company.address.provincia}, ${p.company.address.departamento}`, 100);
  doc.text(dir, M, y + 10);
  // Recuadro RUC / tipo / número
  doc.setDrawColor(40).rect(W - M - 68, y - 2, 68, 26);
  doc.setFont("helvetica", "bold").setFontSize(10).text(`R.U.C. ${p.company.ruc}`, W - M - 34, y + 4, { align: "center" });
  doc.setFontSize(9.5).text(TIPO[p.tipoDoc] || "COMPROBANTE", W - M - 34, y + 11, { align: "center" });
  doc.setFontSize(11).text(`${p.serie}-${String(p.correlativo).padStart(8, "0")}`, W - M - 34, y + 19, { align: "center" });
  y += 34;

  doc.setFont("helvetica", "normal").setFontSize(9);
  const kv = (k, v, yy) => { doc.setFont("helvetica", "bold").text(k, M, yy); doc.setFont("helvetica", "normal").text(String(v), M + 32, yy); };
  kv("Fecha de emisión:", String(p.fechaEmision).slice(0, 10), y);
  kv(p.client.tipoDoc === "6" ? "RUC cliente:" : "Documento cliente:", p.client.tipoDoc === "0" ? "-" : p.client.numDoc, y + 5);
  kv("Cliente:", String(p.client.rznSocial).slice(0, 70), y + 10);
  if (p.client.address?.direccion && p.client.address.direccion !== "-") kv("Dirección:", String(p.client.address.direccion).slice(0, 80), y + 15);
  kv("Moneda:", "SOLES (PEN)", y + 20);
  if (p.ref) { kv("Modifica:", p.ref.numDoc, y + 25); kv("Motivo:", String(p.motivo?.desc || "").slice(0, 70), y + 30); y += 10; }
  y += 28;

  // Tabla
  doc.setFillColor(235).rect(M, y - 4, W - 2 * M, 7, "F").setFont("helvetica", "bold").setFontSize(8.5);
  doc.text("Cant.", M + 1, y); doc.text("Descripción", M + 20, y); doc.text("P. Unit.", M + 150, y, { align: "right" }); doc.text("Importe", W - M - 1, y, { align: "right" });
  y += 6; doc.setFont("helvetica", "normal");
  for (const d of p.details) {
    if (y > 245) { doc.addPage(); y = M + 6; }
    const lines = doc.splitTextToSize(String(d.descripcion), 110);
    doc.text(String(Number(d.cantidad)), M + 1, y);
    doc.text(lines, M + 20, y);
    doc.text(fmt(d.mtoPrecioUnitario), M + 150, y, { align: "right" });
    doc.text(fmt(d.mtoPrecioUnitario * d.cantidad), W - M - 1, y, { align: "right" });
    y += 4.6 * lines.length + 1;
  }
  doc.setDrawColor(150).line(M, y, W - M, y); y += 6;
  const tot = (k, v, bold) => { doc.setFont("helvetica", bold ? "bold" : "normal").text(k, W - M - 50, y, { align: "right" }); doc.text(`S/ ${fmt(v)}`, W - M - 1, y, { align: "right" }); y += 5; };
  tot("Op. gravadas:", p.mtoOperGravadas); tot("IGV (18%):", p.mtoIGV); tot("TOTAL:", p.mtoImpVenta, true);
  y += 2; doc.setFont("helvetica", "normal").setFontSize(8.5).text(p.legends?.[0]?.value || "", M, y); y += 10;

  const qr = await QRCode.toDataURL(qrText(p), { margin: 0, width: 220, errorCorrectionLevel: "M" });
  doc.addImage(qr, "PNG", M, y, 30, 30);
  doc.setFontSize(7.5).text("Representación impresa de la " + (TIPO[p.tipoDoc] || "comprobante").toLowerCase() + ".", M + 34, y + 6);
  doc.text("Consulte su validez en https://www.sunat.gob.pe", M + 34, y + 11);
  if (hash) doc.text(`Hash: ${hash}`, M + 34, y + 16);
  return Buffer.from(doc.output("arraybuffer"));
}
