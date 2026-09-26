// ─────────────────────────────────────────────────────────────────────────────
// src/utils/importExcel.js
// Contraparte de exportExcel.js: en vez de descargar datos A un .xlsx, lee
// datos DESDE un .xlsx que el usuario elige. Usa el mismo paquete "xlsx"
// (SheetJS) que ya está instalado para exportar — no agrega una dependencia
// nueva.
// ─────────────────────────────────────────────────────────────────────────────
import * as XLSX from "xlsx";

/**
 * Lee un archivo .xlsx/.xls y devuelve las filas de su PRIMERA hoja como un
 * array de objetos, usando la fila 1 como encabezados (las llaves del
 * objeto son exactamente el texto de cada columna).
 *
 * `defval: ""` es importante: sin esto, una celda vacía en Excel no genera
 * la llave en el objeto (queda `undefined`), lo que complica validar "¿el
 * usuario dejó esto vacío?" vs "esta columna no existe". Con defval, una
 * celda vacía siempre llega como `""`.
 *
 * @param {File} file
 * @returns {Promise<Array<Object>>}
 */
export async function readExcelRows(file) {
  const buf = await file.arrayBuffer();
  // cellDates: true — sin esto, una celda con formato de fecha llega como
  // el número de serie interno de Excel (ej. 46000) en vez de una fecha
  // utilizable; con esto, SheetJS ya la entrega como objeto Date de JS (ver
  // parseExcelDateCell más abajo, que la convierte a "AAAA-MM-DD").
  const wb = XLSX.read(buf, { type: "array", cellDates: true });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return [];
  const ws = wb.Sheets[firstSheetName];
  return XLSX.utils.sheet_to_json(ws, { defval: "" });
}

/**
 * Convierte una celda de fecha (columna "Fecha de Vencimiento" / "Fecha de
 * Ingreso" de las plantillas de importación) a "AAAA-MM-DD" — el formato
 * que espera product_expiry_lots (ver services/firestore/expiryLots.js).
 * Acepta dos casos, porque el usuario puede llenar la celda de dos formas
 * distintas en Excel y ambas son válidas:
 *  1) Una fecha "de verdad" (el usuario usó el selector de fecha de Excel,
 *     o la celda tiene formato de fecha) — gracias a `cellDates: true` en
 *     readExcelRows, llega acá ya como objeto Date de JS.
 *  2) Texto escrito a mano — se acepta tanto ISO ("2026-05-10") como el
 *     formato local día/mes/año ("10/05/2026", igual que el resto de la
 *     app, ver toLocaleDateString("es-PE")).
 *
 * @returns {string|null} "AAAA-MM-DD"; "" si la celda viene vacía (fecha
 *   opcional, no es error); null si trae texto que no se pudo interpretar
 *   como fecha — quien llama debe tratar null como fila inválida, para no
 *   guardar silenciosamente una fecha adivinada o vacía.
 */
export function parseExcelDateCell(raw) {
  if (raw === "" || raw === null || raw === undefined) return "";
  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return null;
    // SheetJS arma estas fechas en UTC (para no correrse de día según el
    // huso horario del navegador) — hay que leer los componentes en UTC,
    // no con getFullYear()/getMonth()/getDate() (hora local).
    const y = raw.getUTCFullYear(), m = raw.getUTCMonth() + 1, d = raw.getUTCDate();
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const s = String(raw).trim();
  if (!s) return "";
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);        // ISO: 2026-05-10
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);           // Local: 10/05/2026 (día/mes/año)
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

/**
 * Genera y descarga una plantilla .xlsx: la fila de encabezados exactos que
 * espera el importador, más una o más filas de ejemplo ya llenas (para que
 * el usuario vea el formato esperado en cada columna, no solo el nombre).
 *
 * @param {string[]}        headers      Encabezados EXACTOS, en el orden en que deben ir
 * @param {Array<Object>}   exampleRows  Filas de ejemplo — mismas llaves que `headers`
 * @param {string}          filename     Nombre del archivo SIN extensión
 */
export function downloadExcelTemplate(headers, exampleRows, filename) {
  const ws = XLSX.utils.json_to_sheet(exampleRows, { header: headers });
  ws["!cols"] = headers.map(h => ({ wch: Math.max(String(h).length + 2, 14) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Plantilla");
  XLSX.writeFile(wb, `${filename}.xlsx`);
}
