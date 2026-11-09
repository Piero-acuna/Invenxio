\pset format unaligned
\pset tuples_only on
\set A '\'aaaaaaaa-0000-0000-0000-000000000001\''
\set B '\'bbbbbbbb-0000-0000-0000-000000000003\''
\set NOBODY '\'99999999-9999-9999-9999-999999999999\''
create or replace function t_role(r text, uid uuid, stmt text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text,''), true);
  execute format('set local role %I', r);
  begin execute stmt; reset role; return 'OK';
  exception when others then reset role; return 'RECHAZADO: '||sqlerrm; end;
end $$;
create or replace function t_val(r text, uid uuid, q text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text,''), true);
  execute format('set local role %I', r);
  begin execute q into v; reset role; return v;
  exception when others then reset role; return 'ERR: '||sqlerrm; end;
end $$;
create or replace function dleft(ts timestamptz) returns text language sql as $$ select to_char(extract(epoch from (ts - now()))/86400, 'FM990.0') $$;

\echo '════ #6  RENOVACIONES: SUMAR, NO REINICIAR ════'
update public.subscriptions set status='active', plan='monthly', paid_until=now()+interval '10 days' where company_id=:A;
select 'S1 plan activo con 10 días + pago de 30  -> restan ' || dleft(paid_until) || ' días (esperado ≈40; la lógica vieja daba 30 y perdía 10)'
  from (select (public.apply_subscription_payment(:A,'culqi','chr_1',6599,'PEN',30)->>'paid_until')::timestamptz as paid_until) x;
update public.subscriptions set paid_until=now()-interval '5 days' where company_id=:A;
select 'S2 plan VENCIDO hace 5 días + pago de 30 -> restan ' || dleft(paid_until) || ' días (esperado ≈30)'
  from (select (public.apply_subscription_payment(:A,'culqi','chr_2',6599,'PEN',30)->>'paid_until')::timestamp with time zone as paid_until) x;
update public.subscriptions set status='trial', plan='trial', trial_ends_at=now()+interval '10 days', paid_until=null where company_id=:A;
select public.apply_subscription_payment(:A,'culqi','chr_3',6599,'PEN',30) as _ \gset
select 'S3 en TRIAL (10 días) + pago de 30        -> restan ' || dleft(paid_until) || ' días, status=' || status || ' (el trial no se suma: comportamiento sin cambios)' from public.subscriptions where company_id=:A;
\echo ''
\echo '── Idempotencia: el MISMO cobro no extiende dos veces (webhooks duplicados) ──'
select 'S4a reaplicar chr_3 -> already_applied=' || (r->>'already_applied') || ', restan ' || dleft((r->>'paid_until')::timestamptz) || ' días'
  from (select public.apply_subscription_payment(:A,'culqi','chr_3',6599,'PEN',30) r) x;
select 'S4b suscripción real sigue en     -> ' || dleft(paid_until) || ' días | filas en el libro para chr_3: ' || (select count(*) from public.subscription_payments where charge_id='chr_3')
  from public.subscriptions where company_id=:A;
select 'S4c mismo charge_id desde OTRA empresa -> ' || t_role('service_role', null, $$select public.apply_subscription_payment('bbbbbbbb-0000-0000-0000-000000000003','culqi','chr_3',6599,'PEN',30)$$);
\echo ''
\echo '── Flujo Culqi: libro "pending" antes de cobrar ──'
insert into public.subscription_payments(id,company_id,gateway,token_id,amount_cents,currency_code,status) values ('c1000000-0000-0000-0000-000000000001',:A,'culqi','tkn_1',6599,'PEN','pending');
select 'S5a mismo token por segunda vez (doble clic / reintento) -> ' || t_role('service_role', null, $$insert into public.subscription_payments(company_id,gateway,token_id,status) values ('aaaaaaaa-0000-0000-0000-000000000001','culqi','tkn_1','pending')$$);
select public.apply_subscription_payment(:A,'culqi','chr_4',6599,'PEN',30,'c1000000-0000-0000-0000-000000000001') as _ \gset
select 'S5b apply con payment_id -> libro: status=' || status || ' charge_id=' || charge_id || ' paid_until_after=+' || dleft(paid_until_after) || 'd' from public.subscription_payments where id='c1000000-0000-0000-0000-000000000001';
select 'S5c payment_id de otra empresa -> ' || t_role('service_role', null, $$select public.apply_subscription_payment('bbbbbbbb-0000-0000-0000-000000000003','culqi','chr_9',6599,'PEN',30,'c1000000-0000-0000-0000-000000000001')$$);
insert into public.subscription_payments(id,company_id,gateway,token_id,status) values ('c1000000-0000-0000-0000-000000000002',:A,'culqi','tkn_2','refunded');
select 'S5d cobro ya REEMBOLSADO no activa nada -> ' || t_role('service_role', null, $$select public.apply_subscription_payment('aaaaaaaa-0000-0000-0000-000000000001','culqi','chr_5',6599,'PEN',30,'c1000000-0000-0000-0000-000000000002')$$);
select 'S5e días inválidos (0 y 400) -> ' || t_role('service_role', null, $$select public.apply_subscription_payment('aaaaaaaa-0000-0000-0000-000000000001','culqi','chr_6',1,'PEN',0)$$) || ' / ' || t_role('service_role', null, $$select public.apply_subscription_payment('aaaaaaaa-0000-0000-0000-000000000001','culqi','chr_7',1,'PEN',400)$$);

