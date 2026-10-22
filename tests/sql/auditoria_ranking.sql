\pset tuples_only on
\set A '\'aaaaaaaa-0000-0000-0000-000000000001\''
\set B '\'bbbbbbbb-0000-0000-0000-000000000003\''
\set E '\'eeeeeeee-0000-0000-0000-000000000002\''
\echo '--- aplicar 0036 (y de nuevo: idempotente)'
\i /tmp/pgwork/mig/0036_product_sales_ranking.sql
\i /tmp/pgwork/mig/0036_product_sales_ranking.sql
-- ventas: A (3 productos en 3 fechas) y B (1 venta, no debe filtrarse a A)
insert into public.transactions(company_id,type,date,product,sku,qty,total) values
 ('aaaaaaaa-0000-0000-0000-000000000001','venta','2026-10-01','Volt Maca','V1',10,50),
 ('aaaaaaaa-0000-0000-0000-000000000001','venta','2026-10-15','Volt Maca','V1',14,70),
 ('aaaaaaaa-0000-0000-0000-000000000001','venta','2026-10-15','Tuco Sibarita','T1',12,36),
 ('aaaaaaaa-0000-0000-0000-000000000001','venta','2026-10-22','Yogurt','Y1',2,8),
 ('aaaaaaaa-0000-0000-0000-000000000001','venta','2026-10-22','Sin sku prod',NULL,3,9),
 ('aaaaaaaa-0000-0000-0000-000000000001','compra','2026-10-22','Volt Maca','V1',99,99),
 ('bbbbbbbb-0000-0000-0000-000000000003','venta','2026-10-22','Ajeno','X1',500,500);
\echo '--- Todo (A): esperado Volt Maca 24, Tuco 12, "Sin sku prod" 3, Yogurt 2; sin compras ni empresa B'
select t_val(:A, $$select string_agg(x->>'name'||'='||(x->>'qty'), ', ' order by ord) from jsonb_array_elements(public.product_sales_ranking('aaaaaaaa-0000-0000-0000-000000000001')) with ordinality as t(x,ord)$$);
\echo '--- Solo 2026-10-22: esperado Sin sku prod 3, Yogurt 2'
select t_val(:A, $$select string_agg(x->>'name'||'='||(x->>'qty'), ', ' order by ord) from jsonb_array_elements(public.product_sales_ranking('aaaaaaaa-0000-0000-0000-000000000001','2026-10-22','2026-10-22')) with ordinality as t(x,ord)$$);
\echo '--- 10-10 a 10-16 (inclusivo): esperado Volt Maca 14, Tuco 12'
select t_val(:A, $$select string_agg(x->>'name'||'='||(x->>'qty')||'/'||(x->>'total'), ', ' order by ord) from jsonb_array_elements(public.product_sales_ranking('aaaaaaaa-0000-0000-0000-000000000001','2026-10-10','2026-10-16')) with ordinality as t(x,ord)$$);
\echo '--- solo desde (>=10-15): Volt 14, Tuco 12, Yogurt 2, Sin sku 3'
select t_val(:A, $$select count(*)::text from jsonb_array_elements(public.product_sales_ranking('aaaaaaaa-0000-0000-0000-000000000001','2026-10-15',NULL))$$);
\echo '--- rango sin ventas => []'
select t_val(:A, $$select public.product_sales_ranking('aaaaaaaa-0000-0000-0000-000000000001','2020-01-01','2020-01-02')::text$$);
\echo '--- aislamiento: A pidiendo datos de la empresa B => []; B ve lo suyo'
select t_val(:A, $$select public.product_sales_ranking('bbbbbbbb-0000-0000-0000-000000000003')::text$$);
select t_val(:B, $$select (public.product_sales_ranking('bbbbbbbb-0000-0000-0000-000000000003')->0->>'qty')$$);
\echo '--- anon sin permiso de ejecución'
select has_function_privilege('anon','public.product_sales_ranking(uuid,date,date)','execute') as anon_puede, has_function_privilege('authenticated','public.product_sales_ranking(uuid,date,date)','execute') as auth_puede;
\echo '--- edición rápida (updateProduct): dueño puede; empleado con editar_productos puede; sin permiso NO; precio+presentaciones'
update public.products set presentations='[{"id":"p1","name":"Unidad","multiplier":1,"price":2,"barcode":"B1"},{"id":"p2","name":"Pack","multiplier":6,"price":10,"barcode":"B2"}]'::jsonb where id='11111111-1111-1111-1111-111111111111';
select t_try(:A, $$update public.products set name='Galleta Premium', category='Snacks', brand='Field', price=2.5, min_stock=8, presentations='[{"id":"p1","name":"Unidad","multiplier":1,"price":2.5,"barcode":"B1"},{"id":"p2","name":"Pack","multiplier":6,"price":10,"barcode":"B2"}]'::jsonb where id='11111111-1111-1111-1111-111111111111' and company_id='aaaaaaaa-0000-0000-0000-000000000001'$$);
select name||' | '||price||' | min '||min_stock||' | status '||status from public.products where id='11111111-1111-1111-1111-111111111111';
update public.users set permissions = permissions - 'editar_productos' where id='eeeeeeee-0000-0000-0000-000000000002';
select t_try(:E, $$update public.products set name='HACK' where id='11111111-1111-1111-1111-111111111111'$$);
select name from public.products where id='11111111-1111-1111-1111-111111111111';
