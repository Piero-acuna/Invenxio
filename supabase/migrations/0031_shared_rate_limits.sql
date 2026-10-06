-- ═══════════════════════════════════════════════════════════════════════════
-- 0031_shared_rate_limits.sql
--
-- HALLAZGO MEDIO (auditoría): api/_rateLimit.js guardaba los contadores en un
-- Map en memoria. En Vercel cada instancia serverless tiene SU PROPIO Map:
--   • el límite real se multiplica por el número de instancias activas y se
--     reinicia en cada arranque en frío (un atacante lo evade repitiendo);
--   • las claves nunca se purgaban: una IP distinta por petición hacía crecer
--     la memoria sin límite.
--
-- CORRECCIÓN: contador COMPARTIDO en Postgres, atómico, de ventana fija.
--   rate_limit_hit(clave, máximo, ventana_en_segundos) → jsonb
--     { limited: bool, remaining: int, retry_after: int }
-- Una sola sentencia INSERT … ON CONFLICT DO UPDATE incrementa bajo el lock de
-- la fila: N peticiones simultáneas desde N instancias cuentan exactamente N.
-- Se limpia sola (borrado oportunista de filas con más de 1 día), sin pg_cron.
--
-- Solo service_role (los endpoints /api) puede ejecutarla; la tabla no es
-- accesible desde el cliente. La clave llega ya hasheada desde la API (no se
-- guardan IPs en claro). Idempotente.
--
-- Nota: la ventana fija permite, en el peor caso, hasta 2×máximo alrededor del
-- cambio de ventana. Es aceptable para estos endpoints; si se necesitara algo
-- más fino, se cambiaría por una ventana deslizante sin tocar a los llamadores.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.rate_limits (
  key          text        primary key,
  window_start timestamptz not null,
  hits         integer     not null
);
create index if not exists rate_limits_window_start_idx on public.rate_limits (window_start);

alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

create or replace function public.rate_limit_hit(
  p_key            text,
  p_max            integer,
  p_window_seconds integer
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_now   timestamptz := clock_timestamp();
  v_win   interval;
  v_hits  integer;
  v_start timestamptz;
begin
  if p_key is null or char_length(p_key) = 0 or char_length(p_key) > 200 then
    raise exception 'clave inválida' using errcode = '22023';
  end if;
  if p_max is null or p_max < 1 or p_max > 100000 then
    raise exception 'máximo inválido' using errcode = '22023';
  end if;
  if p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'ventana inválida' using errcode = '22023';
  end if;
  v_win := make_interval(secs => p_window_seconds);

  -- Incremento atómico: si la ventana venció, se reinicia en la misma sentencia.
  insert into public.rate_limits as r (key, window_start, hits)
  values (p_key, v_now, 1)
  on conflict (key) do update set
    hits         = case when r.window_start <= v_now - v_win then 1     else r.hits + 1       end,
    window_start = case when r.window_start <= v_now - v_win then v_now else r.window_start end
  returning r.hits, r.window_start into v_hits, v_start;

  -- Limpieza oportunista (≈2 % de las llamadas, acotada a 500 filas por vez).
  if random() < 0.02 then
    delete from public.rate_limits
    where key in (select key from public.rate_limits
                  where window_start < v_now - interval '1 day' limit 500);
  end if;

  return jsonb_build_object(
    'limited',     v_hits > p_max,
    'remaining',   greatest(p_max - v_hits, 0),
    'retry_after', greatest(ceil(extract(epoch from (v_start + v_win - v_now)))::integer, 1)
  );
end;
$$;

revoke all on function public.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;