\echo ''
\echo '════ #7  GRANT-ACCESS: SUMA, CONSERVA PLAN, DEJA RASTRO ════'
update public.subscriptions set status='active', plan='monthly', paid_until=now()+interval '10 days' where company_id=:A;
select 'G1 cliente que paga (10 días) + 5 de cortesía -> restan ' || dleft((r->>'paid_until')::timestamptz) || ' días (esperado ≈15; la versión vieja daba 5 = ACORTABA 5 días), plan=' || (r->>'plan') || ' (antes lo pisaba con cortesia)'
  from (select public.grant_subscription_days(:A, 5, 'aaaaaaaa-0000-0000-0000-000000000001', 'Compensación por caída del 3/oct') r) x;
update public.subscriptions set status='active', plan='monthly', paid_until=now()-interval '3 days' where company_id=:A;
select 'G2 vencida hace 3 días + 7 de cortesía      -> restan ' || dleft((r->>'paid_until')::timestamptz) || ' días, plan=' || (r->>'plan') || ' (esperado ≈7, cortesia)'
  from (select public.grant_subscription_days(:A, 7, 'aaaaaaaa-0000-0000-0000-000000000001', 'Demo para cliente') r) x;
update public.subscriptions set status='trial', plan='trial', trial_ends_at=now()+interval '4 days', paid_until=null where company_id=:A;
select 'G3 en trial (4 días) + 3 de cortesía        -> restan ' || dleft((r->>'paid_until')::timestamptz) || ' días (esperado ≈7: no pierde el trial)'
  from (select public.grant_subscription_days(:A, 3, 'aaaaaaaa-0000-0000-0000-000000000001', 'Extensión de prueba') r) x;
select 'G4 validaciones: días=0 -> ' || t_role('service_role',null,$$select public.grant_subscription_days('aaaaaaaa-0000-0000-0000-000000000001',0,'aaaaaaaa-0000-0000-0000-000000000001','motivo ok')$$);
select '    días=366 -> ' || t_role('service_role',null,$$select public.grant_subscription_days('aaaaaaaa-0000-0000-0000-000000000001',366,'aaaaaaaa-0000-0000-0000-000000000001','motivo ok')$$);
select '    sin motivo -> ' || t_role('service_role',null,$$select public.grant_subscription_days('aaaaaaaa-0000-0000-0000-000000000001',5,'aaaaaaaa-0000-0000-0000-000000000001','  ')$$);
select '    sin actor  -> ' || t_role('service_role',null,$$select public.grant_subscription_days('aaaaaaaa-0000-0000-0000-000000000001',5,null,'motivo ok')$$);
select '    empresa sin suscripción -> ' || t_role('service_role',null,$$select public.grant_subscription_days('99999999-9999-9999-9999-999999999999',5,'aaaaaaaa-0000-0000-0000-000000000001','motivo ok')$$);
select 'G5 bitácora: ' || count(*) || ' concesiones registradas; última: actor=' || (select actor_user_id::text from public.subscription_audit where action='access_granted' order by id desc limit 1) || ' motivo="' || (select details->>'reason' from public.subscription_audit where action='access_granted' order by id desc limit 1) || '" antes.status=' || (select details->'before'->>'status' from public.subscription_audit where action='access_granted' order by id desc limit 1) from public.subscription_audit where action='access_granted';

