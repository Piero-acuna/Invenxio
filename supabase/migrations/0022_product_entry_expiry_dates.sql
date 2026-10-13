-- ═══════════════════════════════════════════════════════════════════════════
-- 0022_product_entry_expiry_dates.sql
--
-- RECONSTRUIDA: el archivo original se perdió del repo. Su contenido se
-- dedujo de 0023_product_expiry_lots.sql, que dice textualmente:
--   "Reemplaza el enfoque de una fecha de entrada / una fecha de caducidad
--    POR PRODUCTO (0022_product_entry_expiry_dates.sql) por una lista de
--    LOTES... Las columnas entry_date/expiry_date agregadas en 0022 se dejan
--    tal cual — el código de la app ya no las lee ni las escribe."
--
-- Es 100 % idempotente (add column if not exists): si 0022 ya está aplicada en
-- producción, esta migración no cambia nada.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.products
  add column if not exists entry_date  date,
  add column if not exists expiry_date date;

alter table public.warehouse_products
  add column if not exists entry_date  date,
  add column if not exists expiry_date date;

comment on column public.products.entry_date  is 'OBSOLETA desde 0023 (usar product_expiry_lots). Se conserva por si tenía datos.';
comment on column public.products.expiry_date is 'OBSOLETA desde 0023 (usar product_expiry_lots). Se conserva por si tenía datos.';
comment on column public.warehouse_products.entry_date  is 'OBSOLETA desde 0023 (usar product_expiry_lots). Se conserva por si tenía datos.';
comment on column public.warehouse_products.expiry_date is 'OBSOLETA desde 0023 (usar product_expiry_lots). Se conserva por si tenía datos.';
