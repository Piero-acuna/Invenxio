// ─────────────────────────────────────────────────────────────────────────────
// src/modules/inventory/productImport.js
//
// Importación de productos desde Excel (Inventario y Almacén): plantillas,
// validación fila por fila y alta de cada fila. Antes vivía DENTRO de
// InventoryModule.jsx (L-07: archivo de ~1 900 líneas); se separó sin cambiar su
// comportamiento. Ya no depende de estado de React: todo lo que necesita llega
// por parámetros, así que se puede probar sin montar el componente
// (tests/frontend/ProductImport.test.jsx).
// ─────────────────────────────────────────────────────────────────────────────
import {
  addProduct, adjustProductStock, recordPurchase,
  addWarehouseProduct, addWarehouseMovement, recordWarehousePurchase, addExpiryLot,
} from "../../services/dataService";
import { generateBarcode } from "../../lib/barcode";
import { parseExcelDateCell } from "../../utils/importExcel";
import {
  calcUnitsPerCase, makePresentationId,
  validatePresentations, deriveLegacyFieldsFromPresentations,
} from "../../utils/packaging";

// ── Plantilla de importación por Excel ───────────────────────────────────
// Encabezados EXACTOS que debe traer el archivo (fila 1). "SKU / Código" y
// "Código de Barras" son opcionales — si se dejan vacíos, se autogeneran
// igual que en el alta manual (ver `nextSku` y generateBarcode()).
// "Nombre del Empaque" / "Precio del Empaque" / "Código de Barras del
// Empaque" también son opcionales: si el producto trae "Unidades por
// Empaque" pero se dejan vacías, se sintetiza una presentación "Pack" al
// precio unitario × esas unidades (mismo comportamiento de siempre); si se
// llenan, el producto queda con su propio precio de Pack independiente
// (para un descuento por volumen real) — igual que crear el producto a
// mano con dos presentaciones (ver PresentationsEditor).
// Plantilla para importar productos de INVENTARIO. Soporta hasta 3
// presentaciones de venta por producto — "Unidad" (siempre, columnas base)
// más "Presentación 2" y "Presentación 3" (opcionales, ej. "Pack" y "Caja"),
// cada una con su PROPIO multiplicador, precio, código de barras Y STOCK
// INICIAL — mismo modelo que "Nuevo Producto" manual (ver el bloque "Stock"
// del JSX y PresentationsEditor / packaging.js): en la vida real el stock
// casi nunca llega en una sola presentación (ej. 5 cajas cerradas + 3 packs
// sueltos + 10 unidades sueltas), así que cada presentación tiene su propia
// columna de stock y todas se SUMAN (cantidad × multiplicador) para dar el
// stock total en unidades base — ver parseProductImportRows. Para usar una
// presentación extra hay que completar SU nombre Y su multiplicador juntos;
// si el precio se deja vacío, se calcula como precio unitario ×
// multiplicador (sin descuento por volumen propio); si su columna de stock
// se deja vacía, esa presentación simplemente no aporta stock (no es
// obligatorio tener mercadería en las 3 presentaciones a la vez).
// "Fecha de Vencimiento" / "Fecha de Ingreso" (al final, ambas opcionales)
// crean UN lote de caducidad para el producto (mismo modelo que
// ExpiryLotsEditor / product_expiry_lots — ver importInventoryRow) con
// catalog='inventario' y el ID que Supabase le asigna al producto recién
// creado (no existe antes de importar la fila, así que el lote se crea
// DESPUÉS, no junto con el producto). Si se necesitan varios lotes con
// caducidades distintas para el mismo producto, hay que cargarlo por Excel
// con uno solo y agregar los demás a mano desde "Editar Producto". Acepta
// fecha real de Excel o texto "AAAA-MM-DD" / "DD/MM/AAAA" (ver
// parseExcelDateCell en utils/importExcel.js).
export const PRODUCT_IMPORT_HEADERS = [
  "SKU / Código", "Nombre", "Descripción", "Categoría", "Marca", "Tipo (Unidad/Peso)",
  "Precio de Venta", "Costo", "Stock Inicial (Unidad)", "Stock Mínimo",
  "Código de Barras (Unidad)",
  "Nombre Presentación 2", "Multiplicador Presentación 2", "Precio Presentación 2", "Stock Inicial Presentación 2", "Código de Barras Presentación 2",
  "Nombre Presentación 3", "Multiplicador Presentación 3", "Precio Presentación 3", "Stock Inicial Presentación 3", "Código de Barras Presentación 3",
  "Fecha de Vencimiento", "Fecha de Ingreso",
];
export const PRODUCT_IMPORT_EXAMPLE = [
  // 10 unidades sueltas + 3 Packs (×6 = 18) + 5 Cajas (×24 = 120) = 148 en total.
  { "SKU / Código": "001", "Nombre": "Coca Cola 500ml", "Descripción": "Bebida gaseosa", "Categoría": "Bebidas", "Marca": "Coca-Cola", "Tipo (Unidad/Peso)": "Unidad", "Precio de Venta": 3.5, "Costo": 2.2, "Stock Inicial (Unidad)": 10, "Stock Mínimo": 10, "Código de Barras (Unidad)": "",
    "Nombre Presentación 2": "Pack", "Multiplicador Presentación 2": 6, "Precio Presentación 2": 19, "Stock Inicial Presentación 2": 3, "Código de Barras Presentación 2": "",
    "Nombre Presentación 3": "Caja", "Multiplicador Presentación 3": 24, "Precio Presentación 3": 72, "Stock Inicial Presentación 3": 5, "Código de Barras Presentación 3": "",
    "Fecha de Vencimiento": "", "Fecha de Ingreso": "" },
  { "SKU / Código": "", "Nombre": "Azúcar Rubia (a granel)", "Descripción": "", "Categoría": "Abarrotes", "Marca": "", "Tipo (Unidad/Peso)": "Peso", "Precio de Venta": 4.5, "Costo": 3.2, "Stock Inicial (Unidad)": 25.5, "Stock Mínimo": 5, "Código de Barras (Unidad)": "",
    "Nombre Presentación 2": "", "Multiplicador Presentación 2": "", "Precio Presentación 2": "", "Stock Inicial Presentación 2": "", "Código de Barras Presentación 2": "",
    "Nombre Presentación 3": "", "Multiplicador Presentación 3": "", "Precio Presentación 3": "", "Stock Inicial Presentación 3": "", "Código de Barras Presentación 3": "",
    "Fecha de Vencimiento": "", "Fecha de Ingreso": "" },
  // 12 unidades sueltas + 8 Packs (×6 = 48) = 60 en total — con lote de vencimiento.
  { "SKU / Código": "", "Nombre": "Galleta de Chocolate", "Descripción": "", "Categoría": "Snacks", "Marca": "Field", "Tipo (Unidad/Peso)": "Unidad", "Precio de Venta": 1, "Costo": 0.5, "Stock Inicial (Unidad)": 12, "Stock Mínimo": 12, "Código de Barras (Unidad)": "",
    "Nombre Presentación 2": "Pack", "Multiplicador Presentación 2": 6, "Precio Presentación 2": 5, "Stock Inicial Presentación 2": 8, "Código de Barras Presentación 2": "",
    "Nombre Presentación 3": "", "Multiplicador Presentación 3": "", "Precio Presentación 3": "", "Stock Inicial Presentación 3": "", "Código de Barras Presentación 3": "",
    "Fecha de Vencimiento": "2026-12-31", "Fecha de Ingreso": "2026-09-26" },
];