\echo ''
\echo '════ PERMISOS Y BITÁCORA ════'
select 'P1 usuario autenticado llama apply_subscription_payment -> ' || t_role('authenticated', :A, $$select public.apply_subscription_payment('aaaaaaaa-0000-0000-0000-000000000001','culqi','chr_hack',1,'PEN',30)$$);
select 'P2 usuario autenticado llama grant_subscription_days     -> ' || t_role('authenticated', :A, $$select public.grant_subscription_days('aaaaaaaa-0000-0000-0000-000000000001',365,'aaaaaaaa-0000-0000-0000-000000000001','me regalo un año')$$);
select 'P3 anon llama apply_subscription_payment                 -> ' || t_role('anon', null, $$select public.apply_subscription_payment('aaaaaaaa-0000-0000-0000-000000000001','culqi','chr_hack',1,'PEN',30)$$);
select 'P4 usuario lee subscription_audit                        -> ' || t_role('authenticated', :A, $$select count(*) from public.subscription_audit$$);
select 'P5 usuario lee platform_admins                           -> ' || t_role('authenticated', :A, $$select count(*) from public.platform_admins$$);
select 'P6 usuario inserta un pago "applied" falso               -> ' || t_role('authenticated', :A, $$insert into public.subscription_payments(company_id,gateway,charge_id,status) values ('aaaaaaaa-0000-0000-0000-000000000001','culqi','chr_fake','applied')$$);
select 'P7 usuario se mete en platform_admins                    -> ' || t_role('authenticated', :A, $$insert into public.platform_admins(user_id) values ('aaaaaaaa-0000-0000-0000-000000000001')$$);
select 'P8 Dueño A ve SUS pagos (filas)                          -> ' || t_val('authenticated', :A, $$select count(*)::text from public.subscription_payments$$) || '   | Dueño B ve (debe ser 0): ' || t_val('authenticated', :B, $$select count(*)::text from public.subscription_payments$$);
select 'P9 UPDATE de la bitácora (incluso superusuario)          -> ' || t_role('postgres', null, $$update public.subscription_audit set action='x'$$);
select 'P10 DELETE de la bitácora                                -> ' || t_role('postgres', null, $$delete from public.subscription_audit$$);

\echo ''
\echo '════ #6c  PAÍS / PASARELA: SOLO PERÚ (0037), TODO CAMBIO SE RECHAZA ════'
select 'C1 empresa B (sin pagos) cambia país a MX/mercadopago -> ' || t_role('authenticated', :B, $$update public.companies set country='MX', payment_gateway='mercadopago', currency_code='USD', currency_symbol='$' where id='bbbbbbbb-0000-0000-0000-000000000003'$$);
select 'C2 empresa B vuelve a PE/culqi (aún sin pagos)       -> ' || t_role('authenticated', :B, $$update public.companies set country='PE', payment_gateway='culqi', currency_code='PEN', currency_symbol='S/' where id='bbbbbbbb-0000-0000-0000-000000000003'$$);
select 'C3 empresa A (YA pagó) intenta cambiar país          -> ' || t_role('authenticated', :A, $$update public.companies set country='US', payment_gateway='mercadopago', currency_code='USD', currency_symbol='$' where id='aaaaaaaa-0000-0000-0000-000000000001'$$);
select 'C4 empresa A (YA pagó) intenta solo payment_gateway  -> ' || t_role('authenticated', :A, $$update public.companies set payment_gateway='mercadopago' where id='aaaaaaaa-0000-0000-0000-000000000001'$$);
select 'C5 empresa A sigue pudiendo editar su nombre/billing -> ' || t_role('authenticated', :A, $$update public.companies set name='Empresa A SAC' where id='aaaaaaaa-0000-0000-0000-000000000001'$$);
select '    país actual de A = ' || country || ' / ' || payment_gateway from public.companies where id='aaaaaaaa-0000-0000-0000-000000000001';

\echo ''
\echo '── Lo que usan los endpoints /api (rol service_role) ──'
select 'E1 service_role: INSERT en subscription_payments (pending)  -> ' || t_role('service_role', null, $$insert into public.subscription_payments(company_id,gateway,token_id,status) values ('aaaaaaaa-0000-0000-0000-000000000001','culqi','tkn_e1','pending')$$);
select 'E2 service_role: UPDATE del libro (marcar failed)          -> ' || t_role('service_role', null, $$update public.subscription_payments set status='failed' where token_id='tkn_e1'$$);
select 'E3 service_role: SELECT platform_admins                    -> ' || t_role('service_role', null, $$select count(*) from public.platform_admins$$);
select 'E4 service_role: SELECT del libro (alreadyApplied)         -> ' || t_role('service_role', null, $$select status, paid_until_after from public.subscription_payments limit 1$$);
select 'E5 service_role: UPDATE directo de subscription_audit      -> ' || t_role('service_role', null, $$update public.subscription_audit set action='x'$$);
