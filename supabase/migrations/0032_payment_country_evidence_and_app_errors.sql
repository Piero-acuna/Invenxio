-- ═══════════════════════════════════════════════════════════════════════════
-- 0032_payment_country_evidence_and_app_errors.sql
--
-- HALLAZGO MEDIO #4 (auditoría) — arbitraje de precio por país:
--   El Dueño puede editar el país de su empresa (companies_update = is_owner) y
--   Culqi cobra S/ 62.99 mientras Mercado Pago cobra US$ 39.99: un negocio de
--   fuera de Perú podía declararse "PE" y pagar bastante menos. La migración 0030
--   ya bloquea el cambio de país DESPUÉS del primer pago; faltaba comprobar la
--   EVIDENCIA al pagar. Culqi devuelve, en el objeto token del cargo, el país del
--   banco emisor (iin.issuer.country_code) y el de la IP desde la que se tokenizó
--   (client.ip_country_code). api/culqi-charge.js las compara con "PE" y guarda
--   aquí lo que vio, para auditoría y para limitar reintentos.
--
-- HALLAZGO MEDIO #5 — sin observabilidad:
--   logError() no imprimía nada en producción y no hay Sentry: los fallos de RLS,
--   de pago o los errores de JavaScript de los clientes pasaban inadvertidos.
--   Se agrega app_errors (errores de cliente/servidor agrupados por huella, con
--   contador) y record_app_error(), que solo pueden usar los endpoints /api
--   (service_role). Se limita a 5 000 huellas distintas (una inundación de
--   errores distintos no puede llenar la base) y se purga sola tras 30 días.
--
-- Idempotente.
-- ═══════════════════════════════════════════════════════════════════════════

-- 4) Evidencia de país en el libro de pagos ------------------------------------------
alter table public.subscription_payments
  add column if not exists issuer_country text,
  add column if not exists ip_country     text,
  add column if not exists country_check  text
    constraint subscription_payments_country_check_chk
    check (country_check in ('pass', 'unknown', 'mismatch', 'monitor', 'skipped'));

create index if not exists subscription_payments_country_mismatch_idx
  on public.subscription_payments (company_id, created_at)
  where country_check = 'mismatch';

-- 5) Errores de la aplicación ----------------------------------------------------------
create table if not exists public.app_errors (
  id           bigint generated always as identity primary key,
  fingerprint  text        not null unique,
  source       text        not null check (source in ('client', 'server')),
  level        text        not null default 'error' check (level in ('warn', 'error', 'fatal')),
  message      text        not null,
  stack        text,
  path         text,
  release      text,
  count        integer     not null default 1,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  last_user    uuid,
  context      jsonb       not null default '{}'::jsonb
);
create index if not exists app_errors_last_seen_idx on public.app_errors (last_seen desc);

alter table public.app_errors enable row level security;
revoke all on public.app_errors from anon, authenticated;

create or replace function public.record_app_error(
  p_fingerprint text,
  p_source      text,
  p_level       text,
  p_message     text,
  p_stack       text,
  p_path        text,
  p_release     text,
  p_user        uuid,
  p_context     jsonb
)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx jsonb := coalesce(p_context, '{}'::jsonb);
begin
  if p_fingerprint is null or char_length(p_fingerprint) not between 8 and 64 then
    raise exception 'huella inválida' using errcode = '22023';
  end if;
  if p_source not in ('client', 'server') then
    raise exception 'origen inválido' using errcode = '22023';
  end if;
  if p_level not in ('warn', 'error', 'fatal') then
    raise exception 'nivel inválido' using errcode = '22023';
  end if;
  if p_message is null or btrim(p_message) = '' then
    raise exception 'mensaje vacío' using errcode = '22023';
  end if;
  if jsonb_typeof(v_ctx) <> 'object' or octet_length(v_ctx::text) > 2000 then
    v_ctx := '{}'::jsonb;                       -- contexto absurdo: se descarta, no se rechaza el error
  end if;

  -- Misma huella: solo se cuenta (no crece la tabla).
  update public.app_errors set
    count     = count + 1,
    last_seen = now(),
    last_user = coalesce(p_user, last_user),
    level     = case when p_level = 'fatal' or level = 'fatal' then 'fatal'
                     when p_level = 'error' or level = 'error' then 'error'
                     else 'warn' end
  where fingerprint = p_fingerprint;

  if not found then
    -- Huella nueva: se rechaza en silencio si ya hay demasiadas (anti-inundación).
    if (select count(*) from public.app_errors) >= 5000 then
      return;
    end if;
    insert into public.app_errors
      (fingerprint, source, level, message, stack, path, release, last_user, context)
    values
      (p_fingerprint, p_source, p_level, left(p_message, 500), left(p_stack, 4000),
       left(p_path, 200), left(p_release, 64), p_user, v_ctx)
    on conflict (fingerprint) do update set count = app_errors.count + 1, last_seen = now();
  end if;

  -- Retención: purga oportunista de lo que no se ve hace 30 días (≤ 500 filas por vez).
  if random() < 0.02 then
    delete from public.app_errors
    where id in (select id from public.app_errors where last_seen < now() - interval '30 days' limit 500);
  end if;
end;
$$;

revoke all on function public.record_app_error(text, text, text, text, text, text, text, uuid, jsonb) from public, anon, authenticated;
grant  execute on function public.record_app_error(text, text, text, text, text, text, text, uuid, jsonb) to service_role;

-- ── Consultas útiles (ejecutar a mano en el SQL editor) ────────────────────────────────
-- Errores más frecuentes de la última semana:
--   select level, count, left(message, 120) as mensaje, path, release, last_seen
--   from public.app_errors where last_seen > now() - interval '7 days'
--   order by (level = 'fatal') desc, count desc limit 50;
-- Intentos de pago desde fuera de Perú:
--   select company_id, issuer_country, ip_country, country_check, status, created_at
--   from public.subscription_payments where country_check in ('mismatch', 'monitor') order by created_at desc;
