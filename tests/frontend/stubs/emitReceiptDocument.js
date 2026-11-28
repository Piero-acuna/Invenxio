// Comprobante simulado: guarda lo que se le pide imprimir en globalThis.__receipts.
export const emitReceiptDocument = (params) => { (globalThis.__receipts ||= []).push(params); return true; };
