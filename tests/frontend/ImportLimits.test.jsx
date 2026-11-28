// L-05: topes de tamaño y de filas al importar un Excel.
import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, ImportLimitError, assertImportSize, assertImportRows, readExcelRows } from "../../src/utils/importExcel.js";

test("assertImportSize: acepta hasta 5 MB y rechaza más con un mensaje para el usuario", () => {
  assert.doesNotThrow(() => assertImportSize(MAX_IMPORT_BYTES));
  assert.throws(() => assertImportSize(MAX_IMPORT_BYTES + 1), (e) => e instanceof ImportLimitError && e.userFacing === true && /máximo es 5 MB/.test(e.message));
});

test("assertImportRows: acepta hasta 5 000 filas y rechaza más", () => {
  assert.doesNotThrow(() => assertImportRows(MAX_IMPORT_ROWS));
  assert.throws(() => assertImportRows(MAX_IMPORT_ROWS + 1), (e) => e.userFacing === true && /5\.000|5,000|5 000|5000/.test(e.message));
});

test("readExcelRows rechaza un archivo demasiado grande ANTES de leerlo", async () => {
  const huge = { size: MAX_IMPORT_BYTES + 1, arrayBuffer: async () => { throw new Error("no debería leerse"); } };
  await assert.rejects(() => readExcelRows(huge), ImportLimitError);
});
