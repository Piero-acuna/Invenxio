-- ═══════════════════════════════════════════════════════════════════════════
-- 0053_inactivity_protect_cpe.sql — H-03: el borrado por inactividad NO debe
-- destruir comprobantes electrónicos SUNAT emitidos.
--
-- electronic_documents tiene ON DELETE CASCADE hacia companies, y 0035 no
-- conocía la facturación electrónica (0042+). Una empresa inactiva que ya había
-- emitido boletas/facturas/notas en PRODUCCIÓN perdía esos registros (que la
-- normativa exige conservar). Ahora una empresa con al menos un comprobante de
-- producción en estado pending/accepted/voided:
--   • no aparece en inactive_company_candidates (tampoco recibe avisos),
--   • company_still_deletable() devuelve false,
--   • company_deletion_members() falla con 42501 (defensa en profundidad).
-- Los comprobantes de 'beta' (pruebas) y los rechazados/con error no bloquean.
-- Mismos grants que 0035 (solo service_role).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.inactive_company_candidates(
  p_min_days     integer default 15,
  p_protect_paid boolean default true
)
returns table (
  company_id     uuid,
  owner_id       uuid,
  owner_email    text,
  company_name   text,
  days_inactive  integer,
  notice_15_at   timestamptz,
  notice_23_at   timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with base as (          -- filtro barato primero (solo la tabla de actividad)
    select c.id, c.owner_id, c.name, u.email, a.notice_15_at, a.notice_23_at
    from public.companies c
    join public.users u on u.id = c.owner_id
    left join public.company_activity a on a.company_id = c.id
    left join public.subscriptions   s on s.company_id = c.id
    where coalesce(a.last_active_at, c.created_at) <= now() - make_interval(days => p_min_days)
      and not exists (select 1 from public.platform_admins pa where pa.user_id = c.owner_id)
      and not exists (select 1 from public.electronic_documents d
                 where d.company_id = c.id
                   and d.environment = 'produccion'
                   and d.status in ('pending','accepted','voided'))
      and not (p_protect_paid
               and s.status = 'active' and s.paid_until is not null and s.paid_until > now())
  ), seen as (            -- y recién entonces las señales caras, solo para las pocas que quedan
    select b.*, public.company_last_seen(b.id) as last_seen from base b
  )
  select id, owner_id, email, name,
         floor(extract(epoch from (now() - last_seen)) / 86400)::int,
         case when notice_15_at > last_seen then notice_15_at end,
         case when notice_23_at > last_seen then notice_23_at end
  from seen
  where last_seen <= now() - make_interval(days => p_min_days)
  order by last_seen;
$$;

create or replace function public.company_still_deletable(
  p_company          uuid,
  p_delete_days      integer default 25,
  p_protect_paid     boolean default true,
  p_min_notice_hours integer default 24
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with x as (
    select c.owner_id, a.notice_23_at, s.status, s.paid_until,
           public.company_last_seen(c.id) as last_seen,
           exists (select 1 from public.electronic_documents d
                 where d.company_id = c.id
                   and d.environment = 'produccion'
                   and d.status in ('pending','accepted','voided')) as has_cpe
    from public.companies c
    left join public.company_activity a on a.company_id = c.id
    left join public.subscriptions   s on s.company_id = c.id
    where c.id = p_company
  )
  select exists (
    select 1 from x
    where x.last_seen <= now() - make_interval(days => p_delete_days)
      and not x.has_cpe                                                  -- CPE SUNAT emitidos: conservación legal
      and x.notice_23_at is not null
      and x.notice_23_at >  x.last_seen                                   -- aviso POSTERIOR a la última actividad
      and x.notice_23_at <= now() - make_interval(hours => p_min_notice_hours)
      and not exists (select 1 from public.platform_admins pa where pa.user_id = x.owner_id)
      and not (p_protect_paid
               and x.status = 'active' and x.paid_until is not null and x.paid_until > now())
  );
$$;

create or replace function public.company_deletion_members(p_company uuid)
returns table (user_id uuid)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.companies where id = p_company;
  if v_owner is null then
    raise exception 'La empresa % no existe.', p_company using errcode = 'P0002';
  end if;

  if exists (select 1 from public.electronic_documents d
             where d.company_id = p_company
               and d.environment = 'produccion'
               and d.status in ('pending','accepted','voided')) then
    raise exception 'La empresa % tiene comprobantes electrónicos SUNAT emitidos (producción); no se puede eliminar.', p_company using errcode = '42501';
  end if;

  if exists (select 1 from public.users u
             join public.platform_admins pa on pa.user_id = u.id
             where u.company_id = p_company) then
    raise exception 'La empresa % tiene un administrador de plataforma entre sus miembros.', p_company using errcode = '42501';
  end if;

  if exists (select 1 from public.users u
             join public.companies c2 on c2.owner_id = u.id and c2.id <> p_company
             where u.company_id = p_company) then
    raise exception 'La empresa % tiene un miembro que es dueño de otra empresa.', p_company using errcode = '42501';
  end if;

  return query
    select u.id from public.users u
    where u.company_id = p_company and u.id <> v_owner
    union all
    select v_owner;
end;
$$;

revoke all on function public.inactive_company_candidates(integer, boolean) from public, anon, authenticated;
grant execute on function public.inactive_company_candidates(integer, boolean) to service_role;
revoke all on function public.company_still_deletable(uuid, integer, boolean, integer) from public, anon, authenticated;
grant execute on function public.company_still_deletable(uuid, integer, boolean, integer) to service_role;
revoke all on function public.company_deletion_members(uuid) from public, anon, authenticated;
grant execute on function public.company_deletion_members(uuid) to service_role;
