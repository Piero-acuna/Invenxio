-- ═══════════════════════════════════════════════════════════════════════════
-- 0035_inactivity_cleanup.sql — Eliminación automática de cuentas inactivas
--
-- Regla de negocio:
--   • Una EMPRESA (dueño + empleados) se considera inactiva si nadie inició
--     sesión / abrió la app en N días.
--   • Día 15 → 1.er aviso por correo al dueño.
--   • Día 23 → 2.º aviso (último).
--   • Día 25 → se elimina la cuenta y TODA su base de datos.
--   El orquestador es api/cron-inactive-accounts.js (Vercel Cron, 1 vez al día).
--
-- Cómo se mide la actividad:
--   El navegador llama a touch_company_activity() al abrir la app y en cada
--   refresco de sesión (máx. 1 escritura cada 30 min por empresa). Cualquier
--   usuario de la empresa (dueño o empleado) cuenta como actividad. Si hay
--   actividad, los avisos ya enviados se reinician: el reloj vuelve a 0.
--
-- Seguridad del borrado (es IRREVERSIBLE, por eso hay varios candados):
--   0. "Última actividad" = lo MÁS RECIENTE entre varias señales independientes
--      (latido del navegador, último inicio de sesión de cualquier miembro y
--      último movimiento de datos: ventas, compras, almacén, productos…). Así,
--      si el latido fallara, una empresa que SÍ trabaja no parece inactiva.
--   1. Solo se borra si ANTES se envió el aviso del día 23 y pasaron ≥ 24 h, y
--      ese aviso es POSTERIOR a la última actividad (un aviso viejo no vale).
--   2. company_still_deletable() se vuelve a evaluar justo antes de borrar
--      (si el usuario volvió entre tanto, no se borra).
--   3. Nunca se borran empresas con suscripción vigente (paid_until futuro) ni
--      las de administradores de plataforma.
--   4. Cada borrado queda en account_deletion_log (sin datos personales).
--
-- Todas las claves foráneas hacia companies son ON DELETE CASCADE, así que al
-- borrar al dueño en auth.users se va toda la base de la empresa.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Actividad por empresa ────────────────────────────────────────────────────
create table if not exists public.company_activity (
  company_id      uuid primary key references public.companies(id) on delete cascade,
  last_active_at  timestamptz not null default now(),
  notice_15_at    timestamptz,                 -- cuándo se envió el aviso del día 15
  notice_23_at    timestamptz,                 -- cuándo se envió el aviso del día 23
  updated_at      timestamptz not null default now()
);
alter table public.company_activity enable row level security;
revoke all on public.company_activity from anon, authenticated;
grant select, insert, update, delete on public.company_activity to service_role;
comment on table public.company_activity is
  'Última actividad de cada empresa y avisos de inactividad enviados. Solo service_role (RLS sin políticas).';

-- Empresas que ya existen: reloj en cero a partir de hoy. Nadie hereda
-- "inactividad" de antes de que existiera esta función.
insert into public.company_activity (company_id, last_active_at)
select id, now() from public.companies
on conflict (company_id) do nothing;

-- ── Bitácora de borrados (sin datos personales) ──────────────────────────────
create table if not exists public.account_deletion_log (
  id                 bigint generated always as identity primary key,
  company_id         uuid        not null,           -- sin FK: la empresa ya no existe
  company_name       text,
  days_inactive      integer     not null,
  users_deleted      integer     not null,
  plan               text,
  deleted_at         timestamptz not null default now()
);
alter table public.account_deletion_log enable row level security;
revoke all on public.account_deletion_log from anon, authenticated;
grant select, insert on public.account_deletion_log to service_role;
grant usage, select on sequence public.account_deletion_log_id_seq to service_role;

-- ── Latido de actividad (lo llama el navegador del usuario logueado) ─────────
create or replace function public.touch_company_activity()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company uuid;
begin
  select company_id into v_company
  from public.users
  where id = auth.uid() and active;
  if v_company is null then return; end if;

  insert into public.company_activity (company_id, last_active_at)
  values (v_company, now())
  on conflict (company_id) do update
     set last_active_at = now(),
         notice_15_at   = null,       -- volvió: se reinicia el reloj y los avisos
         notice_23_at   = null,
         updated_at     = now()
   where public.company_activity.last_active_at < now() - interval '30 minutes'
      or public.company_activity.notice_15_at is not null
      or public.company_activity.notice_23_at is not null;
