# Migraciones

- La cadena `0001…0038` aplicada en una Postgres vacía reproduce el esquema de producción (mismas 22 tablas y funciones; verificado el 2026-11-08).
- Producción las tiene registradas con otros nombres/consolidadas (`0035_advisor_hardening`, `0036_record_sale_validate_cart` solo existen allí). Para una base NUEVA usa esta cadena; en producción solo aplica migraciones con número mayor a 0038.
- Se eliminó el diseño alterno de presentaciones (`0019_kits_bulk_presentations`, `0020_backfill_default_presentations`: tablas `sales`, `sale_items`, `product_presentations`, `record_sale_v2`). Nunca se aplicó en producción y la app no lo usa.
- `0037` incluye `create_company(text,text,text,text)` como envoltorio de compatibilidad; bórralo cuando el frontend nuevo esté desplegado.
- Para probar en local: `tests/sql/run.sh`.

## 0040 / 0041 (revisión de la base real)
- `0040_sync_with_live.sql`: iguala la cadena con producción (record_sale validado, `products_stock_nonneg`, search_path en 2 funciones, permisos de 2 funciones de trigger). Producción ya lo tenía: no hace falta aplicarlo allí (es idempotente si se aplica).
- `0041_create_company_friendly_duplicate.sql`: mensaje claro si la cuenta ya tiene empresa. Aplicada en producción.

## 0042 (facturación electrónica SUNAT)
- `0042_einvoice_sunat.sql`: `einvoice_settings` (token del proveedor, solo backend), `einvoice_counters`, `electronic_documents` y `next_einvoice_number()` (solo service_role). Aplicada en producción.

## 0043 (emisor propio SUNAT)
- `0043_einvoice_direct_sunat.sql`: proveedor `sunat`, credenciales cifradas (`sol_*`, `cert_*`), y `provider/xml_signed/cdr_xml` en `electronic_documents`. Aplicada en producción.
- **0044_einvoice_notes_voids** — electronic_documents admite tipo 07/08/RA/RC y estado `voided`; columnas ref_document_id, ref_number, reason_code, reason, ticket. Aplicada en vivo.
- **0045_einvoice_audit_fixes** — índice sobre ref_document_id (reemplaza el parcial de 0044), índice único que impide dos bajas/resúmenes abiertos del mismo comprobante, columnas generadas has_xml/has_cdr. Aplicada en vivo.
- **0046_restore_touch_company_activity** — devuelve EXECUTE a `authenticated` en touch_company_activity() (0038 lo había quitado y el latido de actividad del navegador daba 403). Aplicada en vivo.
- **0047_warehouse_products_barcode** — agrega warehouse_products.barcode (+ índice único por empresa) que la pantalla de Almacén ya usaba. Aplicada en vivo.


## 0048_purchase_lots_cost.sql
Costo por lote/ingreso en compras a proveedor. Nueva tabla `purchase_lots` (RLS: select con `ver_metricas_financieras` o `registrar_compras`; escritura solo vía RPC). `record_purchase` y `record_warehouse_purchase` (firma anterior eliminada) reciben `p_new_price` opcional (exige `editar_productos` / `gestionar_almacen`), registran el lote con el costo anterior como base de la alerta y dejan `cost` como **costo promedio ponderado** del stock. Ya no se crean productos duplicados "Nombre (S/ x)". Aplicada en vivo.

## 0049_purchase_lots_remaining.sql
`purchase_lots.remaining_qty` + triggers que recalculan, ante CUALQUIER cambio de stock (venta, ajuste, salida/transferencia de almacén, venta a proveedor, compra…), el remanente FIFO de cada lote y `cost` = promedio ponderado del stock realmente disponible (stock sin lote se valoriza al costo previo al primer lote; sin stock se conserva el último costo). `products.cost` y `warehouse_products.cost` pasan a numeric(14,4). Aplicada en vivo.

## 0050_send_to_store_inherit_cost.sql
`send_warehouse_to_inventory` (misma firma) calcula el costo FIFO del lote de almacén que se consume (`_warehouse_consume_cost`: primero stock sin lote, luego el lote más antiguo con remanente), lo divide entre las unidades por empaque y crea un lote de Tienda (`purchase_lots`, catalog 'inventario', proveedor "Transferencia desde Almacén"); el costo promedio de la tienda se recalcula solo (0049). El historial del producto anota el costo heredado. Aplicada en vivo.

## 0051_signup_phone.sql
`users.phone` / `companies.phone` (celular peruano de 9 dígitos, check de formato). `create_company(p_company_name, p_owner_name, p_phone default null)` guarda el celular en usuario y empresa (firma anterior eliminada; la de 4 parámetros sigue delegando). `_normalize_pe_phone()` acepta +51/espacios/guiones. `set_my_phone(p_phone)`: cada usuario agrega/cambia/borra su celular desde "Mis Datos". Aplicada en vivo.