// Plantilla para importar productos de ALMACÉN (independiente de la de
// Inventario — ver PRODUCT_IMPORT_HEADERS de arriba). "Ubicación" debe
// coincidir con el NOMBRE de una ubicación ya creada en Almacén → Mapa
// (no se crean ubicaciones nuevas desde acá). "Packs por Caja" / "Unidades
// por Pack" son opcionales — si se llenan AMBAS, reemplazan a "Unidades
// por Empaque" (se calcula el total = una × la otra, igual que en el alta
// manual); si se dejan vacías, se usa "Unidades por Empaque" directo como
// antes. "Fecha de Vencimiento" / "Fecha de Ingreso" (opcionales) crean UN
// lote de caducidad para el producto — mismo mecanismo que en la plantilla
// de Inventario (catalog='almacen' esta vez, ver importWarehouseRow), con
// cantidad = "Cantidad de Empaques" de la fila (acá el stock siempre se
// cuenta en empaques completos, nunca en unidades sueltas — ver
// ProductosTab.jsx). "Código de Barras" es opcional: si se deja vacío se
// autogenera; si se llena no puede repetirse en Almacén ni dentro del mismo
// archivo. Acepta fecha real de Excel o texto "AAAA-MM-DD" /
// "DD/MM/AAAA" (ver parseExcelDateCell en utils/importExcel.js).
export const WAREHOUSE_IMPORT_HEADERS = [
  "Nombre", "SKU / Código", "Código de Barras", "Categoría", "Marca", "Nombre de Unidad de Empaque",
  "Unidades por Empaque", "Packs por Caja", "Unidades por Pack",
  "Precio de cada Empaque", "Cantidad de Empaques", "Descripción", "Ubicación",
  "Fecha de Vencimiento", "Fecha de Ingreso",
];
export const WAREHOUSE_IMPORT_EXAMPLE = [
  { "Nombre": "Coca Cola 500ml", "SKU / Código": "", "Código de Barras": "7750182000011", "Categoría": "Bebidas", "Marca": "Coca-Cola", "Nombre de Unidad de Empaque": "Caja", "Unidades por Empaque": 24, "Packs por Caja": "", "Unidades por Pack": "", "Precio de cada Empaque": 50, "Cantidad de Empaques": 5, "Descripción": "", "Ubicación": "Zona A", "Fecha de Vencimiento": "", "Fecha de Ingreso": "" },
  { "Nombre": "Arroz Extra 1kg", "SKU / Código": "", "Código de Barras": "", "Categoría": "Abarrotes", "Marca": "", "Nombre de Unidad de Empaque": "Saco", "Unidades por Empaque": 12, "Packs por Caja": "", "Unidades por Pack": "", "Precio de cada Empaque": 42, "Cantidad de Empaques": 3, "Descripción": "", "Ubicación": "Zona A", "Fecha de Vencimiento": "2027-01-15", "Fecha de Ingreso": "2026-09-26" },
  { "Nombre": "Galleta de Chocolate", "SKU / Código": "", "Código de Barras": "", "Categoría": "Snacks", "Marca": "Field", "Nombre de Unidad de Empaque": "Caja", "Unidades por Empaque": "", "Packs por Caja": 10, "Unidades por Pack": 6, "Precio de cada Empaque": 45, "Cantidad de Empaques": 8, "Descripción": "", "Ubicación": "Zona A", "Fecha de Vencimiento": "", "Fecha de Ingreso": "" },
];

