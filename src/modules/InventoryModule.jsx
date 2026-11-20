// ─────────────────────────────────────────────────────────────────────────────
// src/modules/InventoryModule.jsx
// Módulo 1 — Inventario: catálogo de productos, alta/edición/baja, ajustes de
// stock y generación de código de barras/SKU.
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
// ─────────────────────────────────────────────────────────────────────────────
import CostLotsList from "../components/shared/CostLotsList";
import { useState, useMemo, useEffect } from "react";
import {
  Search, X, Plus, Package, History, ArrowUpCircle, ArrowDownCircle,
  AlertTriangle, CheckCircle, Edit3, Box, Zap, Loader2, ScanBarcode, Save,
  FileSpreadsheet,
} from "lucide-react";
import {
  addProduct, updateProduct, deleteProduct, adjustProductStock, recordPurchase,
  subscribeToProductHistory, addWarehouseProduct, addWarehouseMovement, recordWarehousePurchase,
  addExpiryLot, syncExpiryLots,
} from "../services/firestoreService";
import { logAndGetErrorMessage } from "../utils/errors";
import { StatusBadge, Spinner, STOCK_STATUS } from "../components/shared/StatusUI";
import ConfirmDialog from "../components/shared/ConfirmDialog";
import { BarcodeDisplay, BarcodeScanner } from "../components/BarcodeUI";
import { generateBarcode } from "../lib/barcode";
import { useAuth } from "../contexts/AuthContext";
import { formatMoney } from "../utils/currency";
import ImportExcelModal from "../components/ImportExcelModal";
import { parseExcelDateCell } from "../utils/importExcel";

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
const PRODUCT_IMPORT_HEADERS = [
  "SKU / Código", "Nombre", "Descripción", "Categoría", "Marca", "Tipo (Unidad/Peso)",
  "Precio de Venta", "Costo", "Stock Inicial (Unidad)", "Stock Mínimo",
  "Código de Barras (Unidad)",
  "Nombre Presentación 2", "Multiplicador Presentación 2", "Precio Presentación 2", "Stock Inicial Presentación 2", "Código de Barras Presentación 2",
  "Nombre Presentación 3", "Multiplicador Presentación 3", "Precio Presentación 3", "Stock Inicial Presentación 3", "Código de Barras Presentación 3",
  "Fecha de Vencimiento", "Fecha de Ingreso",
];
const PRODUCT_IMPORT_EXAMPLE = [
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
const WAREHOUSE_IMPORT_HEADERS = [
  "Nombre", "SKU / Código", "Código de Barras", "Categoría", "Marca", "Nombre de Unidad de Empaque",
  "Unidades por Empaque", "Packs por Caja", "Unidades por Pack",
  "Precio de cada Empaque", "Cantidad de Empaques", "Descripción", "Ubicación",
  "Fecha de Vencimiento", "Fecha de Ingreso",
];
const WAREHOUSE_IMPORT_EXAMPLE = [
  { "Nombre": "Coca Cola 500ml", "SKU / Código": "", "Código de Barras": "7750182000011", "Categoría": "Bebidas", "Marca": "Coca-Cola", "Nombre de Unidad de Empaque": "Caja", "Unidades por Empaque": 24, "Packs por Caja": "", "Unidades por Pack": "", "Precio de cada Empaque": 50, "Cantidad de Empaques": 5, "Descripción": "", "Ubicación": "Zona A", "Fecha de Vencimiento": "", "Fecha de Ingreso": "" },
  { "Nombre": "Arroz Extra 1kg", "SKU / Código": "", "Código de Barras": "", "Categoría": "Abarrotes", "Marca": "", "Nombre de Unidad de Empaque": "Saco", "Unidades por Empaque": 12, "Packs por Caja": "", "Unidades por Pack": "", "Precio de cada Empaque": 42, "Cantidad de Empaques": 3, "Descripción": "", "Ubicación": "Zona A", "Fecha de Vencimiento": "2027-01-15", "Fecha de Ingreso": "2026-09-26" },
  { "Nombre": "Galleta de Chocolate", "SKU / Código": "", "Código de Barras": "", "Categoría": "Snacks", "Marca": "Field", "Nombre de Unidad de Empaque": "Caja", "Unidades por Empaque": "", "Packs por Caja": 10, "Unidades por Pack": 6, "Precio de cada Empaque": 45, "Cantidad de Empaques": 8, "Descripción": "", "Ubicación": "Zona A", "Fecha de Vencimiento": "", "Fecha de Ingreso": "" },
];
import { calcProfit, calcMarginPercent } from "../utils/finance";
import { getExpirySummary, getExpiryLabel, getExpiryBadgeClass, groupLotsByProduct } from "../utils/expiry";
import ExpiryLotsEditor from "../components/shared/ExpiryLotsEditor";
import {
  calcUnitsPerCase, buildDefaultPresentations, makePresentationId,
  validatePresentations, deriveLegacyFieldsFromPresentations,
  getSellablePresentations, toEditablePresentations,
} from "../utils/packaging";
import PresentationsEditor from "../components/inventory/PresentationsEditor";
import useBarcodeAutofill from "../hooks/useBarcodeAutofill";

// ══════════════════════════════════════════════════════════════════════════════
// MODULE 1 — INVENTORY
// ══════════════════════════════════════════════════════════════════════════════
const InventoryModule = ({
  companyId, userName, canCreate, canEdit, canDelete, canViewFinance, canManageWarehouse,
  products, loadingProducts: loadingP, locations = [], warehouseProducts = [],
  expiryLots = [],
}) => {
  const { companyCurrency } = useAuth();
  const currencySymbol = companyCurrency.currencySymbol;
  // "products" y "suppliers" YA NO se suscriben acá — llegan como prop
  // desde InventorySystem.jsx (compartidos también con el Dashboard), en
  // vez de que este módulo abra su propia suscripción independiente a
  // exactamente los mismos datos. `expiryLots` (0023_product_expiry_lots.sql)
  // llega igual, ya filtrable por catalog — acá se usan solo los de
  // catalog:"inventario" (los de "almacen" los usa ProductosTab.jsx).
  const lotsByProduct = useMemo(() => groupLotsByProduct(expiryLots, "inventario"), [expiryLots]);

  const [search,          setSearch]          = useState("");
  const [statusFilter,    setStatusFilter]    = useState("Todos");
  // La tabla pinta de a 100 filas: con catálogos de miles de productos pintar todo congela la pestaña.
  const ROWS_PER_PAGE = 100;
  const [pages, setPages] = useState(1);
  const [selectedProductId, setSelectedProdId] = useState(null);
  const selectedProduct = useMemo(
    () => products.find(p => p.id === selectedProductId) ?? null,
    [products, selectedProductId]
  );
  const selectedExpiryLots = selectedProduct ? (lotsByProduct[selectedProduct.id] || []) : [];
  const selectedExpirySummary = getExpirySummary(selectedExpiryLots);
  const [adjustQty,       setAdjustQty]       = useState("");
  const [adjustType,      setAdjustType]      = useState("add");
  const [adjusting,       setAdjusting]       = useState(false);
  const [adjustError,     setAdjustError]     = useState("");
  // Qué presentación está contando el "Ajustar Stock" (Unidad/Pack/Caja...)
  // — se resetea a la base ("Unidad") cada vez que se abre un producto
  // distinto, para no arrastrar la presentación del producto anterior.
  const [adjustPresentationId, setAdjustPresentationId] = useState(null);
  const adjustPresentations = useMemo(
    () => (selectedProduct ? getSellablePresentations(selectedProduct) : []),
    [selectedProduct]
  );
  const adjustPresentation = useMemo(
    () => adjustPresentations.find(p => p.id === adjustPresentationId) || adjustPresentations.find(p => Number(p.multiplier) === 1) || adjustPresentations[0] || null,
    [adjustPresentations, adjustPresentationId]
  );
  useEffect(() => { setAdjustPresentationId(null); }, [selectedProductId]);

  // Historial del producto seleccionado — vive en la subcolección
  // products/{id}/history (ver src/services/firestore/products.js), NO en
  // un array dentro del propio documento del producto. Se suscribe bajo
  // demanda, solo mientras el detalle de ese producto está abierto.
  const [productHistory,        setProductHistory]        = useState([]);
  const [loadingProductHistory, setLoadingProductHistory]  = useState(false);
  useEffect(() => {
    if (!selectedProductId) { setProductHistory([]); return; }
    setLoadingProductHistory(true);
    const unsub = subscribeToProductHistory(companyId, selectedProductId, (items) => {
      setProductHistory(items);
      setLoadingProductHistory(false);
    });
    return unsub;
  }, [companyId, selectedProductId]);

  // Nuevo producto
  const [showNewProd, setShowNewProd] = useState(false);
  // Qué formulario abrió la cámara de escaneo: null (cerrada) | "new"
  // (formulario Nuevo Producto) | "edit" (formulario Editar Producto) —
  // mismo componente BarcodeScanner que ya usa MovementsModule.jsx para el
  // punto de venta, reutilizado acá para escanear el código de barras real
  // de un producto físico al darlo de alta o corregirlo.
  const [scannerTarget, setScannerTarget] = useState(null);
  // "destino" reemplaza al viejo booleano sendToWarehouse: ahora Inventario
  // y Almacén son dos catálogos independientes, cada uno con su propia
  // numeración de código — elegir uno NO crea nada en el otro (antes,
  // "Inventario + Almacén" creaba SIEMPRE el producto de tienda primero).
  // name/sku/description se comparten entre ambos destinos porque solo uno
  // está activo a la vez (nunca se muestran ni se guardan los dos juntos).
  const [newProd, setNewProd] = useState({
    destino: "inventario", // "inventario" | "almacen"
    name: "", sku: "", description: "",
    // category / brand — clasificación libre, NUNCA obligatoria, compartida
    // entre Inventario y Almacén (mismo campo de texto en ambos catálogos —
    // ver 0025_add_brand_and_warehouse_category.sql). Puramente informativo
    // por ahora: no se usa para filtrar ni agrupar en ningún listado, solo
    // se guarda y se muestra.
    category: "", brand: "",
    // — solo Inventario — "price"/"packQty"/"barcode" YA NO son campos
    // sueltos: se derivan de `presentations` justo antes de guardar (ver
    // handleAddProduct + deriveLegacyFieldsFromPresentations en
    // packaging.js), para no romper el resto de la app mientras no se migra
    // a leer `presentations` directamente.
    cost: "", stock: "", minStock: "4",
    // stockByPresentation: cuánto stock inicial hay, EN CADA presentación
    // (ej. "5" en Caja + "3" en Pack + "10" sueltas en Unidad), en vez de un
    // solo campo — clave = presentations[].id, para que sobreviva aunque se
    // reordenen/agreguen/quiten filas. El total en unidades base (lo único
    // que el resto del sistema necesita) se calcula sumando
    // qty × multiplier de cada fila (ver handleAddProduct).
    stockByPresentation: {},
    // Lotes de caducidad — 0, 1 o varios, ninguno obligatorio (ver
    // 0023_product_expiry_lots.sql / ExpiryLotsEditor.jsx). Compartido
    // entre Inventario y Almacén por el mismo motivo que name/sku/
    // description (solo un destino activo a la vez); se insertan recién
    // después de crear el producto (necesitan su id).
    expiryLots: [],
    // unitType: "unidad" (cuenta discreta, de siempre) | "peso" (se vende
    // por Kg — azúcar, arroz a granel, etc. — admite decimales en stock,
    // multiplicador y cantidad vendida; ver 0021_unit_type_peso.sql).
    unitType: "unidad",
    presentations: buildDefaultPresentations(), // solo [Unidad ×1] — el resto se agrega a mano con "+ Agregar"
    // — solo Almacén — jerarquía de 3 niveles Caja → Packs → Unidades:
    // whPacksPerCase (packs que trae la caja) × whUnitsPerPack (unidades que
    // trae cada pack) reemplaza al viejo multiplicador único whPackQty — el
    // total (unidades por caja) se sigue mandando al backend como "packQty"
    // (ver calcUnitsPerCase en handleAddProduct), que es la única cifra que
    // el resto del sistema (RPCs de almacén) necesita.
    // whMode: algunas cajas no tienen packs intermedios (vienen con
    // unidades sueltas directo) — "packs" pide los 2 niveles de siempre;
    // "unidades" pide un solo número (unidades totales por caja) y fija
    // whPacksPerCase=1 por dentro, sin tocar el resto del sistema (packQty
    // = 1 × unidades = unidades, ver calcUnitsPerCase).
    whMode: "packs", // "packs" | "unidades"
    // whUnitType: mismo concepto que unitType de arriba, pero para el
    // producto de Almacén — ej. un saco de arroz a granel que se pesa en
    // Kg en vez de contarse en Packs/Cajas discretas.
    whUnitType: "unidad", // "unidad" | "peso"
    whPackName: "Caja", whPacksPerCase: "", whUnitsPerPack: "", whUnitPrice: "", whPackCount: "", whLocationId: "",
    // Código de barras del producto de Almacén (el de la caja/empaque). Vacío
    // = se autogenera al guardar, igual que en Inventario.
    whBarcode: "",
  });
  const [saving,     setSaving]      = useState(false);
  const [saveError,   setSaveError]   = useState("");

  // Editar producto
  const [editProd,    setEditProd]    = useState(null);
  const [editForm,    setEditForm]    = useState({});
  // "Lo que había" al abrir el editor de lotes de caducidad — se compara
  // contra editForm.expiryLots al Guardar para saber qué se borró.
  const [originalExpiryLots, setOriginalExpiryLots] = useState([]);
  const [editSaving,  setEditSaving]  = useState(false);
  const [editError,   setEditError]   = useState("");

  // ── SKU / Código interno automático ──────────────────────────────────
  // Empieza en "001" y sube según cuántos productos hay. Se calcula a
  // partir del SKU numérico más alto que ya exista (no solo products.length)
  // para no repetir un código si se borró algún producto de en medio —
  // ej. si el producto "005" se eliminó, el siguiente sigue siendo "00N+1"
  // según el más alto existente, nunca vuelve a ofrecer "005".
  // Si algún producto tiene un SKU con letras (ej. "EL-001", de una época
  // anterior), simplemente se ignora para este cálculo — solo cuentan los
  // SKU 100% numéricos.
  const nextSku = useMemo(() => {
    const maxExisting = products.reduce((max, p) => {
      const n = /^\d+$/.test(p.sku || "") ? parseInt(p.sku, 10) : 0;
      return n > max ? n : max;
    }, 0);
    const next = maxExisting + 1;
    // Ancho mínimo 3 dígitos ("001"..."999"); si ya hay más de 999
    // productos, crece a "1000" en vez de truncar.
    return String(next).padStart(3, "0");
  }, [products]);

  // Igual que nextSku, pero contando SOLO warehouseProducts — Almacén es un
  // catálogo independiente de Inventario, así que lleva su propia
  // numeración "001", "002"... sin importar cuántos productos de tienda
  // existan.
  const nextWhSku = useMemo(() => {
    const maxExisting = warehouseProducts.reduce((max, p) => {
      const n = /^\d+$/.test(p.sku || "") ? parseInt(p.sku, 10) : 0;
      return n > max ? n : max;
    }, 0);
    return String(maxExisting + 1).padStart(3, "0");
  }, [warehouseProducts]);

  // ── Importar Excel ────────────────────────────────────────────────────
  const [showImport, setShowImport] = useState(false);
  const [showImportWh, setShowImportWh] = useState(false);

  // Valida TODAS las filas leídas del Excel de una vez (no una por una),
  // porque necesita ver el conjunto completo para: continuar la numeración
  // automática de SKU sin repetir dentro del mismo archivo, y detectar SKUs
  // duplicados contra el inventario actual Y entre filas del propio Excel.
  function parseProductImportRows(rawRows) {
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
  async function importInventoryRow(values) {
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
  function parseWarehouseProductImportRows(rawRows) {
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
  async function importWarehouseRow(values) {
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

  const filtered = useMemo(() => products.filter(p => {
    const q = search.toLowerCase();    return (p.name?.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q) || p.barcode?.includes(q)) &&
      (statusFilter === "Todos" || p.status === statusFilter);
  }), [products, search, statusFilter]);

  const openEdit = (p, e) => {
    e.stopPropagation();
    const currentLots = (lotsByProduct[p.id] || []).map(l => ({ id: l.id, entryDate: l.entryDate || "", expiryDate: l.expiryDate || "", qty: l.qty ?? "" }));
    setEditForm({
      name: p.name || "",
      sku: p.sku || "",
      description: p.description || "",
      category: p.category || "",
      brand: p.brand || "",
      cost: p.cost ?? "",
      stock: p.stock ?? "",
      // stockByPresentation: igual que en "Nuevo Producto" — un campo por
      // presentación (ej. "3 Cajas" + "2 Packs") en vez de un solo número.
      // Arranca vacío SIEMPRE (no se puede reconstruir de qué presentación
      // viene el stock actual, solo se conoce el total en unidades base) —
      // si el Dueño no toca ningún campo, el stock queda igual que estaba
      // (ver handleEditSave); si llena alguno, la suma reemplaza al total.
      stockByPresentation: {},
      minStock: p.minStock ?? 4,
      unitType: p.unitType || "unidad",
      presentations: toEditablePresentations(p),
      expiryLots: currentLots,
    });
    // Copia aparte de "lo que había antes de abrir el editor" — para poder
    // detectar al Guardar qué lotes se borraron (ver syncExpiryLots).
    setOriginalExpiryLots(currentLots);
    setEditProd(p);
    setEditError("");
  };

  const handleAdjust = async () => {
    const multiplier = Number(adjustPresentation?.multiplier) || 1;
    const qty = Number(adjustQty) * multiplier;
    if (!adjustQty || qty <= 0) return;
    setAdjusting(true); setAdjustError("");
    try {
      await adjustProductStock(companyId, selectedProduct.id, { type: adjustType, qty, user: userName });
      setAdjustQty("");
    } catch (err) {
      setAdjustError(logAndGetErrorMessage(err, "Error al ajustar stock:"));
    }
    setAdjusting(false);
  };

  // Recibe el código detectado por la cámara (BarcodeScanner) y lo mete en
  // el campo de código de barras correspondiente. scannerTarget es:
  //   { form: "new"|"edit", index: i } → el código de barras de la
  //                                       presentación #i del formulario
  //                                       correspondiente (Unidad, Pack,
  //                                       Caja... cada una tiene el suyo).
  const newBarcodes  = useBarcodeAutofill({ form: newProd,  setForm: setNewProd,  autofill: true });
  const editBarcodes = useBarcodeAutofill({ form: editForm, setForm: setEditForm, autofill: false });
  const handleBarcodeScan = (code) => {
    if (scannerTarget === "whNew") {
      // Producto nuevo de Almacén: un solo código de barras por producto.
      setNewProd(p => ({ ...p, whBarcode: code }));
    } else if (scannerTarget && typeof scannerTarget === "object") {
      // Misma ruta que teclear/lector USB: valida duplicados entre presentaciones y, en "Nuevo
      // Producto" con el nombre vacío, autocompleta con Open Food Facts.
      const { form, index } = scannerTarget;
      (form === "edit" ? editBarcodes : newBarcodes).commit(index, code);
    }
    setScannerTarget(null);
  };

  const handleAddProduct = async () => {
    if (!newProd.name) return;
    if (newProd.destino === "almacen") {
      // ── Producto nuevo → SOLO Almacén (catálogo independiente) ────────
      // Jerarquía de 3 niveles: Caja → Packs → Unidades. El Dueño indica
      // cuántos Packs trae la Caja y cuántas Unidades trae cada Pack; el
      // total de unidades por caja (lo único que el resto del sistema
      // necesita, en pack_qty) se calcula acá — ver calcUnitsPerCase en
      // packaging.js.
      if (!canManageWarehouse) { setSaveError("No tienes permiso para gestionar Almacén."); return; }
      if (!newProd.whLocationId) { setSaveError("Selecciona la ubicación de almacén."); return; }
      const isWhPeso = newProd.whUnitType === "peso";
      if (!isWhPeso) {
        if (!newProd.whPackName.trim()) { setSaveError('Indica el nombre de la unidad de empaque (ej: "Caja").'); return; }
        if (newProd.whMode === "packs" && (!newProd.whPacksPerCase || Number(newProd.whPacksPerCase) <= 0)) { setSaveError("Indica cuántos Packs trae la Caja."); return; }
        if (!newProd.whUnitsPerPack || Number(newProd.whUnitsPerPack) <= 0) {
          setSaveError(newProd.whMode === "packs" ? "Indica cuántas Unidades trae cada Pack." : `Indica cuántas unidades trae cada ${newProd.whPackName || "Caja"}.`);
          return;
        }
        if (!newProd.whPackCount || Number(newProd.whPackCount) <= 0) { setSaveError("Indica la cantidad de empaques (stock inicial)."); return; }
      } else if (!newProd.whPackCount || Number(newProd.whPackCount) <= 0) {
        setSaveError("Indica la cantidad de Kg (stock inicial)."); return;
      }
      const whBarcode = String(newProd.whBarcode || "").trim();
      if (whBarcode && warehouseProducts.some(p => String(p.barcode || "").trim() === whBarcode)) {
        setSaveError(`El código de barras "${whBarcode}" ya está asignado a otro producto de Almacén.`);
        return;
      }
      setSaving(true); setSaveError("");
      try {
        // Por Peso: no hay jerarquía Caja→Packs→Unidades — 1 "Kg" es la
        // unidad base (packsPerCase=unitsPerPack=1), y whPackCount pasa a
        // ser directamente el total de Kg (con decimales).
        const packName = isWhPeso ? "Kg" : newProd.whPackName.trim();
        const packsPerCase = isWhPeso ? 1 : (newProd.whMode === "packs" ? Number(newProd.whPacksPerCase) : 1);
        const unitsPerPack = isWhPeso ? 1 : Number(newProd.whUnitsPerPack);
        const totalUnidadesPorCaja = isWhPeso ? 1 : calcUnitsPerCase(packsPerCase, unitsPerPack);
        const loc = locations.find(l => l.id === newProd.whLocationId);
        const newWhProductId = await addWarehouseProduct(companyId, {
          name: newProd.name,
          sku: newProd.sku || nextWhSku,
          barcode: whBarcode || generateBarcode(),
          description: newProd.description || "",
          category: newProd.category || null, brand: newProd.brand || null,
          packName,
          packQty: totalUnidadesPorCaja,
          // Desglose informativo — packQty (arriba) sigue siendo la única
          // cifra que usan las RPCs de almacén; esto es solo para poder
          // mostrar/editar "10 packs de 6 und" más adelante sin perder el
          // dato (ver 0019_product_presentations_and_case_breakdown.sql).
          packsPerCase, unitsPerPack,
          unitPrice: newProd.whUnitPrice ? Number(newProd.whUnitPrice) : null,
          unitType: newProd.whUnitType,
        });
        await Promise.all(
          newProd.expiryLots.filter(l => l.expiryDate).map(l => addExpiryLot(companyId, {
            catalog: "almacen", productId: newWhProductId,
            entryDate: l.entryDate || null, expiryDate: l.expiryDate,
            qty: l.qty !== "" && l.qty != null ? Number(l.qty) : null,
          }))
        );
        await addWarehouseMovement(companyId, {
          type: "entrada",
          productId: newWhProductId, productName: newProd.name, sku: newProd.sku || nextWhSku,
          qty: Number(newProd.whPackCount),
          toLocationId: newProd.whLocationId, toLocationName: loc?.name || "",
          reason: "Stock inicial",
          userName,
          packName, packQty: totalUnidadesPorCaja,
        });
        setShowNewProd(false);
        setNewProd(p => ({
          ...p, name: "", sku: nextWhSku, whBarcode: "", description: "", category: "", brand: "",
          whMode: "packs", whUnitType: "unidad", whPackName: "Caja", whPacksPerCase: "", whUnitsPerPack: "", whUnitPrice: "", whPackCount: "", whLocationId: "",
          expiryLots: [],
        }));
      } catch (err) {
        setSaveError(logAndGetErrorMessage(err, "Error al crear producto de almacén:"));
      }
      setSaving(false);
      return;
    }

    // ── Producto nuevo → SOLO Inventario (tienda) ───────────────────────
    if (!newProd.sku) return;
    // El stock siempre se guarda y se calcula en base a la unidad mínima
    // (multiplicador 1 = "Unidad") — nunca en unidades de una presentación
    // de empaque, sin importar cuántas presentaciones tenga el producto.
    const presentationsCheck = validatePresentations(newProd.presentations);
    if (!presentationsCheck.ok) { setSaveError(presentationsCheck.error); return; }
    setSaving(true); setSaveError("");
    try {
      const { price, barcode, packQty: derivedPackQty } = deriveLegacyFieldsFromPresentations(newProd.presentations);
      const packQty  = derivedPackQty || 0;
      // Stock inicial total en unidades base = suma de (cantidad ingresada ×
      // multiplicador) de CADA presentación con stock — ya no un solo campo
      // atado al primer "Pack" (ver el bloque "Stock" del JSX de arriba).
      const stock = newProd.presentations
        .filter(p => Number(p.multiplier) > 0)
        .reduce((sum, p) => sum + (Number(newProd.stockByPresentation[p.id]) || 0) * Number(p.multiplier), 0);
      const minStock = Number(newProd.minStock) || 0;
      const cost     = Number(newProd.cost) || 0;
      const sku = newProd.sku;
      const description = newProd.description || "";
      // BUG QUE ESTO CORRIGE: antes el stock inicial se guardaba directo en
      // el INSERT del producto — nunca generaba ninguna transacción, así
      // que aunque tuviera un costo (ej. "compré 1 unidad a S/3 antes de
      // tener el sistema"), ese costo NUNCA aparecía como "Egreso" en el
      // Historial general (que solo cuenta compras REGISTRADAS, no lo que
      // diga el campo "costo" de la ficha del producto). Ahora: el producto
      // se crea SIEMPRE con stock 0, y si trae stock inicial se aplica
      // aparte — como una "Compra" auditada (si tiene costo, para que sí
      // cuente como egreso real) o como un "Ajuste +" (si no tiene costo,
      // ej. una donación o un conteo inicial sin costo conocido).
      // Códigos de barras vacíos se autogeneran — uno por presentación que
      // lo necesite, nunca el mismo código repetido en dos presentaciones.
      const presentationsToSave = newProd.presentations.map(p => ({
        id: p.id, name: String(p.name).trim(), multiplier: Number(p.multiplier),
        price: Number(p.price), barcode: String(p.barcode || "").trim() || generateBarcode(),
      }));
      const basePresentation = presentationsToSave.find(p => p.multiplier === 1);

      const newProductId = await addProduct(companyId, {
        name: newProd.name,
        sku,
        description,
        category: newProd.category || null, brand: newProd.brand || null,
        price: price || 0,
        cost,
        stock: 0,
        minStock,
        packQty: packQty || null,
        barcode: barcode || basePresentation?.barcode || generateBarcode(),
        presentations: presentationsToSave,
        unitType: newProd.unitType,
        status: "Agotado",
      });
      await Promise.all(
        newProd.expiryLots.filter(l => l.expiryDate).map(l => addExpiryLot(companyId, {
          catalog: "inventario", productId: newProductId,
          entryDate: l.entryDate || null, expiryDate: l.expiryDate,
          qty: l.qty !== "" && l.qty != null ? Number(l.qty) : null,
        }))
      );

      if (stock > 0 && cost > 0) {
        await recordPurchase(companyId, {
          supplierId: "", supplierName: "",
          productId: newProductId, productName: newProd.name, sku,
          description,
          qty: stock, unitCost: cost, total: stock * cost,
          note: "Stock inicial al crear el producto", userName,
        });
      } else if (stock > 0) {
        await adjustProductStock(companyId, newProductId, { type: "add", qty: stock, user: userName });
      }

      setShowNewProd(false);
      setNewProd(p => ({ ...p, name: "", sku: nextSku, description: "", category: "", brand: "", cost: "", stock: "", stockByPresentation: {}, minStock: "4", unitType: "unidad", presentations: buildDefaultPresentations(), expiryLots: [] }));
    } catch (err) {
      setSaveError(logAndGetErrorMessage(err, "Error al crear producto:"));
    }
    setSaving(false);
  };

  const handleEditSave = async () => {
    if (!editProd || !editForm.name || !editForm.sku) return;
    const presentationsCheck = validatePresentations(editForm.presentations);
    if (!presentationsCheck.ok) { setEditError(presentationsCheck.error); return; }
    setEditSaving(true); setEditError("");
    try {
      const { price, barcode, packQty } = deriveLegacyFieldsFromPresentations(editForm.presentations);
      const cost = parseFloat(editForm.cost);
      // BUG QUE ESTO CORRIGE: parseInt() trunca decimales — un producto por
      // Peso (Kg) con stock "10.750" se guardaba como "10", perdiendo los
      // 750 gramos silenciosamente cada vez que se editaba. parseFloat()
      // respeta los decimales tanto para productos por Unidad (donde da
      // igual, ya que ahí siempre se ingresan enteros) como por Peso.
      //
      // stock — igual que en "Nuevo Producto": se arma sumando (cantidad ×
      // multiplicador) de cada presentación con un campo lleno en
      // stockByPresentation. Si el Dueño NO tocó ningún campo (todos vacíos,
      // el caso normal — solo está editando nombre/precio/etc.), el stock
      // se deja exactamente igual que antes, nunca se toca por accidente.
      const stockFieldsTouched = Object.values(editForm.stockByPresentation || {}).some(v => v !== "" && v != null);
      const stock = stockFieldsTouched
        ? editForm.presentations
            .filter(p => Number(p.multiplier) > 0)
            .reduce((sum, p) => sum + (Number(editForm.stockByPresentation[p.id]) || 0) * Number(p.multiplier), 0)
        : NaN; // NaN → "no tocar" (ver finalStock más abajo, mismo criterio que antes)
      const minStock = parseFloat(editForm.minStock);

      const finalStock = !isNaN(stock) ? stock : editProd.stock;
      const finalMinStock = !isNaN(minStock) ? minStock : editProd.minStock;
      // BUG QUE ESTO CORRIGE: antes "stock" se guardaba acá mismo, junto con
      // el resto de los campos, en un simple UPDATE — un cambio de stock
      // hecho desde Editar Producto no quedaba en ningún lado (ni quién lo
      // hizo, ni cuándo, ni aparecía en el Historial general), a diferencia
      // del botón dedicado "Ajustar stock +/-" que sí pasa por
      // adjustProductStock() y deja rastro en product_history. Ahora: el
      // resto de los campos se guarda acá como antes (con el status
      // calculado sobre el stock TODAVÍA sin cambiar), y si el stock
      // cambió, se aplica aparte más abajo con esa misma función auditada
      // — así cualquier corrección de stock, venga de donde venga, siempre
      // queda registrada igual.
      const statusBeforeStockChange = editProd.stock === 0 ? "Agotado" : editProd.stock <= finalMinStock ? "Stock Bajo" : "En Stock";

      const presentationsToSave = editForm.presentations.map(p => ({
        id: p.id, name: String(p.name).trim(), multiplier: Number(p.multiplier),
        price: Number(p.price), barcode: String(p.barcode || "").trim() || generateBarcode(),
      }));

      await updateProduct(companyId, editProd.id, {
        name: editForm.name,
        sku: editForm.sku,
        description: editForm.description || "",
        category: editForm.category || null,
        brand: editForm.brand || null,
        price: price || 0,
        cost: !isNaN(cost) ? cost : editProd.cost,
        minStock: finalMinStock,
        packQty: packQty || null,
        barcode: barcode || editProd.barcode || generateBarcode(),
        presentations: presentationsToSave,
        unitType: editForm.unitType || "unidad",
        status: statusBeforeStockChange,
      });
      await syncExpiryLots(companyId, "inventario", editProd.id, editForm.expiryLots, originalExpiryLots);

      // BUG QUE ESTO CORRIGE: con stock decimal (productos por Peso), restar
      // dos numeric(14,3) en JS puede arrastrar un residuo de coma flotante
      // minúsculo (ej. 10.1 - 10 = 0.0999999999999996) — sin un umbral, eso
      // disparaba un adjustProductStock() fantasma por una fracción de
      // gramo cada vez que se guardaba el formulario sin haber tocado el
      // stock. 0.0005 kg (medio gramo) es indetectable en la práctica pero
      // mayor a cualquier residuo de precisión de punto flotante posible acá.
      const stockDelta = finalStock - editProd.stock;
      if (Math.abs(stockDelta) > 0.0005) {
        await adjustProductStock(companyId, editProd.id, {
          type: stockDelta > 0 ? "add" : "remove",
          qty: Math.abs(stockDelta),
          user: userName,
        });
      }

      setEditProd(null);
    } catch (err) {
      setEditError(logAndGetErrorMessage(err, "Error al editar producto:"));
    }
    setEditSaving(false);
  };

  // HALLAZGO CORREGIDO: antes esto era un window.confirm() nativo + alert()
  // nativo en el catch. Ahora solo abre el ConfirmDialog (ver render más
  // abajo); confirmDeleteProduct() es la función que de verdad borra, y se
  // la pasamos como onConfirm — si tira, el propio ConfirmDialog muestra
  // err.message y queda abierto en vez de interrumpir con un alert().
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const handleDeleteProduct = () => {
    if (!selectedProduct) return;
    setConfirmDeleteOpen(true);
  };
  async function confirmDeleteProduct() {
    try {
      await deleteProduct(companyId, selectedProduct.id);
      setSelectedProdId(null);
    } catch (err) {
      throw new Error(logAndGetErrorMessage(err, "Error al eliminar producto:", "Hubo un error al eliminar el producto."));
    }
  }

  const stats = [
    { label: "Total Productos", value: products.length,                                      icon: <Box size={18} />,           color: "text-blue-400"    },
    { label: "En Stock",        value: products.filter(p => p.status === "En Stock").length,   icon: <CheckCircle size={18} />,   color: "text-emerald-400" },
    { label: "Stock Bajo",      value: products.filter(p => p.status === "Stock Bajo").length, icon: <AlertTriangle size={18} />, color: "text-amber-400"   },
    { label: "Agotados",        value: products.filter(p => p.status === "Agotado").length,    icon: <X size={18} />,             color: "text-red-400"     },
  ];

  return (
    <div className="space-y-5">
      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
        {stats.map((s, i) => (
          <div key={i} className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-3 sm:p-4 flex items-center gap-2 sm:gap-3">
            <span className={`${s.color} bg-slate-700/50 p-1.5 sm:p-2 rounded-lg flex-shrink-0`}>{s.icon}</span>
            <div className="min-w-0">
              <div className="text-xl sm:text-2xl font-bold text-white font-mono">{s.value}</div>
              <div className="text-xs text-slate-400 truncate">{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Controls */}
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-56">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={e => { setSearch(e.target.value); setPages(1); }} placeholder="Nombre, SKU o código de barras…"
            className="w-full pl-9 pr-4 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
        </div>
        <div className="flex gap-1 bg-slate-800 p-1 rounded-lg border border-slate-700">
          {["Todos", ...STOCK_STATUS].map(s => (
            <button key={s} onClick={() => { setStatusFilter(s); setPages(1); }}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${statusFilter === s ? "bg-amber-500 text-slate-900" : "text-slate-400 hover:text-slate-200"}`}>
              {s}
            </button>
          ))}
        </div>
        {canCreate && (
          <>
            <button onClick={() => setShowImport(true)}
              className="flex items-center gap-2 px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-semibold text-sm rounded-lg transition-colors">
              <FileSpreadsheet size={15} /> <span className="hidden sm:inline">Importar</span> Inventario
            </button>
            {canManageWarehouse && (
              <button onClick={() => setShowImportWh(true)}
                className="flex items-center gap-2 px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-semibold text-sm rounded-lg transition-colors">
                <FileSpreadsheet size={15} /> <span className="hidden sm:inline">Importar</span> Almacén
              </button>
            )}
            <button onClick={() => { setShowNewProd(true); setSaveError(""); newBarcodes.clearNotice(); setNewProd(p => ({ ...p, destino: "inventario", sku: nextSku })); }}
              className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-bold text-sm rounded-lg transition-colors">
              <Plus size={15} /> Producto
            </button>
          </>
        )}
      </div>

      {/* Table */}
      {loadingP ? <Spinner /> : (
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl overflow-hidden">
          {/* max-h + overflow-y-auto: con muchos productos la tabla scrollea
              adentro de su propio recuadro en vez de estirar toda la página
              (que se veía "amontonada" al mezclarse con el resto de la UI).
              El thead queda sticky arriba para no perder las columnas al
              bajar. */}
          <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-slate-800">
                <tr className="border-b border-slate-700/80">
                  <th className="text-left py-3 px-4 text-xs text-slate-400 uppercase tracking-wider">SKU</th>
                  <th className="text-left py-3 px-4 text-xs text-slate-400 uppercase tracking-wider">Producto</th>
                  <th className="text-left py-3 px-4 text-xs text-slate-400 uppercase tracking-wider hidden md:table-cell">Empaque</th>
                  <th className="text-right py-3 px-4 text-xs text-slate-400 uppercase tracking-wider">Stock</th>
                  <th className="text-right py-3 px-4 text-xs text-slate-400 uppercase tracking-wider hidden sm:table-cell">Precio</th>
                  <th className="text-center py-3 px-4 text-xs text-slate-400 uppercase tracking-wider">Estado</th>
                  <th className="py-3 px-4 text-xs text-slate-400 uppercase tracking-wider"></th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, pages * ROWS_PER_PAGE).map((p, idx) => {
                  const expirySummary = getExpirySummary(lotsByProduct[p.id]);
                  return (
                  <tr key={p.id} onClick={() => { setSelectedProdId(p.id); setAdjustError(""); setAdjustQty(""); }}
                    className={`border-b border-slate-700/30 cursor-pointer hover:bg-slate-700/40 transition-colors group ${idx % 2 === 0 ? "" : "bg-slate-800/20"}`}>
                    <td className="py-3 px-4 font-mono text-xs text-slate-400">{p.sku}</td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-lg bg-slate-700 flex items-center justify-center flex-shrink-0"><Package size={13} className="text-slate-400" /></div>
                        <div className="min-w-0">
                          <span className="block text-slate-200 font-medium group-hover:text-amber-400 transition-colors truncate">{p.name}</span>
                          {getExpiryLabel(expirySummary) && (
                            <span className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold border mt-0.5 ${getExpiryBadgeClass(expirySummary.status)}`}>
                              {getExpiryLabel(expirySummary)}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 hidden md:table-cell text-xs text-slate-400">{p.packQty ? `${p.packQty} und/empaque` : "—"}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold">
                      <span className={p.stock === 0 ? "text-red-400" : p.stock <= p.minStock ? "text-amber-400" : "text-emerald-400"}>{p.stock}{p.unitType === "peso" ? " kg" : ""}</span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-300 hidden sm:table-cell">{formatMoney(p.price, currencySymbol)}</td>
                    <td className="py-3 px-4 text-center"><StatusBadge status={p.status} /></td>
                    <td className="py-3 px-4 text-center">
                      {canEdit && (
                        <button onClick={e => openEdit(p, e)} aria-label="Editar producto"
                          className="p-1.5 text-slate-500 hover:text-amber-400 hover:bg-slate-700 rounded-lg transition-colors">
                          <Edit3 size={13} />
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })}
                {filtered.length === 0 && <tr><td colSpan={7} className="text-center py-12 text-slate-500">No se encontraron productos</td></tr>}
              </tbody>
            </table>
            {filtered.length > pages * ROWS_PER_PAGE && (
              <div className="p-3 text-center border-t border-slate-700/40">
                <button onClick={() => setPages(n => n + 1)}
                  className="text-xs text-amber-400 hover:text-amber-300 font-medium">
                  Mostrar más ({filtered.length - pages * ROWS_PER_PAGE} restantes)
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Slide-over detalle ── */}
      {selectedProduct && (
        <div className="fixed inset-0 z-50 flex">
          <div className="hidden sm:block flex-1 bg-black/50 backdrop-blur-sm" onClick={() => setSelectedProdId(null)} />
          <div className="w-full sm:max-w-md bg-slate-900 border-l border-slate-700 flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-700">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-mono text-amber-400">{selectedProduct.sku}</p>
                <h3 className="text-base sm:text-lg font-bold text-white truncate">{selectedProduct.name}</h3>
              </div>
              <button onClick={() => setSelectedProdId(null)} aria-label="Cerrar" className="ml-3 p-2 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition-colors flex-shrink-0"><X size={18} /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 sm:space-y-5">
              {/* Barcode */}
              {selectedProduct.barcode && (
                <div>
                  <p className="text-xs text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5"><ScanBarcode size={11} className="text-amber-400" />Código de Barras</p>
                  <BarcodeDisplay value={selectedProduct.barcode} showDownload productName={selectedProduct.name} />
                </div>
              )}
              {/* Descripción */}
              {selectedProduct.description && (
                <div className="bg-slate-800/60 rounded-lg p-3 border border-slate-700/50">
                  <p className="text-xs text-slate-400 mb-1">Descripción</p>
                  <p className="text-sm text-slate-300 whitespace-pre-wrap">{selectedProduct.description}</p>
                </div>
              )}
              {/* Info grid */}
              <div className="grid grid-cols-2 gap-3">
                {[
                  { label: "Stock Actual",  value: selectedProduct.unitType === "peso" ? `${selectedProduct.stock} kg` : selectedProduct.stock, mono: true,  color: selectedProduct.stock === 0 ? "text-red-400" : selectedProduct.stock <= selectedProduct.minStock ? "text-amber-400" : "text-emerald-400" },
                  { label: "Stock Mínimo",  value: selectedProduct.unitType === "peso" ? `${selectedProduct.minStock} kg` : selectedProduct.minStock, mono: true,  color: "text-slate-300" },
                  { label: "Costo de Venta", value: `${formatMoney(selectedProduct.price, currencySymbol)}`, mono: true, color: "text-slate-300" },
                  ...(canViewFinance ? [{ label: selectedProduct.unitType === "peso" ? "Costo promedio (por Kg)" : "Costo promedio", value: `${formatMoney(selectedProduct.cost, currencySymbol)}`, mono: true, color: "text-slate-300" }] : []),
                ].map((item, i) => (
                  <div key={i} className="bg-slate-800/60 rounded-lg p-3 border border-slate-700/50">
                    <p className="text-xs text-slate-400 mb-1">{item.label}</p>
                    <p className={`font-semibold ${item.mono ? "font-mono" : ""} ${item.color}`}>{item.value}</p>
                  </div>
                ))}
              </div>

              {/* Lotes de compra (costo por ingreso y remanente) — solo con permiso de finanzas */}
              {canViewFinance && (
                <div>
                  <p className="text-xs text-slate-400 mb-1.5">Lotes de compra <span className="text-slate-600">· el costo mostrado es el promedio de lo que queda en stock</span></p>
                  <CostLotsList companyId={companyId} catalog="inventario" productId={selectedProduct.id}
                    refreshKey={selectedProduct.stock} unitLabel={selectedProduct.unitType === "peso" ? "kg" : "und"} currencySymbol={currencySymbol} />
                </div>
              )}

              {/* Presentaciones de venta */}
              {(() => {
                const presentations = getSellablePresentations(selectedProduct);
                if (presentations.length <= 1) return null;
                return (
                  <div>
                    <p className="text-xs text-slate-400 uppercase tracking-wider mb-2">Presentaciones de venta</p>
                    <div className="space-y-1.5">
                      {presentations.map(pres => (
                        <div key={pres.id} className="flex items-center justify-between bg-slate-800/60 rounded-lg p-2.5 border border-slate-700/50">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-200">{pres.name}</p>
                            <p className="text-[11px] text-slate-500 font-mono">{pres.multiplier} und/{pres.name.toLowerCase()} {pres.barcode ? `· ${pres.barcode}` : ""}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-bold font-mono text-amber-400">{formatMoney(pres.price, currencySymbol)}</p>
                            <p className="text-[10px] text-slate-500 font-mono">
                              ≈ {selectedProduct.unitType === "peso"
                                ? (Number(selectedProduct.stock || 0) / (Number(pres.multiplier) || 1)).toFixed(3)
                                : Math.floor((selectedProduct.stock || 0) / (Number(pres.multiplier) || 1))} disp.
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Lotes de caducidad — 0, 1 o varios (ver 0023_product_expiry_lots.sql) */}
              {selectedExpiryLots.length > 0 && (
                <div>
                  <p className="text-xs text-slate-400 uppercase tracking-wider mb-2">Fechas de caducidad</p>
                  <div className="space-y-1.5">
                    {[...selectedExpiryLots].sort((a, b) => new Date(`${a.expiryDate}T12:00:00`) - new Date(`${b.expiryDate}T12:00:00`)).map(lot => {
                      const st = getExpirySummary([lot]);
                      return (
                        <div key={lot.id} className="flex items-center justify-between bg-slate-800/60 rounded-lg p-2.5 border border-slate-700/50">
                          <div className="min-w-0">
                            <p className="text-sm font-mono text-slate-200">{new Date(`${lot.expiryDate}T12:00:00`).toLocaleDateString("es-PE")}</p>
                            {lot.entryDate && <p className="text-[11px] text-slate-500 font-mono">Entrada: {new Date(`${lot.entryDate}T12:00:00`).toLocaleDateString("es-PE")}</p>}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {lot.qty != null && lot.qty !== "" && <span className="text-[11px] text-slate-400 font-mono">{lot.qty}{selectedProduct.unitType === "peso" ? " kg" : " und"}</span>}
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getExpiryBadgeClass(st.status)}`}>
                              {getExpiryLabel(st)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50 flex items-center gap-2 flex-wrap">
                <StatusBadge status={selectedProduct.status} />
                {getExpiryLabel(selectedExpirySummary) && (
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getExpiryBadgeClass(selectedExpirySummary.status)}`}>
                    {getExpiryLabel(selectedExpirySummary)}
                  </span>
                )}
              </div>

              {/* Ajustar Stock */}
              {canEdit && (
                <div className="bg-slate-800/60 rounded-xl border border-slate-700/50 p-4">
                  <h4 className="text-sm font-semibold text-white mb-3 flex items-center gap-2"><Zap size={14} className="text-amber-400" />Ajustar Stock</h4>
                  <div className="flex gap-2 mb-3">
                    {[{ t: "add", l: "Entrada", icon: <ArrowUpCircle size={13} />, cls: "bg-emerald-500/20 border-emerald-500/50 text-emerald-400" }, { t: "remove", l: "Salida", icon: <ArrowDownCircle size={13} />, cls: "bg-red-500/20 border-red-500/50 text-red-400" }].map(b => (
                      <button key={b.t} onClick={() => setAdjustType(b.t)}
                        className={`flex-1 py-2 text-xs rounded-lg border flex items-center justify-center gap-1.5 transition-colors ${adjustType === b.t ? b.cls : "border-slate-600 text-slate-400 hover:border-slate-500"}`}>
                        {b.icon}{b.l}
                      </button>
                    ))}
                  </div>
                  {adjustPresentations.length > 1 && (
                    <div className="mb-3">
                      <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5">Contar en</p>
                      <div className="flex flex-wrap gap-1.5">
                        {adjustPresentations.map(pres => (
                          <button key={pres.id} type="button" onClick={() => setAdjustPresentationId(pres.id)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                              adjustPresentation?.id === pres.id
                                ? "bg-amber-500 border-amber-500 text-slate-900"
                                : "bg-slate-700/60 border-slate-600 text-slate-300 hover:border-slate-500"
                            }`}>
                            {pres.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {Number(adjustPresentation?.multiplier) > 1 && (
                    <p className="text-[11px] text-amber-400/80 mb-2">📦 Ingresa cuántos "{adjustPresentation.name}" ({adjustPresentation.multiplier} {selectedProduct.unitType === "peso" ? "kg" : "und"} c/u); el stock se despacha automáticamente {selectedProduct.unitType === "peso" ? "en Kg" : "en unidades"}.</p>
                  )}
                  <div className="flex gap-2">
                    <input type="number" value={adjustQty} onChange={e => setAdjustQty(e.target.value)} min="0" step={selectedProduct.unitType === "peso" ? "0.001" : "1"}
                      placeholder={Number(adjustPresentation?.multiplier) > 1 ? `Cantidad de "${adjustPresentation.name}"` : selectedProduct.unitType === "peso" ? "Cantidad (kg)" : "Cantidad (unidades)"}
                      className="flex-1 px-3 py-2 bg-slate-700 border border-slate-600 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                    <button onClick={handleAdjust} disabled={adjusting}
                      className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 font-semibold text-sm rounded-lg transition-colors flex items-center gap-1">
                      {adjusting && <Loader2 size={13} className="animate-spin" />}Aplicar
                    </button>
                  </div>
                  {Number(adjustPresentation?.multiplier) > 1 && Number(adjustQty) > 0 && (
                    <p className="text-[11px] text-slate-500 mt-1.5">= {Number(adjustQty) * Number(adjustPresentation.multiplier)} {selectedProduct.unitType === "peso" ? "kg" : "unidades"} en total</p>
                  )}
                  {adjustError && <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-lg mt-2">{adjustError}</p>}
                </div>
              )}

              {/* Historial */}
              <div>
                <h4 className="text-sm font-semibold text-white mb-3 flex items-center gap-2"><History size={14} className="text-amber-400" />Historial</h4>
                <div className="space-y-2">
                  {loadingProductHistory ? <Spinner /> : (<>
                    {productHistory.map((h, i) => {
                      const isIncrease = h.action?.includes("Compra") || h.action?.includes("Recibido") || h.action?.includes("+");
                      return (
                      <div key={h.id || i} className="flex items-center gap-3 p-3 bg-slate-800/40 rounded-lg border border-slate-700/30">
                        <div className={`p-1.5 rounded-lg ${isIncrease ? "bg-emerald-500/20 text-emerald-400" : "bg-red-500/20 text-red-400"}`}>
                          {isIncrease ? <ArrowUpCircle size={13} /> : <ArrowDownCircle size={13} />}
                        </div>
                        <div className="flex-1">
                          <p className="text-xs font-medium text-slate-300">
                            {h.action} <span className={`font-mono font-bold ${isIncrease ? "text-emerald-400" : "text-red-400"}`}>{isIncrease ? "+" : "-"}{h.qty}</span>
                          </p>
                          <p className="text-xs text-slate-500">{h.date} · {h.user}</p>
                        </div>
                      </div>
                      );
                    })}
                    {productHistory.length === 0 && <p className="text-xs text-slate-600 text-center py-4">Sin historial</p>}
                  </>)}
                </div>
              </div>

              {/* Zona de Peligro */}
              {canDelete && (
                <div className="bg-red-500/10 rounded-xl border border-red-500/20 p-4 mt-5">
                  <h4 className="text-sm font-semibold text-red-400 mb-2 flex items-center gap-2"><AlertTriangle size={14} />Zona de Peligro</h4>
                  <button
                    onClick={handleDeleteProduct}
                    className="w-full text-center py-2 bg-red-500/20 hover:bg-red-500/40 text-red-400 text-xs font-bold rounded-lg transition-colors"
                  >
                    Eliminar Producto Permanentemente
                  </button>
                </div>
              )}

            </div>
          </div>
        </div>
      )}

      {/* ── Modal: Nuevo Producto ── */}
      {showNewProd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowNewProd(false)} />
          <div className="relative z-10 w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-5 border-b border-slate-700">
              <h3 className="font-bold text-white flex items-center gap-2"><Plus size={16} className="text-amber-400" />Nuevo Producto</h3>
              <button onClick={() => setShowNewProd(false)} aria-label="Cerrar" className="p-2 hover:bg-slate-800 rounded-lg text-slate-400"><X size={18} /></button>
            </div>
            <div className="p-5 overflow-y-auto max-h-[70vh] space-y-4">
              {/* Destino — Inventario y Almacén son catálogos totalmente
                  independientes: elegir uno NO crea nada en el otro, cada
                  uno con su propia numeración de código. */}
              <div>
                <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">Destino</p>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => { setNewProd(p => ({ ...p, destino: "inventario", sku: nextSku })); setSaveError(""); }}
                    className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold border transition-colors ${
                      newProd.destino === "inventario"
                        ? "bg-amber-500 border-amber-500 text-slate-900"
                        : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"
                    }`}>
                    📋 Inventario
                  </button>
                  <button type="button" disabled={!canManageWarehouse}
                    onClick={() => { setNewProd(p => ({ ...p, destino: "almacen", sku: nextWhSku })); setSaveError(""); }}
                    title={!canManageWarehouse ? "No tienes permiso para gestionar Almacén" : undefined}
                    className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      newProd.destino === "almacen"
                        ? "bg-amber-500 border-amber-500 text-slate-900"
                        : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"
                    }`}>
                    📦 Almacén
                  </button>
                </div>
              </div>

              {newProd.destino === "inventario" ? (
                <>
                  {/* Identificación */}
                  <div>
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">Identificación</p>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">Nombre del producto *</label>
                        <input type="text" value={newProd.name} onChange={e => setNewProd(p => ({ ...p, name: e.target.value }))} placeholder="Ej: Galleta de chocolate 100g"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">Código * <span className="text-slate-500 normal-case font-normal">(autogenerado, editable)</span></label>
                        <input type="text" value={newProd.sku} onChange={e => setNewProd(p => ({ ...p, sku: e.target.value }))} placeholder="Ej: EL-001"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">Descripción</label>
                        <p className="text-[10px] text-slate-500 mb-1">Se muestra al vender y en el comprobante</p>
                        <textarea value={newProd.description} onChange={e => setNewProd(p => ({ ...p, description: e.target.value }))} placeholder="Ej: oreo 100g free" rows={2}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors resize-none" />
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Categoría <span className="text-slate-500 normal-case font-normal">(opcional)</span></label>
                        <input type="text" value={newProd.category} onChange={e => setNewProd(p => ({ ...p, category: e.target.value }))} placeholder="Ej: Bebidas"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Marca <span className="text-slate-500 normal-case font-normal">(opcional)</span></label>
                        <input type="text" value={newProd.brand} onChange={e => setNewProd(p => ({ ...p, brand: e.target.value }))} placeholder="Ej: Coca-Cola"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                    </div>
                  </div>

                  {/* ¿Cómo se vende? — "peso" es para productos a granel que
                      se pesan en una balanza (azúcar, arroz...): el stock,
                      el multiplicador de las presentaciones y la cantidad
                      vendida pasan a admitir decimales (ej. 0.750 kg) en
                      vez de forzar números enteros. Al cambiar de modo se
                      renombra la presentación base (Unidad ↔ Kg) — pero
                      solo si el usuario no la había renombrado ya a algo
                      propio, para no pisarle un nombre que puso a mano. */}
                  <div>
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">¿Cómo se vende?</p>
                    <div className="grid grid-cols-2 gap-2">
                      {[{ v: "unidad", l: "Por Unidad" }, { v: "peso", l: "Por Peso (Kg)" }].map(opt => (
                        <button key={opt.v} type="button"
                          onClick={() => setNewProd(p => {
                            if (p.unitType === opt.v) return p;
                            const isDefaultBaseName = n => ["", "Unidad", "Kg"].includes(String(n).trim());
                            const presentations = p.presentations.map(pres =>
                              pres.isBase && isDefaultBaseName(pres.name) ? { ...pres, name: opt.v === "peso" ? "Kg" : "Unidad" } : pres
                            );
                            return { ...p, unitType: opt.v, presentations };
                          })}
                          className={`py-2 rounded-lg text-xs font-semibold border transition-colors ${
                            newProd.unitType === opt.v ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"
                          }`}>
                          {opt.l}
                        </button>
                      ))}
                    </div>
                    {newProd.unitType === "peso" && (
                      <p className="text-[10px] text-slate-500 mt-1.5">El stock y las cantidades se manejan en Kilogramos, con hasta 3 decimales (ej. 0.250 kg).</p>
                    )}
                  </div>

                  {/* Presentaciones de venta — "Unidad"/"Kg" (base,
                      multiplicador fijo en 1) es la única obligatoria; el
                      resto (ej. "Pack", "Caja", "Bolsa 5kg") se agrega a
                      mano con el botón "+ Agregar" de abajo, solo si el
                      producto realmente se vende así — todas descuentan del
                      MISMO stock base (ver validatePresentations /
                      deriveLegacyFieldsFromPresentations en packaging.js). */}
                  <PresentationsEditor
                    presentations={newProd.presentations}
                    onChange={(presentations) => setNewProd(p => ({ ...p, presentations }))}
                    currencySymbol={currencySymbol}
                    onScanRequest={(index) => setScannerTarget({ form: "new", index })}
                    onBarcodeCommit={newBarcodes.commit} barcodeNotice={newBarcodes.notice}
                    cost={canViewFinance ? Number(newProd.cost) || 0 : undefined}
                    unitType={newProd.unitType}
                  />

                  {/* Costo — solo quien ve finanzas; el precio de venta ya
                      se definió arriba, por presentación. */}
                  {canViewFinance && (() => {
                    const basePrice = Number(newProd.presentations.find(p => p.isBase)?.price) || 0;
                    const cost = Number(newProd.cost) || 0;
                    const profit = basePrice > 0 && cost > 0 ? calcProfit(basePrice, cost) : 0;
                    const margin = basePrice > 0 && cost > 0 ? calcMarginPercent(basePrice, cost) : 0;
                    return (
                      <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-4 space-y-3">
                        <p className="text-[10px] text-slate-500 uppercase tracking-wider">Costo</p>
                        <div>
                          <label className="text-xs font-semibold text-sky-400 mb-0.5 block">Costo de Compra ({currencySymbol})</label>
                          <p className="text-[10px] text-slate-500 mb-1.5">{newProd.unitType === "peso" ? "Lo que paga al proveedor, por Kg (el mismo costo con el que se compra al por mayor, ej. el precio del saco ÷ sus Kg)" : "Lo que paga al proveedor, por unidad"}</p>
                          <input type="number" min="0" step="0.01" value={newProd.cost} onChange={e => setNewProd(p => ({ ...p, cost: e.target.value }))} placeholder="0.00"
                            className="w-full px-3 py-2 bg-slate-900 border border-sky-500/30 rounded-lg text-sm text-sky-300 font-mono placeholder-slate-600 focus:outline-none focus:border-sky-500 transition-colors" />
                        </div>
                        {/* Margen calculado en tiempo real sobre el precio de "Unidad"/"Kg" (ver src/utils/finance.js) */}
                        {basePrice > 0 && cost > 0 && (
                          <div className={`flex items-center justify-between px-3 py-2 rounded-lg border text-xs ${margin >= 0 ? "bg-amber-500/10 border-amber-500/30" : "bg-red-500/10 border-red-500/30"}`}>
                            <span className="text-slate-400">{newProd.unitType === "peso" ? "Ganancia por Kg" : "Ganancia por unidad"}</span>
                            <div className="text-right">
                              <span className={`font-mono font-bold ${margin >= 0 ? "text-amber-400" : "text-red-400"}`}>{formatMoney(profit, currencySymbol)}</span>
                              <span className={`ml-2 ${margin >= 0 ? "text-amber-400" : "text-red-400"}`}>({margin.toFixed(1)}% margen)</span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Stock — un campo POR CADA presentación de venta (Unidad
                      + cada Pack/Caja agregada), porque en la práctica el
                      stock inicial casi nunca llega en una sola presentación
                      (ej. 5 cajas cerradas + 3 packs sueltos + 10 unidades
                      sueltas). Cada fila se convierte a la unidad base con su
                      propio multiplicador y se SUMAN todas — esa suma es el
                      único número que el resto del sistema necesita (ver
                      totalBaseStock más abajo y handleAddProduct). */}
                  {(() => {
                    const stockRows = newProd.presentations
                      .filter(p => Number(p.multiplier) > 0)
                      .sort((a, b) => Number(a.multiplier) - Number(b.multiplier));
                    const unitLabel = newProd.unitType === "peso" ? "kg" : "unidades";
                    const totalBaseStock = stockRows.reduce(
                      (sum, p) => sum + (Number(newProd.stockByPresentation[p.id]) || 0) * Number(p.multiplier),
                      0
                    );
                    return (
                      <div>
                        <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">Stock</p>
                        {stockRows.length > 1 && (
                          <p className="text-[11px] text-amber-400/80 mb-2">📦 Ingresa cuánto tienes de cada presentación — se suman y convierten {newProd.unitType === "peso" ? "a Kg" : "a unidades"} automáticamente.</p>
                        )}
                        <div className="grid grid-cols-2 gap-3">
                          {stockRows.map(p => (
                            <div key={p.id}>
                              <label className="text-xs text-slate-400 mb-1 block">
                                {p.isBase ? (newProd.unitType === "peso" ? "Stock inicial (kg)" : "Stock inicial (unidades)") : `Stock inicial (${p.name || "Pack"})`}
                              </label>
                              {!p.isBase && (
                                <p className="text-[10px] text-slate-500 mb-1">{Number(p.multiplier)} {unitLabel} c/u</p>
                              )}
                              <input
                                type="number" min="0" step={newProd.unitType === "peso" ? "0.001" : "1"}
                                value={newProd.stockByPresentation[p.id] ?? ""}
                                onChange={e => setNewProd(prod => ({
                                  ...prod,
                                  stockByPresentation: { ...prod.stockByPresentation, [p.id]: e.target.value },
                                }))}
                                placeholder="0"
                                className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                              {!p.isBase && Number(newProd.stockByPresentation[p.id]) > 0 && (
                                <p className="text-[10px] text-slate-500 mt-1">= {Number(newProd.stockByPresentation[p.id]) * Number(p.multiplier)} {unitLabel}</p>
                              )}
                            </div>
                          ))}
                          <div>
                            <label className="text-xs text-slate-400 mb-1 block">Stock mínimo{newProd.unitType === "peso" ? " (kg)" : ""}</label>
                            <p className="text-[10px] text-slate-500 mb-1">Alerta cuando baje de aquí</p>
                            <input type="number" min="0" step={newProd.unitType === "peso" ? "0.001" : "1"} value={newProd.minStock} onChange={e => setNewProd(p => ({ ...p, minStock: e.target.value }))} placeholder="0"
                              className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                          </div>
                        </div>
                        {stockRows.length > 1 && totalBaseStock > 0 && (
                          <p className="text-[11px] text-slate-500 mt-2">Total: <span className="text-slate-300 font-mono">{totalBaseStock}</span> {unitLabel}</p>
                        )}
                      </div>
                    );
                  })()}

                  <ExpiryLotsEditor
                    lots={newProd.expiryLots}
                    onChange={lots => setNewProd(p => ({ ...p, expiryLots: lots }))}
                    qtyLabel={newProd.unitType === "peso" ? "Kg" : "Unidades"}
                  />
                </>
              ) : (
                <>
                  {/* Producto de ALMACÉN — catálogo independiente: solo
                      identificador de empaque, precio por empaque,
                      descripción, código de barras y ubicación. Sin precio de
                      venta/costo por unidad (eso es propio de tienda). */}
                  {locations.length === 0 ? (
                    <p className="text-xs text-amber-400/90 bg-amber-500/10 border border-amber-500/30 px-3 py-2 rounded-lg">
                      Todavía no tienes ninguna ubicación creada en Almacén → Mapa. Crea una primero para poder registrar productos ahí.
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">Nombre del producto *</label>
                        <input type="text" value={newProd.name} onChange={e => setNewProd(p => ({ ...p, name: e.target.value }))} placeholder="Ej: Galleta de chocolate 100g"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Código <span className="text-slate-500 normal-case font-normal">(autogenerado, editable)</span></label>
                        <input type="text" value={newProd.sku} onChange={e => setNewProd(p => ({ ...p, sku: e.target.value }))} placeholder="Ej: 001"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Categoría <span className="text-slate-500 normal-case font-normal">(opcional)</span></label>
                        <input type="text" value={newProd.category} onChange={e => setNewProd(p => ({ ...p, category: e.target.value }))} placeholder="Ej: Bebidas"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Marca <span className="text-slate-500 normal-case font-normal">(opcional)</span></label>
                        <input type="text" value={newProd.brand} onChange={e => setNewProd(p => ({ ...p, brand: e.target.value }))} placeholder="Ej: Coca-Cola"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      {/* Código de barras del producto de Almacén — se escribe,
                          se escanea con la cámara, o con un lector USB/Bluetooth
                          (que "teclea" el código en este mismo campo). Vacío =
                          se genera uno automático al guardar. */}
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">Código de barras <span className="text-slate-500 normal-case font-normal">(escanea o déjalo vacío para generarlo)</span></label>
                        <div className="flex gap-2">
                          <input type="text" value={newProd.whBarcode}
                            onChange={e => setNewProd(p => ({ ...p, whBarcode: e.target.value }))}
                            onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }}
                            placeholder="Auto"
                            className="w-full min-w-0 px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 font-mono placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                          <button type="button" onClick={() => setScannerTarget("whNew")} title="Escanear con la cámara" aria-label="Escanear código de barras"
                            className="shrink-0 px-3 py-2 bg-slate-700 hover:bg-slate-600 border border-slate-600 text-slate-300 rounded-lg transition-colors">
                            <ScanBarcode size={15} />
                          </button>
                        </div>
                      </div>
                      {/* ¿Cómo se vende? — "peso" es para granel que se pesa
                          en una balanza (arroz, azúcar a granel...): no
                          tiene sentido la jerarquía Caja→Packs→Unidades, así
                          que se simplifica a un solo número en Kg. */}
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">¿Cómo se vende?</label>
                        <div className="grid grid-cols-2 gap-2">
                          {[{ v: "unidad", l: "Por Cajas/Packs" }, { v: "peso", l: "Por Peso (Kg)" }].map(opt => (
                            <button key={opt.v} type="button"
                              onClick={() => setNewProd(p => ({ ...p, whUnitType: opt.v, ...(opt.v === "peso" ? { whPackName: "Kg" } : {}) }))}
                              className={`py-2 rounded-lg text-xs font-semibold border transition-colors ${
                                newProd.whUnitType === opt.v ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"
                              }`}>
                              {opt.l}
                            </button>
                          ))}
                        </div>
                      </div>
                      {newProd.whUnitType === "peso" ? (
                        <>
                          <div>
                            <label className="text-xs text-slate-400 mb-1 block">Precio por Kg ({currencySymbol})</label>
                            <input type="number" min="0" step="0.01" value={newProd.whUnitPrice} onChange={e => setNewProd(p => ({ ...p, whUnitPrice: e.target.value }))} placeholder="0.00"
                              className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 font-mono placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                          </div>
                          <div>
                            <label className="text-xs text-slate-400 mb-1 block">Cantidad de Kg *</label>
                            <p className="text-[10px] text-slate-500 mb-1">Stock inicial — admite decimales</p>
                            <input type="number" min="0.001" step="0.001" value={newProd.whPackCount} onChange={e => setNewProd(p => ({ ...p, whPackCount: e.target.value }))} placeholder="Ej: 50.500"
                              className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                          </div>
                        </>
                      ) : (
                      <>
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">Nombre de unidad mayorista *</label>
                        <input value={newProd.whPackName} onChange={e => setNewProd(p => ({ ...p, whPackName: e.target.value }))} placeholder="Ej: Caja"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      {/* Modo: algunas cajas vienen con packs intermedios
                          (ej. 10 packs de 6 galletas), otras traen las
                          unidades sueltas directo (ej. 24 botellas) — el
                          Dueño elige cuál es su caso, no hace falta
                          "inventar" un pack de 1 unidad para poder guardar. */}
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">¿Cómo vienen las unidades adentro de la {newProd.whPackName || "Caja"}?</label>
                        <div className="grid grid-cols-2 gap-2">
                          <button type="button"
                            onClick={() => setNewProd(p => ({ ...p, whMode: "packs" }))}
                            className={`py-2 rounded-lg text-xs font-semibold border transition-colors ${
                              newProd.whMode === "packs" ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"
                            }`}>
                            Con Packs adentro
                          </button>
                          <button type="button"
                            onClick={() => setNewProd(p => ({ ...p, whMode: "unidades" }))}
                            className={`py-2 rounded-lg text-xs font-semibold border transition-colors ${
                              newProd.whMode === "unidades" ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"
                            }`}>
                            Solo Unidades sueltas
                          </button>
                        </div>
                      </div>
                      {/* Jerarquía de 3 niveles: Caja → Packs → Unidades. Se
                          piden por separado (en vez de un solo multiplicador)
                          para poder mostrar/editar el desglose real más
                          adelante — el total (lo único que necesita el resto
                          del sistema) se calcula acá mismo, en vivo. */}
                      {newProd.whMode === "packs" ? (
                        <>
                          <div>
                            <label className="text-xs text-slate-400 mb-1 block">¿Cuántos Packs trae la {newProd.whPackName || "Caja"}? *</label>
                            <input type="number" min="1" value={newProd.whPacksPerCase} onChange={e => setNewProd(p => ({ ...p, whPacksPerCase: e.target.value }))} placeholder="Ej: 10"
                              className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                          </div>
                          <div>
                            <label className="text-xs text-slate-400 mb-1 block">¿Cuántas Unidades trae cada Pack? *</label>
                            <input type="number" min="1" value={newProd.whUnitsPerPack} onChange={e => setNewProd(p => ({ ...p, whUnitsPerPack: e.target.value }))} placeholder="Ej: 6"
                              className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                          </div>
                        </>
                      ) : (
                        <div className="col-span-2">
                          <label className="text-xs text-slate-400 mb-1 block">¿Cuántas Unidades trae la {newProd.whPackName || "Caja"}? *</label>
                          <input type="number" min="1" value={newProd.whUnitsPerPack} onChange={e => setNewProd(p => ({ ...p, whUnitsPerPack: e.target.value }))} placeholder="Ej: 24"
                            className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                        </div>
                      )}
                      {newProd.whMode === "packs" && Number(newProd.whPacksPerCase) > 0 && Number(newProd.whUnitsPerPack) > 0 && (
                        <div className="col-span-2 px-3 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-300">
                          📦 1 {newProd.whPackName || "Caja"} = {newProd.whPacksPerCase} packs × {newProd.whUnitsPerPack} und = <strong>{calcUnitsPerCase(newProd.whPacksPerCase, newProd.whUnitsPerPack)} unidades</strong>
                        </div>
                      )}
                      {newProd.whMode === "unidades" && Number(newProd.whUnitsPerPack) > 0 && (
                        <div className="col-span-2 px-3 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-300">
                          📦 1 {newProd.whPackName || "Caja"} = <strong>{newProd.whUnitsPerPack} unidades</strong>
                        </div>
                      )}
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Precio de cada {newProd.whPackName || "Caja"} ({currencySymbol})</label>
                        <input type="number" min="0" step="0.01" value={newProd.whUnitPrice} onChange={e => setNewProd(p => ({ ...p, whUnitPrice: e.target.value }))} placeholder="0.00"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 font-mono placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Cantidad de {newProd.whPackName || "Caja"}s *</label>
                        <p className="text-[10px] text-slate-500 mb-1">Stock inicial</p>
                        <input type="number" min="1" value={newProd.whPackCount} onChange={e => setNewProd(p => ({ ...p, whPackCount: e.target.value }))} placeholder="Ej: 5"
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                      </>
                      )}
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">Descripción</label>
                        <p className="text-[10px] text-slate-500 mb-1">Se muestra en Compra/Venta a Proveedor y en el comprobante</p>
                        <textarea value={newProd.description} onChange={e => setNewProd(p => ({ ...p, description: e.target.value }))} placeholder="Ej: Presentación de 500ml, vidrio retornable…" rows={2}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors resize-none" />
                      </div>
                      <div className="col-span-2">
                        <ExpiryLotsEditor
                          lots={newProd.expiryLots}
                          onChange={lots => setNewProd(p => ({ ...p, expiryLots: lots }))}
                          qtyLabel={newProd.whUnitType === "peso" ? "Kg" : "Unidades"}
                        />
                      </div>
                      <div className="col-span-2">
                        <label className="text-xs text-slate-400 mb-1 block">Ubicación *</label>
                        <select value={newProd.whLocationId} onChange={e => setNewProd(p => ({ ...p, whLocationId: e.target.value }))}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors">
                          <option value="">Selecciona…</option>
                          {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </select>
                      </div>
                    </div>
                  )}
                </>
              )}

              {saveError && <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-lg mt-3">{saveError}</p>}
              <div className="flex gap-3 mt-5">
                <button onClick={() => setShowNewProd(false)} className="flex-1 py-2.5 border border-slate-600 text-slate-400 rounded-xl text-sm hover:border-slate-500 transition-colors">Cancelar</button>
                <button onClick={handleAddProduct}
                  disabled={saving || !newProd.name || (newProd.destino === "inventario" ? !newProd.sku : locations.length === 0)}
                  className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-xl text-sm transition-colors flex items-center justify-center gap-2">
                  {saving && <Loader2 size={14} className="animate-spin" />}Guardar Producto
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal: Editar Producto ── */}
      {editProd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setEditProd(null)} />
          <div className="relative z-10 w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-5 border-b border-slate-700">
              <div>
                <h3 className="font-bold text-white flex items-center gap-2"><Edit3 size={16} className="text-amber-400" />Editar Producto</h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5">{editProd.sku}</p>
              </div>
              <button onClick={() => setEditProd(null)} aria-label="Cerrar" className="p-2 hover:bg-slate-800 rounded-lg text-slate-400"><X size={18} /></button>
            </div>
            <div className="p-5 overflow-y-auto max-h-[70vh] space-y-4">
              {/* Identificación */}
              <div>
                <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">Identificación</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <label className="text-xs text-slate-400 mb-1 block">Nombre del producto *</label>
                    <input type="text" value={editForm.name} onChange={e => setEditForm(p => ({ ...p, name: e.target.value }))}
                      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                  </div>
                  <div className="col-span-2">
                    <label className="text-xs text-slate-400 mb-1 block">SKU *</label>
                    <input type="text" value={editForm.sku} onChange={e => setEditForm(p => ({ ...p, sku: e.target.value }))}
                      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                  </div>
                  <div className="col-span-2">
                    <label className="text-xs text-slate-400 mb-1 block">Descripción</label>
                    <p className="text-[10px] text-slate-500 mb-1">Se muestra al vender y en el comprobante</p>
                    <textarea value={editForm.description} onChange={e => setEditForm(p => ({ ...p, description: e.target.value }))} placeholder="Ej: Talla M, color azul, incluye garantía de 6 meses…" rows={2}
                      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors resize-none" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 mb-1 block">Categoría <span className="text-slate-500 normal-case font-normal">(opcional)</span></label>
                    <input type="text" value={editForm.category} onChange={e => setEditForm(p => ({ ...p, category: e.target.value }))} placeholder="Ej: Bebidas"
                      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 mb-1 block">Marca <span className="text-slate-500 normal-case font-normal">(opcional)</span></label>
                    <input type="text" value={editForm.brand} onChange={e => setEditForm(p => ({ ...p, brand: e.target.value }))} placeholder="Ej: Coca-Cola"
                      className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors" />
                  </div>
                </div>
              </div>

              {/* ¿Cómo se vende? — mismo criterio que "Nuevo Producto"; al
                  cambiar de modo se renombra la presentación base (Unidad ↔
                  Kg), salvo que el usuario ya le haya puesto un nombre
                  propio. */}
              <div>
                <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">¿Cómo se vende?</p>
                <div className="grid grid-cols-2 gap-2">
                  {[{ v: "unidad", l: "Por Unidad" }, { v: "peso", l: "Por Peso (Kg)" }].map(opt => (
                    <button key={opt.v} type="button"
                      onClick={() => setEditForm(p => {
                        if (p.unitType === opt.v) return p;
                        const isDefaultBaseName = n => ["", "Unidad", "Kg"].includes(String(n).trim());
                        const presentations = (p.presentations || []).map(pres =>
                          pres.isBase && isDefaultBaseName(pres.name) ? { ...pres, name: opt.v === "peso" ? "Kg" : "Unidad" } : pres
                        );
                        return { ...p, unitType: opt.v, presentations };
                      })}
                      className={`py-2 rounded-lg text-xs font-semibold border transition-colors ${
                        editForm.unitType === opt.v ? "bg-amber-500 border-amber-500 text-slate-900" : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"
                      }`}>
                      {opt.l}
                    </button>
                  ))}
                </div>
              </div>

              {/* Presentaciones de venta — mismo componente que "Nuevo
                  Producto"; a diferencia de esa, acá SÍ se puede quitar la
                  presentación de empaque si el producto dejó de venderse
                  así (solo "Unidad"/"Kg", la base, queda protegida). */}
              <PresentationsEditor
                presentations={editForm.presentations || []}
                onChange={(presentations) => setEditForm(p => ({ ...p, presentations }))}
                currencySymbol={currencySymbol}
                onScanRequest={(index) => setScannerTarget({ form: "edit", index })}
                onBarcodeCommit={editBarcodes.commit} barcodeNotice={editBarcodes.notice}
                cost={canViewFinance ? Number(editForm.cost) || 0 : undefined}
                unitType={editForm.unitType}
              />

              {/* Costo — el precio de venta ya se define arriba, por presentación. */}
              {canViewFinance && (() => {
                const basePrice = Number((editForm.presentations || []).find(p => p.isBase)?.price) || 0;
                const cost = Number(editForm.cost) || 0;
                const profit = basePrice > 0 && cost > 0 ? calcProfit(basePrice, cost) : 0;
                const margin = basePrice > 0 && cost > 0 ? calcMarginPercent(basePrice, cost) : 0;
                return (
                  <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-4 space-y-3">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider">Costo</p>
                    <div>
                      <label className="text-xs font-semibold text-sky-400 mb-0.5 block">Costo de Compra ({currencySymbol})</label>
                      <p className="text-[10px] text-slate-500 mb-1.5">{editForm.unitType === "peso" ? "Lo que paga al proveedor, por Kg" : "Lo que paga al proveedor, por unidad"}</p>
                      <input type="number" min="0" step="0.01" value={editForm.cost} onChange={e => setEditForm(p => ({ ...p, cost: e.target.value }))}
                        className="w-full px-3 py-2 bg-slate-900 border border-sky-500/30 rounded-lg text-sm text-sky-300 font-mono focus:outline-none focus:border-sky-500 transition-colors" />
                    </div>
                    {basePrice > 0 && cost > 0 && (
                      <div className={`flex items-center justify-between px-3 py-2 rounded-lg border text-xs ${margin >= 0 ? "bg-amber-500/10 border-amber-500/30" : "bg-red-500/10 border-red-500/30"}`}>
                        <span className="text-slate-400">{editForm.unitType === "peso" ? "Ganancia por Kg" : "Ganancia por unidad"}</span>
                        <div className="text-right">
                          <span className={`font-mono font-bold ${margin >= 0 ? "text-amber-400" : "text-red-400"}`}>{formatMoney(profit, currencySymbol)}</span>
                          <span className={`ml-2 ${margin >= 0 ? "text-amber-400" : "text-red-400"}`}>({margin.toFixed(1)}% margen)</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Stock — igual que en "Nuevo Producto": un campo por cada
                  presentación (ej. "Cajas" + "Packs" + "Unidades sueltas")
                  en vez de un solo número. No se puede repartir el stock
                  ACTUAL en presentaciones (solo se guarda el total en
                  unidades base), así que estos campos arrancan vacíos y
                  representan "cuánto quiero AGREGAR/AJUSTAR expresado en
                  cada presentación" — si se deja todo vacío, el stock no se
                  toca (ver stockFieldsTouched en handleEditSave); si se
                  llena alguno, la suma reemplaza el total actual. */}
              {(() => {
                const stockRows = (editForm.presentations || [])
                  .filter(p => Number(p.multiplier) > 0)
                  .sort((a, b) => Number(a.multiplier) - Number(b.multiplier));
                const unitLabel = editForm.unitType === "peso" ? "kg" : "unidades";
                const anyTouched = Object.values(editForm.stockByPresentation || {}).some(v => v !== "" && v != null);
                const newTotal = stockRows.reduce(
                  (sum, p) => sum + (Number((editForm.stockByPresentation || {})[p.id]) || 0) * Number(p.multiplier),
                  0
                );
                return (
                  <div>
                    <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">Stock</p>
                    <p className="text-[11px] text-slate-500 mb-2">
                      Stock actual: <span className="text-slate-300 font-mono">{editProd?.stock ?? 0}</span> {unitLabel}
                      {stockRows.length > 1 ? " — ingresa el nuevo total repartido por presentación (deja todo vacío para no tocarlo)." : " — deja el campo vacío para no tocarlo."}
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      {stockRows.map(p => (
                        <div key={p.id}>
                          <label className="text-xs text-slate-400 mb-1 block">
                            {p.isBase ? `Stock nuevo (${unitLabel})` : `Stock nuevo (${p.name || "Pack"})`}
                          </label>
                          {!p.isBase && (
                            <p className="text-[10px] text-slate-500 mb-1">{Number(p.multiplier)} {unitLabel} c/u</p>
                          )}
                          <input
                            type="number" min="0" step={editForm.unitType === "peso" ? "0.001" : "1"}
                            value={(editForm.stockByPresentation || {})[p.id] ?? ""}
                            onChange={e => setEditForm(prod => ({
                              ...prod,
                              stockByPresentation: { ...(prod.stockByPresentation || {}), [p.id]: e.target.value },
                            }))}
                            placeholder="—"
                            className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                          {!p.isBase && Number((editForm.stockByPresentation || {})[p.id]) > 0 && (
                            <p className="text-[10px] text-slate-500 mt-1">= {Number((editForm.stockByPresentation || {})[p.id]) * Number(p.multiplier)} {unitLabel}</p>
                          )}
                        </div>
                      ))}
                      <div>
                        <label className="text-xs text-slate-400 mb-1 block">Stock mínimo{editForm.unitType === "peso" ? " (kg)" : ""}</label>
                        <p className="text-[10px] text-slate-500 mb-1">Alerta cuando baje de aquí</p>
                        <input type="number" min="0" step={editForm.unitType === "peso" ? "0.001" : "1"} value={editForm.minStock} onChange={e => setEditForm(p => ({ ...p, minStock: e.target.value }))}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500 transition-colors" />
                      </div>
                    </div>
                    {anyTouched && (
                      <p className="text-[11px] text-amber-400/80 mt-2">📦 Nuevo total: <span className="font-mono">{newTotal}</span> {unitLabel} (antes: {editProd?.stock ?? 0})</p>
                    )}
                  </div>
                );
              })()}

              <ExpiryLotsEditor
                lots={editForm.expiryLots || []}
                onChange={lots => setEditForm(p => ({ ...p, expiryLots: lots }))}
                qtyLabel={editForm.unitType === "peso" ? "Kg" : "Unidades"}
              />

              {editError && <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-lg mt-3">{editError}</p>}
              <div className="flex gap-3 mt-5">
                <button onClick={() => setEditProd(null)} className="flex-1 py-2.5 border border-slate-600 text-slate-400 rounded-xl text-sm hover:border-slate-500 transition-colors">Cancelar</button>
                <button onClick={handleEditSave} disabled={!editForm.name || !editForm.sku || editSaving}
                  className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-xl text-sm transition-colors flex items-center justify-center gap-2">
                  {editSaving && <Loader2 size={14} className="animate-spin" />}<Save size={14} />Guardar Cambios
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ImportExcelModal
        open={showImport}
        onClose={() => setShowImport(false)}
        title="Importar productos a Inventario desde Excel"
        templateFilename="Invenxio_Plantilla_Productos"
        templateHeaders={PRODUCT_IMPORT_HEADERS}
        templateExample={PRODUCT_IMPORT_EXAMPLE}
        parseRows={parseProductImportRows}
        onImportRow={importInventoryRow}
        itemNoun="productos"
      />

      {canManageWarehouse && (
        <ImportExcelModal
          open={showImportWh}
          onClose={() => setShowImportWh(false)}
          title="Importar productos a Almacén desde Excel"
          templateFilename="Invenxio_Plantilla_Almacen"
          templateHeaders={WAREHOUSE_IMPORT_HEADERS}
          templateExample={WAREHOUSE_IMPORT_EXAMPLE}
          parseRows={parseWarehouseProductImportRows}
          onImportRow={importWarehouseRow}
          itemNoun="productos de almacén"
        />
      )}

      {scannerTarget && (
        <BarcodeScanner onDetected={handleBarcodeScan} onClose={() => setScannerTarget(null)} />
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Eliminar producto"
        message={`¿Estás seguro de que quieres eliminar "${selectedProduct?.name}"? Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={confirmDeleteProduct}
        onClose={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
};


export default InventoryModule;
