\pset format unaligned
\pset tuples_only on
create or replace function t_role(r text, stmt text) returns text language plpgsql as $$
begin execute format('set local role %I', r);
  begin execute stmt; reset role; return 'OK'; exception when others then reset role; return 'RECHAZADO: '||sqlerrm; end; end $$;
\set FP '\'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\''
\set U '\'11111111-1111-1111-1111-111111111111\''

\echo '════ record_app_error ════'
select public.record_app_error(:FP,'client','error','TypeError: x is undefined','at a (x.js:1)','/inventario','r1',null,'{}');
select public.record_app_error(:FP,'client','error','TypeError: x is undefined','at a (x.js:1)','/inventario','r1',:U,'{}');
select public.record_app_error(:FP,'client','warn','TypeError: x is undefined','at a (x.js:1)','/inventario','r1',null,'{}');
select 'A1 misma huella 3 veces -> filas=' || count(*) || ' contador=' || max(count) || ' último usuario conservado=' || (max(last_user::text) is not null) from public.app_errors where fingerprint=:FP;
select public.record_app_error('bbbbbbbbbbbbbbbb','client','warn','solo aviso',null,null,null,null,null);
select public.record_app_error('bbbbbbbbbbbbbbbb','client','fatal','solo aviso',null,null,null,null,null);
select public.record_app_error('bbbbbbbbbbbbbbbb','client','warn','solo aviso',null,null,null,null,null);
select 'A2 severidad: warn→fatal→warn queda en -> ' || level from public.app_errors where fingerprint='bbbbbbbbbbbbbbbb';
select public.record_app_error('cccccccccccccccc','client','error',repeat('m',2000),repeat('s',10000),repeat('p',500),repeat('r',200),null,'{}');
select 'A3 truncado: mensaje=' || char_length(message) || ' (≤500) stack=' || char_length(stack) || ' (≤4000) path=' || char_length(path) || ' (≤200) release=' || char_length(release) || ' (≤64)' from public.app_errors where fingerprint='cccccccccccccccc';
select public.record_app_error('dddddddddddddddd','client','error','ctx grande',null,null,null,null, jsonb_build_object('x', repeat('z',5000)));
select public.record_app_error('eeeeeeeeeeeeeeee','client','error','ctx array',null,null,null,null, '[1,2,3]'::jsonb);
select public.record_app_error('ffffffffffffffff','client','error','ctx ok',null,null,null,null, '{"label":"Error al ajustar stock"}'::jsonb);
select 'A4 contexto: grande->' || (select context::text from public.app_errors where fingerprint='dddddddddddddddd') || ' | array->' || (select context::text from public.app_errors where fingerprint='eeeeeeeeeeeeeeee') || ' | válido->' || (select context::text from public.app_errors where fingerprint='ffffffffffffffff');
select 'A5 validaciones: huella corta -> ' || t_role('service_role', $$select public.record_app_error('abc','client','error','m',null,null,null,null,null)$$);
select '    origen inválido -> ' || t_role('service_role', $$select public.record_app_error('abcdefghijklmnop','web','error','m',null,null,null,null,null)$$);
select '    nivel inválido  -> ' || t_role('service_role', $$select public.record_app_error('abcdefghijklmnop','client','critical','m',null,null,null,null,null)$$);
select '    mensaje vacío   -> ' || t_role('service_role', $$select public.record_app_error('abcdefghijklmnop','client','error','   ',null,null,null,null,null)$$);

\echo ''
\echo '════ tope anti-inundación (5000 huellas distintas) ════'
truncate public.app_errors;
insert into public.app_errors(fingerprint,source,level,message) select 'fill_'||lpad(g::text,10,'0'),'client','error','relleno '||g from generate_series(1,5000) g;
select public.record_app_error('nueva_huella_extra','client','error','una más',null,null,null,null,null);
select 'T1 con 5000 filas, una huella NUEVA se descarta -> existe=' || exists(select 1 from public.app_errors where fingerprint='nueva_huella_extra') || ', filas=' || count(*) from public.app_errors;
select public.record_app_error('fill_0000000001','client','error','relleno 1',null,null,null,null,null);
select 'T2 …pero una huella EXISTENTE sigue contando -> contador=' || count from public.app_errors where fingerprint='fill_0000000001';

\echo ''
\echo '════ retención (purga sola a los 30 días) ════'
truncate public.app_errors;
insert into public.app_errors(fingerprint,source,level,message,last_seen) select 'old_'||lpad(g::text,8,'0'),'client','error','viejo '||g, now()-interval '40 days' from generate_series(1,1200) g;
insert into public.app_errors(fingerprint,source,level,message,last_seen) values ('reciente_00000001','client','error','reciente', now()-interval '2 days');
select 'R1 antes: viejos=' || count(*) filter (where fingerprint like 'old_%') || ' recientes=' || count(*) filter (where fingerprint like 'reciente%') from public.app_errors;
select count(public.record_app_error('driver_'||(g%5)||'_xxxxx','client','error','x',null,null,null,null,null)) as _ from generate_series(1,1500) g \gset
select 'R2 tras 1500 llamadas: viejos=' || count(*) filter (where fingerprint like 'old_%') || ' recientes=' || count(*) filter (where fingerprint like 'reciente%') || ' (los viejos se purgan, el reciente se conserva)' from public.app_errors;

\echo ''
\echo '════ permisos ════'
select 'P1 usuario autenticado ejecuta record_app_error -> ' || t_role('authenticated', $$select public.record_app_error('abcdefghijklmnop','client','error','m',null,null,null,null,null)$$);
select 'P2 anon ejecuta record_app_error               -> ' || t_role('anon', $$select public.record_app_error('abcdefghijklmnop','client','error','m',null,null,null,null,null)$$);
select 'P3 usuario lee app_errors                      -> ' || t_role('authenticated', $$select count(*) from public.app_errors$$);
select 'P4 usuario borra app_errors                    -> ' || t_role('authenticated', $$delete from public.app_errors$$);
select 'P5 service_role ejecuta record_app_error       -> ' || t_role('service_role', $$select public.record_app_error('abcdefghijklmnop','client','error','m',null,null,null,null,null)$$);

\echo ''
\echo '════ columnas de evidencia de país ════'
insert into public.subscription_payments(id,company_id,gateway,status) values ('c3200000-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','culqi','pending');
select 'C1 valores válidos (pass/unknown/mismatch/monitor/skipped) -> ' || string_agg(t_role('service_role', format($q$update public.subscription_payments set issuer_country='MX', ip_country='MX', country_check=%L where id='c3200000-0000-0000-0000-000000000001'$q$, v)), ',') from unnest(array['pass','unknown','mismatch','monitor','skipped']) v;
select 'C2 valor inválido en country_check -> ' || t_role('service_role', $$update public.subscription_payments set country_check='quizas' where id='c3200000-0000-0000-0000-000000000001'$$);