// Valida TODAS las filas leídas del Excel de una vez (no una por una),
// porque necesita ver el conjunto completo para: continuar la numeración
// automática de SKU sin repetir dentro del mismo archivo, y detectar SKUs
// duplicados contra el inventario actual Y entre filas del propio Excel.
export function parseProductImportRows(rawRows, { products, nextSku, maxNew = null }) {
  const rows = parseProductRows(rawRows, { products, nextSku });
  if (maxNew == null) return rows;
  // Plan Básico: tope de productos en tienda. Solo entran las primeras filas válidas que quepan; el resto se
  // reporta como error (la base de datos lo rechazaría igual: este aviso evita llegar a ese error fila por fila).
  let room = Math.max(0, maxNew);
  return rows.map((r) => {
    if (!r.ok) return r;
    if (room > 0) { room -= 1; return r; }
    return { ok: false, label: r.label, error: "Tu plan Básico llegó al límite de productos en tienda. Pasa al plan Completo para agregar más." };
  });
}

function parseProductRows(rawRows, { products, nextSku }) {
  const existingSkus = new Set(products.map(p => (p.sku || "").trim().toLowerCase()).filter(Boolean));
  let autoSkuCounter = parseInt(nextSku, 10);
  const usedInBatch = new Set();

  return rawRows.map((raw) => {
    const name = String(raw["Nombre"] ?? "").trim();
    const label = name || "(sin nombre)";
    let sku = String(raw["SKU / Código"] ?? "").trim();
    const priceRaw = raw["Precio de Venta"];
    const price = Number(priceRaw);

    if (!name) return { ok: false, label, error: "Falta el nombre del producto." };
    if (priceRaw === "" || priceRaw === null || priceRaw === undefined || Number.isNaN(price) || price < 0) {
      return { ok: false, label, error: 'La columna "Precio de Venta" es obligatoria y debe ser un número.' };
    }

    if (!sku) {
      // BUG: antes los SKU autogenerados NUNCA se agregaban a
      // `usedInBatch`, así que si una fila más abajo en el MISMO Excel
      // traía un SKU explícito que coincidía con uno ya autogenerado acá
      // (ej. autoSkuCounter llega a "005" y otra fila explícitamente
      // puso SKU "005"), el choque no se detectaba — quedaban dos
      // productos con el mismo SKU. Ahora se salta cualquier número ya
      // usado (autogenerado o explícito) hasta encontrar uno libre.
      sku = String(autoSkuCounter).padStart(3, "0");
      while (usedInBatch.has(sku.toLowerCase()) || existingSkus.has(sku.toLowerCase())) {
        autoSkuCounter++;
        sku = String(autoSkuCounter).padStart(3, "0");
      }
      autoSkuCounter++;
    } else if (existingSkus.has(sku.toLowerCase()) || usedInBatch.has(sku.toLowerCase())) {
      return { ok: false, label, error: `El SKU "${sku}" ya existe (en tu inventario, o repetido en este mismo archivo).` };
    }
    usedInBatch.add(sku.toLowerCase());

    const minStock = Number(raw["Stock Mínimo"]) || 4;
    const cost     = Number(raw["Costo"]) || 0;
    const barcode  = String(raw["Código de Barras (Unidad)"] ?? "").trim() || generateBarcode();
    // "Peso" (sin mayúsculas/acentos, cualquier variante razonable) →
    // producto vendido por Kg — cualquier otro valor (incluido vacío)
    // cae en "unidad", el comportamiento de siempre.
    const tipoRaw = String(raw["Tipo (Unidad/Peso)"] ?? "").trim().toLowerCase();
    const unitType = tipoRaw.startsWith("peso") ? "peso" : "unidad";

    // Stock — un total por presentación (Unidad + cada Presentación 2/3
    // que se use), igual que "Nuevo Producto" manual (ver el bloque
    // "Stock" del JSX / handleAddProduct): se van sumando cantidad ×
    // multiplicador de cada columna de stock que venga con datos. La
    // columna de la Unidad siempre suma tal cual (multiplicador 1); las
    // de Presentación 2/3 se resuelven más abajo, junto con el resto de
    // sus columnas, porque ahí ya se sabe si esa presentación se usa.
    let stock = Number(raw["Stock Inicial (Unidad)"]) || 0;

    // Presentaciones — "Unidad"/"Kg" siempre; "Presentación 2"/"Presentación
    // 3" son opcionales (el usuario les pone el nombre que quiera: Pack,
    // Caja, Media Docena, Bolsa 5kg...), cada una con su propio
    // multiplicador, precio, código de barras Y stock inicial — mismo
    // modelo que "Nuevo Producto" manual (PresentationsEditor /
    // packaging.js), a diferencia de la versión anterior de este import
    // que solo soportaba un "Empaque" fijo. Si el precio de una
    // presentación extra se deja vacío, se calcula como precio unitario ×
    // multiplicador (sin descuento por volumen propio) — mismo criterio
    // que el alta manual.
    const presentations = [
      { id: makePresentationId(), name: unitType === "peso" ? "Kg" : "Unidad", multiplier: 1, price, barcode },
    ];
    for (const n of [2, 3]) {
      const presName = String(raw[`Nombre Presentación ${n}`] ?? "").trim();
      const presMultiplier = Number(raw[`Multiplicador Presentación ${n}`]) || 0;
      const presStockRaw = raw[`Stock Inicial Presentación ${n}`];
      const presStock = Number(presStockRaw) || 0;
      if (!presName && !presMultiplier) {
        // Esta presentación extra no se usó en esta fila — pero si de
        // todos modos trae un stock inicial cargado, es casi seguro un
        // despiste del usuario (llenó la columna de stock y se olvidó del
        // nombre/multiplicador) y ese stock se perdería en silencio si no
        // se avisa.
        if (presStockRaw !== "" && presStockRaw != null && presStock !== 0) {
          return { ok: false, label, error: `Pusiste stock inicial en "Stock Inicial Presentación ${n}" pero no completaste su nombre y multiplicador.` };
        }
        continue;
      }
      if (!presName || !presMultiplier) {
        return { ok: false, label, error: `"Presentación ${n}": completa el nombre y el multiplicador juntos, o deja ambas columnas vacías.` };
      }
      const presPrice = Number(raw[`Precio Presentación ${n}`]) || 0;
      const presBarcode = String(raw[`Código de Barras Presentación ${n}`] ?? "").trim();
      presentations.push({
        id: makePresentationId(), name: presName, multiplier: presMultiplier,
        price: presPrice > 0 ? presPrice : price * presMultiplier,
        barcode: presBarcode || generateBarcode(),
      });
      stock += presStock * presMultiplier;
    }

    // Mismas reglas que el formulario manual (multiplicadores y códigos
    // de barras sin repetir, cada presentación con precio > 0, etc.) —
    // así una planilla mal armada no cuela un producto inconsistente.
    const presCheck = validatePresentations(presentations);
    if (!presCheck.ok) return { ok: false, label, error: presCheck.error };

    const { packQty } = deriveLegacyFieldsFromPresentations(presentations);

    // Fecha de vencimiento (opcional) — si viene, se crea UN lote de
    // caducidad para este producto DESPUÉS de crearlo (ver
    // importInventoryRow más abajo: recién ahí se conoce el ID que
    // Supabase le asigna). parseExcelDateCell devuelve null si la celda
    // trae texto que no pudo interpretar como fecha — eso sí es un error
    // de la fila (mejor avisar que adivinar o guardar una fecha vacía).
    const expiryDate = parseExcelDateCell(raw["Fecha de Vencimiento"]);
    if (expiryDate === null) return { ok: false, label, error: 'La columna "Fecha de Vencimiento" no se pudo leer — usa el formato AAAA-MM-DD o DD/MM/AAAA.' };
    const entryDate = parseExcelDateCell(raw["Fecha de Ingreso"]);
    if (entryDate === null) return { ok: false, label, error: 'La columna "Fecha de Ingreso" no se pudo leer — usa el formato AAAA-MM-DD o DD/MM/AAAA.' };

    return {
      ok: true,
      label: `${name} (SKU ${sku})`,
      values: {
        name, sku,
        description: String(raw["Descripción"] ?? "").trim(),
        category:    String(raw["Categoría"] ?? "").trim(),
        brand:       String(raw["Marca"] ?? "").trim(),
        price, cost, stock, minStock,
        packQty,
        barcode, presentations, unitType,
        expiryDate, entryDate,
      },
    };
  });
}

