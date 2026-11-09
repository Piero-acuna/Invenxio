-- ─────────────────────────────────────────────────────────────────────────────
-- 0039_composite_indexes_lists.sql
-- El frontend lista products / suppliers / warehouse_products por empresa
-- ordenados por nombre. Un índice (company_id, name) sirve el filtro y el orden
-- a la vez y deja redundante al índice de solo company_id. Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
create index if not exists products_company_name_idx           on public.products           (company_id, name);
create index if not exists suppliers_company_name_idx          on public.suppliers          (company_id, name);
create index if not exists warehouse_products_company_name_idx on public.warehouse_products (company_id, name);

drop index if exists public.products_company_id_idx;
drop index if exists public.suppliers_company_id_idx;
drop index if exists public.warehouse_products_company_id_idx;
