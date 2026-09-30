-- ─────────────────────────────────────────────────────────────────────────────
-- 0025_add_brand_and_warehouse_category.sql
--
-- Clasificación de productos por Categoría y Marca, NUNCA obligatoria (igual
-- que "category" en products desde 0001_schema.sql, que hasta ahora existía
-- en la base y en la importación por Excel pero no se podía ver ni editar a
-- mano — ver InventoryModule.jsx / ProductosTab.jsx):
--
--  · products (Inventario) ya tenía `category` — acá solo se le agrega `brand`.
--  · warehouse_products (Almacén) no tenía ninguna de las dos — se agregan
--    ambas, para que Inventario y Almacén queden simétricos.
--
-- Ambas columnas quedan `text` nullable, sin default obligatorio: un
-- producto sin categoría/marca sigue siendo perfectamente válido.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.products
  add column if not exists brand text;

alter table public.warehouse_products
  add column if not exists category text,
  add column if not exists brand    text;
