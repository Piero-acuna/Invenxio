-- ═══════════════════════════════════════════════════════════════════════════
-- 0036_product_sales_ranking.sql
--
-- Ranking de productos vendidos FILTRABLE POR FECHA para el Dashboard
-- ("Más vendidos / Menos vendidos"). La función anterior
-- (dashboard_transactions_summary → topProductsAgg) sigue igual y solo
-- devuelve el histórico completo; esta recibe un rango [p_from, p_to]
-- (ambos opcionales, inclusivos; NULL = sin límite por ese lado).
--
-- SECURITY INVOKER (por defecto): corre con los permisos de quien llama, así
-- que RLS de `transactions` sigue decidiendo qué filas se ven (policy
-- transactions_select: registrar_ventas / registrar_compras / ver_metricas).
-- Idempotente.
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.product_sales_ranking(
  p_company uuid,
  p_from    date default null,
  p_to      date default null
)
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(row_to_json(a) order by a.qty desc, a.name), '[]'::jsonb)
  from (
    select coalesce(nullif(sku, ''), product) as key,
           max(product)                       as name,
           max(nullif(sku, ''))               as sku,
           sum(qty)                           as qty,
           sum(total)                         as total
    from public.transactions
    where company_id = p_company
      and type = 'venta'
      and (p_from is null or date >= p_from)
      and (p_to   is null or date <= p_to)
    group by coalesce(nullif(sku, ''), product)
  ) a;
$$;

revoke all on function public.product_sales_ranking(uuid, date, date) from public, anon;
grant execute on function public.product_sales_ranking(uuid, date, date) to authenticated;
