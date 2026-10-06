\pset format unaligned
\pset tuples_only on
create or replace function t_role(r text, stmt text) returns text language plpgsql as $$
begin execute format('set local role %I', r);
  begin execute stmt; reset role; return 'OK'; exception when others then reset role; return 'RECHAZADO: '||sqlerrm; end; end $$;

\echo '════ rate_limit_hit: lógica ════'
select 'R1 hits 1..4 con max=3 -> ' || string_agg((r->>'limited') || '/rem=' || (r->>'remaining'), '  ' order by n)
  from (select n, public.rate_limit_hit('k_basic', 3, 60) r from generate_series(1,4) n) x;
select 'R2 retry_after (1..60) del 4º golpe -> ' || ((public.rate_limit_hit('k_basic',3,60))->>'retry_after');
update public.rate_limits set window_start = now() - interval '61 seconds' where key='k_basic';
select 'R3 ventana vencida: se reinicia -> ' || (public.rate_limit_hit('k_basic',3,60))::text;
select 'R4 claves independientes -> ' || (public.rate_limit_hit('k_other',3,60)->>'remaining') || ' restante en k_other (k_basic no la afecta)';
select 'R5 validaciones: clave vacía -> ' || t_role('service_role', $$select public.rate_limit_hit('',3,60)$$);
select '    max=0 -> ' || t_role('service_role', $$select public.rate_limit_hit('x',0,60)$$) || ' | ventana=0 -> ' || t_role('service_role', $$select public.rate_limit_hit('x',3,0)$$) || ' | ventana=999999 -> ' || t_role('service_role', $$select public.rate_limit_hit('x',3,999999)$$);
select '    clave de 300 caracteres -> ' || t_role('service_role', format($q$select public.rate_limit_hit(%L,3,60)$q$, repeat('a',300)));

\echo ''
\echo '════ permisos ════'
select 'P1 usuario autenticado ejecuta rate_limit_hit -> ' || t_role('authenticated', $$select public.rate_limit_hit('x',3,60)$$);
select 'P2 anon ejecuta rate_limit_hit               -> ' || t_role('anon', $$select public.rate_limit_hit('x',3,60)$$);
select 'P3 usuario lee la tabla rate_limits          -> ' || t_role('authenticated', $$select count(*) from public.rate_limits$$);
select 'P4 usuario borra/reinicia contadores         -> ' || t_role('authenticated', $$delete from public.rate_limits$$);
select 'P5 service_role ejecuta rate_limit_hit       -> ' || t_role('service_role', $$select public.rate_limit_hit('x_ok',3,60)$$);

\echo ''
\echo '════ limpieza automática (sin pg_cron) ════'
insert into public.rate_limits(key, window_start, hits) select 'old_'||g, now() - interval '3 days', 1 from generate_series(1,1200) g;
insert into public.rate_limits(key, window_start, hits) values ('fresh_keep', now(), 1);
select 'L1 antes: ' || count(*) filter (where key like 'old_%') || ' filas viejas (3 días), ' || count(*) filter (where key='fresh_keep') || ' vigente' from public.rate_limits;
select count(public.rate_limit_hit('purge_driver_'||(g % 5), 100000, 60)) as _ from generate_series(1,1500) g \gset
select 'L2 tras 1500 llamadas: ' || count(*) filter (where key like 'old_%') || ' filas viejas restantes (se purgan ≤500 por vez), vigente intacta=' || bool_or(key='fresh_keep') from public.rate_limits;