// Mismo ajuste que "Nuevo Producto" (ver handleAddProduct): el producto
// se crea con stock 0, y el stock del Excel se aplica aparte — como
// "Compra" auditada si trae costo (para que cuente como Egreso real en
// el Historial), o como "Ajuste +" si no trae costo.
export async function importInventoryRow(companyId, userName, values) {
  const { stock, cost, expiryDate, entryDate, ...rest } = values;
  const newProductId = await addProduct(companyId, { ...rest, cost, stock: 0, status: "Agotado" });
  if (stock > 0 && cost > 0) {
    await recordPurchase(companyId, {
      supplierId: "", supplierName: "",
      productId: newProductId, productName: rest.name, sku: rest.sku,
      description: rest.description,
      qty: stock, unitCost: cost, total: stock * cost,
      note: "Stock inicial (importado desde Excel)", userName,
    });
  } else if (stock > 0) {
    await adjustProductStock(companyId, newProductId, { type: "add", qty: stock, user: userName });
  }
  // Lote de caducidad — igual que "Nuevo Producto" manual (ver
  // ExpiryLotsEditor / syncExpiryLots), pero acá va DESPUÉS de crear el
  // producto porque product_expiry_lots necesita el ID real que Supabase
  // le asignó (ver 0023_product_expiry_lots.sql: catalog + product_id).
  // qty del lote = el stock total de la fila (se asume, como es lo más
  // común, que todo lo que entra en esta importación es del mismo lote).
  if (expiryDate) {
    await addExpiryLot(companyId, {
      catalog: "inventario", productId: newProductId,
      expiryDate, entryDate: entryDate || null,
      qty: stock > 0 ? stock : null,
    });
  }
}

