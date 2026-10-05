\set ON_ERROR_STOP on
-- helpers
create or replace function t_try(uid uuid, stmt text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid::text, true);
  set local role authenticated;
  begin execute stmt; reset role; return 'OK';
  exception when others then reset role; return 'RECHAZADO: '||sqlerrm; end;
end $$;
create or replace function t_val(uid uuid, q text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', uid::text, true);
  set local role authenticated;
  begin execute q into v; reset role; return v;
  exception when others then reset role; return 'ERR: '||sqlerrm; end;
end $$;

-- usuarios de auth
insert into auth.users(id,email) values
 ('aaaaaaaa-0000-0000-0000-000000000001','owner@a.com'),
 ('eeeeeeee-0000-0000-0000-000000000002','emp@a.com'),
 ('bbbbbbbb-0000-0000-0000-000000000003','owner@b.com'),
 ('99999999-0000-0000-0000-000000000009','atacante@evil.com');
-- empresas vía RPC real, como cada dueño
select t_val('aaaaaaaa-0000-0000-0000-000000000001', $$select public.create_company('Empresa A','PE','Dueño A','owner@a.com')::text$$);
select t_val('bbbbbbbb-0000-0000-0000-000000000003', $$select public.create_company('Empresa B','PE','Dueño B','owner@b.com')::text$$);
-- empleado legítimo de A (como lo crearía /api/create-employee con service_role)
insert into public.users(id,company_id,name,email,role,active,permissions) values
 ('eeeeeeee-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','Empleado A','emp@a.com','empleado',true,
  '{"ver_inventario":true,"registrar_ventas":true,"registrar_compras":true,"editar_productos":true,"crear_productos":true}'::jsonb);
-- producto + presentación de A
insert into public.products(id,company_id,name,sku,price,cost,stock,min_stock) values
 ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001','Galleta','G1',2,1,100,5);
insert into public.product_presentations(company_id,product_id,name,factor,price,is_default_sale)
 values ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','Unidad',1,2,true);
insert into public.products(id,company_id,name,price,stock) values ('22222222-2222-2222-2222-222222222222','aaaaaaaa-0000-0000-0000-000000000001','Borrable',1,1);
