// ─────────────────────────────────────────────────────────────────────────────
// src/services/dataService.js
//
// ARQUITECTURA MULTI-EMPRESA:
//   companies/{companyId}/products/{productId}
//   companies/{companyId}/suppliers/{supplierId}
//   companies/{companyId}/transactions/{txId}
//   companies/{companyId}/supplierSales/{saleId}
//   companies/{companyId}/warehouseLocations/{id}
//   companies/{companyId}/warehouseStock/{id}
//   companies/{companyId}/warehouseMovements/{id}
//   companies/{companyId}/warehouseProducts/{id}
//   companies/{companyId}/profile          ← datos de la empresa
//   users/{uid}                            ← perfil del usuario (companyId, role)
//
// Este archivo es un BARREL de compatibilidad: el código real vive dividido
// por dominio en ./data/*, porque este archivo había crecido a 839
// líneas mezclando 8 dominios distintos. Se mantiene esta ruta y estos
// nombres de export exactamente iguales para que NINGÚN import existente en
// el resto de la app (`from "../services/dataService"` /
// `from "./services/dataService"`) tenga que cambiar.
//
// Mapa de dónde vive cada cosa ahora:
//   ./data/shared.js        → helpers de ruta + subscribeToCollection (genérico)
//   ./data/companies.js     → empresa, perfil, facturación, suscripción, invoiceCounter
//   ./data/employees.js     → equipo/permisos/activar-desactivar empleados
//   ./data/products.js      → catálogo de productos de tienda + su historial
//   ./data/suppliers.js     → catálogo de proveedores
//   ./data/transactions.js  → registrar compras y ventas (log inmutable)
//   ./data/supplierSales.js → ventas de almacén a proveedores + cancelación
//   ./data/warehouse.js     → ubicaciones, stock, movimientos, catálogo de almacén
//   ./data/expiryLots.js    → lotes de caducidad (Inventario + Almacén), ver 0023
//
// Para agregar una función nueva: ponla en el dominio que corresponda dentro
// de ./data/ y agrega su export acá abajo. Si no encaja en ningún
// dominio existente, probablemente merece su propio archivo nuevo en
// ./data/.
// ─────────────────────────────────────────────────────────────────────────────

export { subscribeToCollection } from "./data/shared";

export {
  TRIAL_DAYS,
  createCompany,
  updateMyPhone,
  getUserProfile,
  createUserProfile,
  getCompanyProfile,
  subscribeToCompany,
  updateCompanyBilling,
  subscribeToSubscription,
  getSubscription,
  getNextInvoiceNumber,
} from "./data/companies";

export {
  subscribeToEmployees,
  updateUserPermissions,
  setEmployeeActive,
} from "./data/employees";

export {
  addProduct,
  updateProduct,
  updateProductChecked,
  deleteProduct,
  adjustProductStock,
  subscribeToProductHistory,
  cleanupZeroStockProductDuplicates,
} from "./data/products";

export {
  addSupplier,
  updateSupplier,
  deleteSupplier,
} from "./data/suppliers";

export {
  recordPurchase,
  recordWarehousePurchase,
  listPurchaseLots,
  recordSale,
  getSaleTransactions,
  getProductSalesRanking,
} from "./data/transactions";

export {
  addSupplierSale,
  sellWarehouseToSupplier,
  updateSupplierSaleStatus,
  cancelSupplierSale,
} from "./data/supplierSales";

export {
  addExpiryLot,
  updateExpiryLot,
  deleteExpiryLot,
  syncExpiryLots,
} from "./data/expiryLots";

export {
  subscribeToLocations,
  addLocation,
  updateLocation,
  deleteLocation,
  subscribeToWarehouseStock,
  adjustWarehouseStock,
  subscribeToWarehouseMovements,
  subscribeToWarehouseProducts,
  addWarehouseProduct,
  updateWarehouseProduct,
  deleteWarehouseProduct,
  cleanupZeroStockWarehouseDuplicates,
  sendWarehouseToInventory,
  addWarehouseMovement,
} from "./data/warehouse";