// ── Importar Excel → Almacén (independiente del de Inventario) ─────────
// "Ubicación" tiene que coincidir con el NOMBRE de una ubicación ya
// creada en Almacén → Mapa — acá no se crean ubicaciones nuevas.
export function parseWarehouseProductImportRows(rawRows, { warehouseProducts, nextWhSku, locations, maxNew = null }) {
  const rows = parseWarehouseRows(rawRows, { warehouseProducts, nextWhSku, locations });
  if (maxNew == null) return rows;
  // Tope de productos de Almacén del plan: solo entran las primeras filas válidas que quepan.
  let room = Math.max(0, maxNew);
  return rows.map((r) => {
    if (!r.ok) return r;
    if (room > 0) { room -= 1; return r; }
    return { ok: false, label: r.label, error: "Llegaste al límite de productos de Almacén de tu plan. Elimina alguno para agregar más." };
  });
}

function parseWarehouseRows(rawRows, { warehouseProducts, nextWhSku, locations }) {
  const existingSkus = new Set(warehouseProducts.map(p => (p.sku || "").trim().toLowerCase()).filter(Boolean));
  let autoSkuCounter = parseInt(nextWhSku, 10);
  const usedInBatch = new Set();
  const existingBarcodes = new Set(warehouseProducts.map(p => String(p.barcode || "").trim().toLowerCase()).filter(Boolean));
  const barcodesInBatch = new Set();
  const locByName = {};
  locations.forEach(l => { locByName[(l.name || "").trim().toLowerCase()] = l; });

  return rawRows.map((raw) => {
    const name = String(raw["Nombre"] ?? "").trim();
    const label = name || "(sin nombre)";
    let sku = String(raw["SKU / Código"] ?? "").trim();
    const barcode = String(raw["Código de Barras"] ?? "").trim();
    const packName = String(raw["Nombre de Unidad de Empaque"] ?? "").trim() || "Caja";
    // "Packs por Caja" + "Unidades por Pack" (si vienen ambas) calculan
    // el total y quedan guardadas como desglose; si no, se usa
    // "Unidades por Empaque" directo — mismo criterio que el alta manual
    // en Almacén → Mis Productos (ver ProductosTab.jsx).
    const packsPerCase = Number(raw["Packs por Caja"]) || 0;
    const unitsPerPack = Number(raw["Unidades por Pack"]) || 0;
    const packQty = (packsPerCase > 0 && unitsPerPack > 0) ? calcUnitsPerCase(packsPerCase, unitsPerPack) : (Number(raw["Unidades por Empaque"]) || 0);
    const unitPrice = Number(raw["Precio de cada Empaque"]) || 0;
    const packCount = Number(raw["Cantidad de Empaques"]) || 0;
    const locationRaw = String(raw["Ubicación"] ?? "").trim();

    if (!name) return { ok: false, label, error: "Falta el nombre del producto." };
    if (!packQty || packQty <= 0) return { ok: false, label, error: 'Indica "Unidades por Empaque", o "Packs por Caja" + "Unidades por Pack".' };
    if (!locationRaw) return { ok: false, label, error: 'La columna "Ubicación" es obligatoria.' };
    const loc = locByName[locationRaw.toLowerCase()];
    if (!loc) return { ok: false, label, error: `No existe ninguna ubicación de almacén llamada "${locationRaw}". Créala primero en Almacén → Mapa.` };

    if (!sku) {
      sku = String(autoSkuCounter).padStart(3, "0");
      while (usedInBatch.has(sku.toLowerCase()) || existingSkus.has(sku.toLowerCase())) {
        autoSkuCounter++;
        sku = String(autoSkuCounter).padStart(3, "0");
      }
      autoSkuCounter++;
    } else if (existingSkus.has(sku.toLowerCase()) || usedInBatch.has(sku.toLowerCase())) {
      return { ok: false, label, error: `El SKU "${sku}" ya existe en Almacén (o está repetido en este mismo archivo).` };
    }
    usedInBatch.add(sku.toLowerCase());

    if (barcode) {
      if (existingBarcodes.has(barcode.toLowerCase()) || barcodesInBatch.has(barcode.toLowerCase())) {
        return { ok: false, label, error: `El código de barras "${barcode}" ya existe en Almacén (o está repetido en este mismo archivo).` };
      }
      barcodesInBatch.add(barcode.toLowerCase());
    }

    // Fecha de vencimiento (opcional) — igual que en Inventario: se crea
    // UN lote de caducidad para este producto DESPUÉS de crearlo (ver
    // importWarehouseRow, que recién ahí conoce el ID real del producto).
    const expiryDate = parseExcelDateCell(raw["Fecha de Vencimiento"]);
    if (expiryDate === null) return { ok: false, label, error: 'La columna "Fecha de Vencimiento" no se pudo leer — usa el formato AAAA-MM-DD o DD/MM/AAAA.' };
    const entryDate = parseExcelDateCell(raw["Fecha de Ingreso"]);
    if (entryDate === null) return { ok: false, label, error: 'La columna "Fecha de Ingreso" no se pudo leer — usa el formato AAAA-MM-DD o DD/MM/AAAA.' };

    return {
      ok: true,
      label: `${name} (SKU ${sku})`,
      values: {
        name, sku, barcode, packName, packQty, unitPrice, packCount,
        packsPerCase: packsPerCase || null, unitsPerPack: unitsPerPack || null,
        description: String(raw["Descripción"] ?? "").trim(),
        category: String(raw["Categoría"] ?? "").trim(),
        brand: String(raw["Marca"] ?? "").trim(),
        locationId: loc.id, locationName: loc.name,
        expiryDate, entryDate,
      },
    };
  });
}