end;
$$;
revoke all on function public.touch_company_activity() from public, anon;
grant execute on function public.touch_company_activity() to authenticated;

-- ── Última actividad REAL de una empresa (varias señales, gana la más reciente) ─
create or replace function public.company_last_seen(p_company uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select greatest(
    coalesce((select a.last_active_at from public.company_activity a where a.company_id = p_company),
             (select c.created_at from public.companies c where c.id = p_company)),
    -- último inicio de sesión de cualquier miembro (dueño o empleado)
    (select max(au.last_sign_in_at)
       from public.users pu join auth.users au on au.id = pu.id
      where pu.company_id = p_company),
    -- último movimiento de datos
    (select max(created_at) from public.transactions         where company_id = p_company),
    (select max(created_at) from public.sales                where company_id = p_company),
    (select max(created_at) from public.supplier_sales       where company_id = p_company),
    (select max(created_at) from public.warehouse_movements  where company_id = p_company),
    (select max(created_at) from public.product_history      where company_id = p_company),
    (select max(coalesce(updated_at, created_at)) from public.products           where company_id = p_company),
    (select max(coalesce(updated_at, created_at)) from public.warehouse_products where company_id = p_company)
  );
$$;
revoke all on function public.company_last_seen(uuid) from public, anon, authenticated;
grant execute on function public.company_last_seen(uuid) to service_role;

-- ── Empresas candidatas (solo backend) ───────────────────────────────────────
-- Los avisos solo cuentan si son POSTERIORES a la última actividad: si la
-- empresa volvió y luego se volvió a inactivar, los avisos viejos no valen.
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
revoke all on function public.inactive_company_candidates(integer, boolean) from public, anon, authenticated;
grant execute on function public.inactive_company_candidates(integer, boolean) to service_role;

-- ── Marca de aviso enviado (solo backend) ────────────────────────────────────
create or replace function public.mark_inactivity_notice(p_company uuid, p_kind integer)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_kind not in (15, 23) then
    raise exception 'kind debe ser 15 o 23' using errcode = '22023';
  end if;
  insert into public.company_activity (company_id, last_active_at)
  select id, created_at from public.companies where id = p_company
  on conflict (company_id) do nothing;

  update public.company_activity
     set notice_15_at = case when p_kind = 15 then now() else notice_15_at end,
         notice_23_at = case when p_kind = 23 then now() else notice_23_at end,
         updated_at   = now()
   where company_id = p_company;
end;
$$;
revoke all on function public.mark_inactivity_notice(uuid, integer) from public, anon, authenticated;
grant execute on function public.mark_inactivity_notice(uuid, integer) to service_role;

-- ── Última comprobación ANTES de borrar (solo backend) ───────────────────────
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
           public.company_last_seen(c.id) as last_seen
    from public.companies c
    left join public.company_activity a on a.company_id = c.id
    left join public.subscriptions   s on s.company_id = c.id
    where c.id = p_company
  )
  select exists (
    select 1 from x
    where x.last_seen <= now() - make_interval(days => p_delete_days)
      and x.notice_23_at is not null
      and x.notice_23_at >  x.last_seen                                   -- aviso POSTERIOR a la última actividad
      and x.notice_23_at <= now() - make_interval(hours => p_min_notice_hours)
      and not exists (select 1 from public.platform_admins pa where pa.user_id = x.owner_id)
      and not (p_protect_paid
               and x.status = 'active' and x.paid_until is not null and x.paid_until > now())
  );
$$;
revoke all on function public.company_still_deletable(uuid, integer, boolean, integer) from public, anon, authenticated;
grant execute on function public.company_still_deletable(uuid, integer, boolean, integer) to service_role;

-- ── Usuarios que se borrarán con la empresa (solo backend) ───────────────────
-- Devuelve SOLO los ids de la empresa indicada (empleados primero, dueño al
-- final). Falla —y entonces no se borra nada— si algún miembro es administrador
-- de plataforma o es dueño de OTRA empresa: ese usuario no puede arrastrarse.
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
revoke all on function public.company_deletion_members(uuid) from public, anon, authenticated;
grant execute on function public.company_deletion_members(uuid) to service_role;
