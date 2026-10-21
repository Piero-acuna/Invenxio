\set A '\'aaaaaaaa-0000-0000-0000-000000000001\''
\set B '\'bbbbbbbb-0000-0000-0000-000000000003\''
\set E '\'eeeeeeee-0000-0000-0000-000000000002\''
\set CA '\'aaaaaaaa-0000-0000-0000-000000000001\''
\pset tuples_only on
\echo '--- 1. columna e índice'
select column_name||' '||data_type from information_schema.columns where table_name='warehouse_products' and column_name='barcode';
select indexdef from pg_indexes where indexname='warehouse_products_barcode_idx';
\echo '--- 2. owner A inserta producto de almacén CON barcode (payload real de addWarehouseProduct)'
select t_try(:A, $$insert into public.warehouse_products(company_id,name,sku,barcode,description,category,brand,pack_name,pack_qty,packs_per_case,units_per_pack,unit_price,unit_type) values ('aaaaaaaa-0000-0000-0000-000000000001','Coca Cola 500ml','001','7750182000011','','Bebidas','Coca-Cola','Caja',24,1,24,50,'unidad')$$);
\echo '--- 3. mismo barcode, misma empresa => debe RECHAZAR'
select t_try(:A, $$insert into public.warehouse_products(company_id,name,sku,barcode,pack_name,pack_qty) values ('aaaaaaaa-0000-0000-0000-000000000001','Otro','002','7750182000011','Caja',12)$$);
\echo '--- 4. mismo barcode, OTRA empresa (B) => debe PERMITIR'
select t_try(:B, $$insert into public.warehouse_products(company_id,name,sku,barcode,pack_name,pack_qty) values ('bbbbbbbb-0000-0000-0000-000000000003','Coca B','001','7750182000011','Caja',24)$$);
\echo '--- 5. varios sin código (NULL y vacío) => debe PERMITIR'
select t_try(:A, $$insert into public.warehouse_products(company_id,name,sku,barcode,pack_name,pack_qty) values ('aaaaaaaa-0000-0000-0000-000000000001','SinCod1','003',NULL,'Caja',12),('aaaaaaaa-0000-0000-0000-000000000001','SinCod2','004','','Caja',12),('aaaaaaaa-0000-0000-0000-000000000001','SinCod3','005','','Caja',12)$$);
\echo '--- 6. editar barcode (updateWarehouseProduct) a uno libre => OK; a uno duplicado => RECHAZAR'
select t_try(:A, $$update public.warehouse_products set barcode='INV000000123' where company_id='aaaaaaaa-0000-0000-0000-000000000001' and sku='003'$$);
select t_try(:A, $$update public.warehouse_products set barcode='7750182000011' where company_id='aaaaaaaa-0000-0000-0000-000000000001' and sku='004'$$);
\echo '--- 7. aislamiento RLS: A no ve productos de B; empleado sin gestionar_almacen no inserta'
select t_val(:A, $$select count(*) from public.warehouse_products where company_id='bbbbbbbb-0000-0000-0000-000000000003'$$);
select t_try(:E, $$insert into public.warehouse_products(company_id,name,sku,barcode,pack_name,pack_qty) values ('aaaaaaaa-0000-0000-0000-000000000001','Hack','999','HACK1','Caja',1)$$);
\echo '--- 8. búsqueda por barcode exacto (lo que hace MovimientoTab)'
select t_val(:A, $$select name from public.warehouse_products where barcode='7750182000011'$$);
\echo '--- 9. flujo completo: ubicación + entrada de stock + traslado + borrar producto (RPCs)'
select t_try(:A, $$insert into public.warehouse_locations(id,company_id,name) values ('cccccccc-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000001','Zona A'),('cccccccc-0000-0000-0000-00000000000b','aaaaaaaa-0000-0000-0000-000000000001','Zona B')$$);
select t_val(:A, $$select public.add_warehouse_movement('aaaaaaaa-0000-0000-0000-000000000001','entrada',(select id from public.warehouse_products where sku='001' and company_id='aaaaaaaa-0000-0000-0000-000000000001'),'Coca Cola 500ml','001',5,NULL,NULL,'cccccccc-0000-0000-0000-00000000000a','Zona A','Stock inicial','Dueño A','Caja',24,NULL,current_date,'10:00')::text$$);
select t_val(:A, $$select public.add_warehouse_movement('aaaaaaaa-0000-0000-0000-000000000001','traslado',(select id from public.warehouse_products where sku='001' and company_id='aaaaaaaa-0000-0000-0000-000000000001'),'Coca Cola 500ml','001',2,'cccccccc-0000-0000-0000-00000000000a','Zona A','cccccccc-0000-0000-0000-00000000000b','Zona B','Reordenar','Dueño A','Caja',24,NULL,current_date,'10:05')::text$$);
select 'stock: '||string_agg(location_name||'='||qty, ', ' order by location_name) from public.warehouse_stock;
select t_try(:A, $$select public.delete_warehouse_product('aaaaaaaa-0000-0000-0000-000000000001',(select id from public.warehouse_products where sku='005' and company_id='aaaaaaaa-0000-0000-0000-000000000001'))$$);
select 'quedan en A: '||count(*) from public.warehouse_products where company_id='aaaaaaaa-0000-0000-0000-000000000001';