// Mismo criterio que Inventario: con costo → "Compra" auditada (cuenta
// como Egreso); sin costo → "Ajuste +" (entrada de stock sin monto).
export async function importWarehouseRow(companyId, userName, values) {
  const { packCount, unitPrice, locationId, locationName, packsPerCase, unitsPerPack, expiryDate, entryDate, ...rest } = values;
  const newProductId = await addWarehouseProduct(companyId, {
    name: rest.name, sku: rest.sku, barcode: rest.barcode || generateBarcode(), description: rest.description,
    category: rest.category || null, brand: rest.brand || null,
    packName: rest.packName, packQty: rest.packQty, unitPrice: unitPrice || null,
    packsPerCase, unitsPerPack,
  });
  if (packCount > 0 && unitPrice > 0) {
    await recordWarehousePurchase(companyId, {
      supplierId: "", supplierName: "",
      warehouseProductId: newProductId, warehouseProductName: rest.name, sku: rest.sku,
      description: rest.description,
      locationId, locationName,
      packCount, packName: rest.packName, packQty: rest.packQty,
      unitCost: unitPrice, note: "Stock inicial (importado desde Excel)", userName,
    });
  } else if (packCount > 0) {
    await addWarehouseMovement(companyId, {
      type: "entrada",
      productId: newProductId, productName: rest.name, sku: rest.sku,
      qty: packCount,
      toLocationId: locationId, toLocationName: locationName,
      reason: "Stock inicial (importado desde Excel)", userName,
      packName: rest.packName, packQty: rest.packQty,
    });
  }
  // Lote de caducidad — mismo mecanismo que Inventario (ver
  // importInventoryRow) pero con catalog='almacen' (0023_product_
  // expiry_lots.sql: product_id apunta a warehouse_products acá). qty del
  // lote = "Cantidad de Empaques" de la fila, porque en Almacén el stock
  // siempre se cuenta en empaques completos (ver ProductosTab.jsx).
  if (expiryDate) {
    await addExpiryLot(companyId, {
      catalog: "almacen", productId: newProductId,
      expiryDate, entryDate: entryDate || null,
      qty: packCount > 0 ? packCount : null,
    });
  }
}
