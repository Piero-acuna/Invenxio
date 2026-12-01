// Servicio simulado: registra las llamadas en globalThis.__calls para que las pruebas las inspeccionen.
const calls = (globalThis.__calls ||= { mov: [], loc: [], locAdd: [], update: [], productUpdates: [], ranking: [] });
const svc = (n) => (...a) => globalThis.__svc?.[n]?.(...a);

export const createCompany = svc("createCompany");
export const getUserProfile = svc("getUserProfile");
export const getCompanyProfile = svc("getCompanyProfile");

export const addWarehouseMovement = async (_cid, d) => { calls.mov.push(d); };
export const sendWarehouseToInventory = async () => {};
export const syncExpiryLots = async () => {};
export const deleteWarehouseProduct = async () => {};
export const updateWarehouseProduct = async (_cid, id, data) => { calls.update.push({ id, data }); };
export const updateProduct = async (_cid, id, data) => { calls.update.push({ id, data }); };
export const addLocation = async (_cid, d) => { calls.locAdd.push({ d }); };
export const updateLocation = async (_cid, id, d) => { calls.loc.push({ id, d }); };
export const deleteLocation = async () => {};
export const updateProductChecked = async (_cid, id, data) => {
  if (globalThis.__failUpdate) throw new Error("No se pudo guardar: el producto no existe o no tienes permiso para editarlo.");
  calls.productUpdates.push({ id, data });
};

export const listPurchaseLots = async (...a) => (await globalThis.__svc?.listPurchaseLots?.(...a)) ?? [];
export const addProduct = async (_cid, d) => { (globalThis.__calls.added ||= []).push(d); if (globalThis.__failAdd) throw new Error("boom"); return "new-store-id"; };
export const updateMyPhone = async (...a) => (await globalThis.__svc?.updateMyPhone?.(...a)) ?? null;

export const subscribeToCollection = (...a) => globalThis.__svc?.subscribeToCollection?.(...a);
export const recordSale = (...a) => globalThis.__svc?.recordSale?.(...a);
export const getSaleTransactions = (...a) => globalThis.__svc?.getSaleTransactions?.(...a);
export const getNextInvoiceNumber = async (...a) => (await globalThis.__svc?.getNextInvoiceNumber?.(...a)) ?? "F001-00000001";

// Alta de filas importadas desde Excel (src/modules/inventory/productImport.js): se anota cada llamada en __calls.imp.
const imp = (n, ret) => async (_cid, d, d2) => { (globalThis.__calls.imp ||= []).push({ fn: n, d, d2 }); return ret; };
export const recordPurchase = imp("recordPurchase");
export const adjustProductStock = imp("adjustProductStock");
export const addWarehouseProduct = imp("addWarehouseProduct", "new-wh-id");
export const recordWarehousePurchase = imp("recordWarehousePurchase");
export const addExpiryLot = imp("addExpiryLot");

export const deleteProduct = async () => {};
export const subscribeToProductHistory = (_cid, _pid, cb) => { cb([]); return () => {}; };
