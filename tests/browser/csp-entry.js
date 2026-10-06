// Entrada de prueba: expone el código REAL de la app para ejercitarlo bajo la CSP (ver csp.mjs).
import { printThermalReceipt } from "../../src/utils/printThermalReceipt.js";
import { generateInvoicePDF } from "../../src/utils/generateInvoicePDF.js";
import { exportToExcel } from "../../src/utils/exportExcel.js";
import JsBarcode from "jsbarcode";
import { BrowserMultiFormatReader } from "@zxing/browser";
window.__app = { printThermalReceipt, generateInvoicePDF, exportToExcel, JsBarcode, zxing: typeof BrowserMultiFormatReader };
window.__ready = true;
