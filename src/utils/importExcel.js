// ─────────────────────────────────────────────────────────────────────────────
// src/utils/importExcel.js
// Contraparte de exportExcel.js: en vez de descargar datos A un .xlsx, lee
// datos DESDE un .xlsx que el usuario elige. Usa el mismo paquete "xlsx"
// (SheetJS) que ya está instalado para exportar — no agrega una dependencia
// nueva.
//
// PERF-02: xlsx se importa dinámicamente dentro de cada función, no al
// arrancar — así no entra en el bundle inicial.
// ─────────────────────────────────────────────────────────────────────────────

// L-05: topes explícitos. Un Excel enorme (o malicioso: hojas de millones de celdas, "zip bombs") bloquea la pestaña y
// luego dispara miles de inserciones. 5 MB y 5 000 filas sobran para un catálogo de tienda; para más, importar por tandas.
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

/** Error con un mensaje pensado para mostrarse tal cual al usuario. */
export class ImportLimitError extends Error {
  constructor(message) { super(message); this.name = "ImportLimitError"; this.userFacing = true; }
}

/** Rechaza archivos por encima del tope de tamaño (antes de leerlos). */
export function assertImportSize(bytes) {
  if (Number(bytes) > MAX_IMPORT_BYTES) {
    throw new ImportLimitError(`El archivo pesa ${(bytes / 1048576).toFixed(1)} MB y el máximo es ${MAX_IMPORT_BYTES / 1048576} MB. Divídelo en varios archivos.`);
  }
}

/** Rechaza hojas con más filas que el tope. */
export function assertImportRows(rows) {
  if (rows > MAX_IMPORT_ROWS) {
    throw new ImportLimitError(`La hoja tiene ${rows.toLocaleString("es-PE")} filas y el máximo es ${MAX_IMPORT_ROWS.toLocaleString("es-PE")} por importación. Divídela en varios archivos.`);
  }
}

/**
 * Lee un archivo .xlsx/.xls y devuelve las filas de su PRIMERA hoja como un
 * array de objetos, usando la fila 1 como encabezados.
 *
 * @param {File} file
 * @returns {Promise<Array<Object>>}
 */
export async function readExcelRows(file) {
  assertImportSize(file?.size);
  const XLSX = await import("xlsx");
  const buf = await file.arrayBuffer();
  assertImportSize(buf.byteLength);
  // sheetRows: SheetJS deja de leer tras esa fila, así que una hoja gigante no se materializa entera en memoria.
  const wb = XLSX.read(buf, { type: "array", cellDates: true, sheetRows: MAX_IMPORT_ROWS + 2 });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return [];
  const ws = wb.Sheets[firstSheetName];
  // Se cuentan las filas CON datos (las vacías con formato no cuentan: Excel suele formatear hasta la fila 1 048 576).
  // Como la lectura se cortó en MAX+2 filas, una hoja con más de MAX filas de datos siempre supera el tope aquí.
  const rows = XLSX.utils.sheet_to_json(ws, { defval: "" });
  assertImportRows(rows.length);
  return rows;
}

/**
 * Convierte una celda de fecha a "AAAA-MM-DD".
 *
 * @returns {string|null} "AAAA-MM-DD"; "" si la celda viene vacía; null si
 *   el texto no se pudo interpretar como fecha (QUAL-04: quien llama debe
 *   tratar null como fila inválida).
 */
export function parseExcelDateCell(raw) {
  if (raw === "" || raw === null || raw === undefined) return "";
  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return null;
    const y = raw.getUTCFullYear(), m = raw.getUTCMonth() + 1, d = raw.getUTCDate();
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const s = String(raw).trim();
  if (!s) return "";
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

/**
 * Genera y descarga una plantilla .xlsx con encabezados y filas de ejemplo.
 */
export async function downloadExcelTemplate(headers, exampleRows, filename) {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.json_to_sheet(exampleRows, { header: headers });
  ws["!cols"] = headers.map(h => ({ wch: Math.max(String(h).length + 2, 14) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Plantilla");
  XLSX.writeFile(wb, `${filename}.xlsx`);
}
