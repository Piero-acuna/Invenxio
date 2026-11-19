-- ─────────────────────────────────────────────────────────────────────────────
-- 0047_warehouse_products_barcode.sql
-- Almacén → Nuevo producto fallaba con "Could not find the 'barcode' column of
-- 'warehouse_products' in the schema cache": la pantalla ya guardaba el código de barras
-- pero la columna nunca se creó (products.barcode sí existe desde 0005). Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.warehouse_products add column if not exists barcode text;
comment on column public.warehouse_products.barcode is 'Código de barras del producto de almacén (EAN/UPC generado o ingresado a mano).';
create unique index if not exists warehouse_products_company_barcode_uniq
  on public.warehouse_products (company_id, barcode) where barcode is not null and barcode <> '';
notify pgrst, 'reload schema';
