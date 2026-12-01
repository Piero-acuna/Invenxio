-- ─────────────────────────────────────────────────────────────────────────────
-- 0058_plans_basico_completo.sql
--
-- Dos planes de suscripción:
--   Básico   S/ 62.99  hasta 200 productos · sin Almacén · solo alertas de stock · solo la cuenta Dueño · comprobantes
--   Completo S/ 75.99  productos ilimitados · Almacén con 3 ubicaciones · todas las alertas · Dueño + 4 empleados · comprobantes
--
-- El servidor hace cumplir los límites (la interfaz solo avisa). Los números viven en plan_limit() y en
-- src/config/plans.js; tests/sql/plans.pglite.itest.mjs comprueba que coinciden.
--
--   1. subscriptions.tier ('basico' | 'completo'): el plan contratado, aparte de plan/status (estado del pago).
--      Todas las filas existentes (clientes actuales, pruebas gratis y cortesías) quedan en 'completo'.
--      Quienes ya excedan los límites nuevos conservan lo que tienen, pero no pueden AGREGAR más.
--   2. plan_limit / company_tier: fuente única de los límites en SQL.
--   3. Triggers: productos (Básico ≤ 200), Almacén (ubicaciones ≤ 3, no incluido en Básico) y empleados activos
--      (Básico 0, Completo 4; también al reactivar uno). Reemplaza el respaldo de 200 de 0057 (se conserva como tope duro).
--   4. plan_change_blockers: qué impide cambiar a un plan (solo se evalúa cuando el plan cambia, así un cliente
--      que ya excede los límites puede seguir renovando el mismo plan).
--   5. apply_subscription_payment recibe el plan pagado (p_tier), lo guarda y bloquea un cambio de plan imposible.
-- Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1) Plan contratado -----------------------------------------------------------------
alter table public.subscriptions add column if not exists tier text not null default 'completo';
alter table public.subscriptions drop constraint if exists subscriptions_tier_check;
alter table public.subscriptions add constraint subscriptions_tier_check check (tier in ('basico', 'completo'));
comment on column public.subscriptions.tier is
  'Plan contratado: basico | completo. Solo lo escribe el backend (apply_subscription_payment). Pruebas y cortesías = completo.';

alter table public.subscription_payments add column if not exists tier text;
alter table public.subscription_payments drop constraint if exists subscription_payments_tier_check;
alter table public.subscription_payments add constraint subscription_payments_tier_check check (tier is null or tier in ('basico', 'completo'));

-- 2) Límites ----------------------------------------------------------------------------
-- NULL = ilimitado. Un plan desconocido se trata como 'completo' (igual que src/config/plans.js).
create or replace function public.plan_limit(p_tier text, p_kind text)
returns integer
language sql immutable
set search_path = public, pg_temp
as $$
  select case when p_tier = 'basico' then
           case p_kind when 'products' then 200 when 'locations' then 0 when 'employees' then 0 end
         else
           case p_kind when 'products' then null when 'locations' then 3 when 'employees' then 4 end
         end;
$$;

create or replace function public.company_tier(p_company uuid)
returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce((select s.tier from public.subscriptions s where s.company_id = p_company), 'completo');
$$;
revoke all on function public.plan_limit(text, text)  from public, anon, authenticated;
revoke all on function public.company_tier(uuid)      from public, anon, authenticated;
grant execute on function public.plan_limit(text, text) to service_role;
grant execute on function public.company_tier(uuid)     to service_role;

-- 3) Triggers de límites -----------------------------------------------------------------
-- Cada uno toma un lock por empresa y tipo: dos altas simultáneas no pueden esquivar el tope.
create or replace function public.enforce_plan_products()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_max integer;
begin
  v_max := public.plan_limit(public.company_tier(new.company_id), 'products');
  if v_max is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('plan:products:' || new.company_id::text, 0));
  if (select count(*) from public.products where company_id = new.company_id) >= v_max then
    raise exception 'Tu plan Básico permite hasta % productos en tienda. Cambia al plan Completo para agregar más.', v_max
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function public.enforce_plan_warehouse_locations()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_max integer;
begin
  v_max := public.plan_limit(public.company_tier(new.company_id), 'locations');
  if v_max is null then return new; end if;
  if v_max = 0 then
    raise exception 'Tu plan Básico no incluye el módulo Almacén. Cambia al plan Completo para usarlo.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('plan:locations:' || new.company_id::text, 0));
  if (select count(*) from public.warehouse_locations where company_id = new.company_id) >= v_max then
    raise exception 'Tu plan permite hasta % ubicaciones en el Almacén.', v_max using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function public.enforce_plan_warehouse_products()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if public.plan_limit(public.company_tier(new.company_id), 'locations') = 0 then
    raise exception 'Tu plan Básico no incluye el módulo Almacén. Cambia al plan Completo para usarlo.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Empleados: reemplaza a 0057 (mismo nombre de función y de trigger). Cuenta solo los ACTIVOS contra el plan y
-- conserva el tope duro de 200 perfiles de empleado en total (activos o no).
create or replace function public.enforce_max_employees()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_max integer;
begin
  if new.role is distinct from 'empleado' then return new; end if;

  if tg_op = 'INSERT' then
    if (select count(*) from public.users where company_id = new.company_id and role = 'empleado') >= 200 then
      raise exception 'Se alcanzó el máximo de empleados por empresa.' using errcode = 'P0001';
    end if;
  end if;

  -- Un empleado inactivo no ocupa lugar del plan. Al reactivarlo (UPDATE active false→true) sí hay que comprobarlo.
  if coalesce(new.active, true) is not true then return new; end if;
  if tg_op = 'UPDATE' and coalesce(old.active, true) is true then return new; end if;

  v_max := public.plan_limit(public.company_tier(new.company_id), 'employees');
  if v_max is null then return new; end if;
  if v_max = 0 then
    raise exception 'Tu plan Básico es solo para la cuenta del Dueño. Cambia al plan Completo para registrar empleados.'
      using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('plan:employees:' || new.company_id::text, 0));
  if (select count(*) from public.users
       where company_id = new.company_id and role = 'empleado' and active is not false and id <> new.id) >= v_max then
    raise exception 'Tu plan permite hasta % empleados activos (% usuarios contando al Dueño). Desactiva uno para registrar otro.',
      v_max, v_max + 1 using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_plan_products()             from public, anon, authenticated;
revoke all on function public.enforce_plan_warehouse_locations()  from public, anon, authenticated;
revoke all on function public.enforce_plan_warehouse_products()   from public, anon, authenticated;
revoke all on function public.enforce_max_employees()             from public, anon, authenticated;

drop trigger if exists products_plan_limit on public.products;
create trigger products_plan_limit
  before insert on public.products
  for each row execute function public.enforce_plan_products();

drop trigger if exists warehouse_locations_plan_limit on public.warehouse_locations;
create trigger warehouse_locations_plan_limit
  before insert on public.warehouse_locations
  for each row execute function public.enforce_plan_warehouse_locations();

drop trigger if exists warehouse_products_plan_limit on public.warehouse_products;
create trigger warehouse_products_plan_limit
  before insert on public.warehouse_products
  for each row execute function public.enforce_plan_warehouse_products();

drop trigger if exists users_max_employees on public.users;
create trigger users_max_employees
  before insert on public.users
  for each row execute function public.enforce_max_employees();

drop trigger if exists users_max_employees_reactivate on public.users;
create trigger users_max_employees_reactivate
  before update of active on public.users
  for each row when (new.active is true and old.active is distinct from true)
  execute function public.enforce_max_employees();

-- 4) Qué impide pasar a un plan ---------------------------------------------------------------
-- Devuelve un arreglo JSON de {code, current, max, message}. Vacío = se puede. Si el plan pedido es el que la empresa
-- ya tiene, no se evalúa nada (renovar el mismo plan nunca se bloquea por límites).
create or replace function public.plan_change_blockers(p_company uuid, p_tier text)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_out  jsonb := '[]'::jsonb;
  v_name text  := case when p_tier = 'basico' then 'Básico' else 'Completo' end;
  v_n    integer;
  v_max  integer;
begin
  if p_tier not in ('basico', 'completo') then
    raise exception 'Plan desconocido.' using errcode = '22023';
  end if;
  if p_tier = public.company_tier(p_company) then return v_out; end if;

  v_max := public.plan_limit(p_tier, 'products');
  if v_max is not null then
    select count(*) into v_n from public.products where company_id = p_company;
    if v_n > v_max then
      v_out := v_out || jsonb_build_object('code', 'products', 'current', v_n, 'max', v_max,
        'message', format('Tienes %s productos y el plan %s permite %s. Elimina %s para poder cambiar.', v_n, v_name, v_max, v_n - v_max));
    end if;
  end if;

  v_max := public.plan_limit(p_tier, 'locations');
  select count(*) into v_n from public.warehouse_locations where company_id = p_company;
  if v_max = 0 then
    declare v_wp integer;
    begin
      select count(*) into v_wp from public.warehouse_products where company_id = p_company;
      if v_n > 0 or v_wp > 0 then
        v_out := v_out || jsonb_build_object('code', 'warehouse', 'current', v_n + v_wp, 'max', 0,
          'message', format('El plan %s no incluye el módulo Almacén y tienes %s ubicaciones y %s productos en el Almacén. Elimínalos para poder cambiar.', v_name, v_n, v_wp));
      end if;
    end;
  elsif v_max is not null and v_n > v_max then
    v_out := v_out || jsonb_build_object('code', 'locations', 'current', v_n, 'max', v_max,
      'message', format('Tienes %s ubicaciones en el Almacén y el plan %s permite %s.', v_n, v_name, v_max));
  end if;

  v_max := public.plan_limit(p_tier, 'employees');
  if v_max is not null then
    select count(*) into v_n from public.users
      where company_id = p_company and role = 'empleado' and active is not false;
    if v_n > v_max then
      v_out := v_out || jsonb_build_object('code', 'employees', 'current', v_n, 'max', v_max,
        'message', case when v_max = 0
          then format('El plan %s es solo para la cuenta del Dueño y tienes %s empleados activos. Desactívalos para poder cambiar.', v_name, v_n)
          else format('Tienes %s empleados activos y el plan %s permite %s. Desactiva %s para poder cambiar.', v_n, v_name, v_max, v_n - v_max) end);
    end if;
  end if;

  return v_out;
end;
$$;
revoke all on function public.plan_change_blockers(uuid, text) from public, anon, authenticated;
grant execute on function public.plan_change_blockers(uuid, text) to service_role;

-- 5) Aplicar un pago con plan -------------------------------------------------------------------
-- Se reemplaza la firma de 0030 (7 parámetros) por una de 8 con p_tier al final y valor por defecto: las llamadas con
-- 6 o 7 argumentos siguen funcionando. Sin p_tier se usa el plan guardado en el cobro; si tampoco, el que ya tenía la
-- empresa; si tampoco, 'completo'.
drop function if exists public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid);

create or replace function public.apply_subscription_payment(
  p_company      uuid,
  p_gateway      text,
  p_charge_id    text,
  p_amount_cents integer,
  p_currency     text,
  p_days         integer,
  p_payment_id   uuid default null,
  p_tier         text default null
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_pay      public.subscription_payments;
  v_sub      public.subscriptions;
  v_base     timestamptz := now();
  v_new      timestamptz;
  v_tier     text;
  v_blockers jsonb;
  v_has_sub  boolean;
begin
  if p_days is null or p_days < 1 or p_days > 366 then
    raise exception 'Días de suscripción inválidos.' using errcode = '22023';
  end if;
  if p_charge_id is null or btrim(p_charge_id) = '' then
    raise exception 'charge_id es obligatorio.' using errcode = '22023';
  end if;
  if p_gateway not in ('culqi', 'mercadopago') then
    raise exception 'Pasarela desconocida.' using errcode = '22023';
  end if;
  if p_tier is not null and p_tier not in ('basico', 'completo') then
    raise exception 'Plan desconocido.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.companies where id = p_company) then
    raise exception 'La empresa no existe.' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_company::text, 0));

  if p_payment_id is not null then
    select * into v_pay from public.subscription_payments where id = p_payment_id for update;
    if not found or v_pay.company_id <> p_company or v_pay.gateway <> p_gateway then
      raise exception 'El pago no existe o no coincide con la empresa.' using errcode = 'P0002';
    end if;
  else
    insert into public.subscription_payments (company_id, gateway, charge_id, amount_cents, currency_code, status, tier)
    values (p_company, p_gateway, p_charge_id, p_amount_cents, p_currency, 'charged', p_tier)
    on conflict (gateway, charge_id) where charge_id is not null do nothing;
    select * into v_pay from public.subscription_payments
      where gateway = p_gateway and charge_id = p_charge_id for update;
    if v_pay.company_id <> p_company then
      raise exception 'Ese cobro ya pertenece a otra empresa.' using errcode = '42501';
    end if;
  end if;

  if v_pay.status = 'applied' then
    return jsonb_build_object('paid_until', v_pay.paid_until_after, 'already_applied', true);
  end if;
  if v_pay.status = 'refunded' then
    raise exception 'Ese cobro fue reembolsado y no puede activar la suscripción.' using errcode = '42501';
  end if;

  select * into v_sub from public.subscriptions where company_id = p_company for update;
  v_has_sub := found;
  v_tier := coalesce(p_tier, v_pay.tier, case when v_has_sub then v_sub.tier end, 'completo');

  -- Cambio de plan: si la empresa no cumple los límites del nuevo plan, no se activa (la API ya lo comprobó antes
  -- de cobrar; esto es la red de seguridad y, si salta, la API reembolsa).
  v_blockers := public.plan_change_blockers(p_company, v_tier);
  if jsonb_array_length(v_blockers) > 0 then
    raise exception 'No se puede cambiar al plan %: %',
      case when v_tier = 'basico' then 'Básico' else 'Completo' end, v_blockers->0->>'message' using errcode = 'P0001';
  end if;

  if v_has_sub and v_sub.status = 'active' and v_sub.paid_until is not null and v_sub.paid_until > v_base then
    v_base := v_sub.paid_until;
  end if;
  v_new := v_base + make_interval(days => p_days);

  insert into public.subscriptions
    (company_id, status, plan, tier, paid_until, last_payment_at, last_charge_id, payment_gateway, currency_code, updated_at)
  values
    (p_company, 'active', 'monthly', v_tier, v_new, now(), p_charge_id, p_gateway, p_currency, now())
  on conflict (company_id) do update set
    status          = 'active',
    plan            = 'monthly',
    tier            = excluded.tier,
    paid_until      = excluded.paid_until,
    last_payment_at = excluded.last_payment_at,
    last_charge_id  = excluded.last_charge_id,
    payment_gateway = excluded.payment_gateway,
    currency_code   = excluded.currency_code,
    updated_at      = now();

  update public.subscription_payments set
    status           = 'applied',
    charge_id        = p_charge_id,
    amount_cents     = coalesce(amount_cents, p_amount_cents),
    currency_code    = coalesce(currency_code, p_currency),
    tier             = v_tier,
    paid_until_after = v_new,
    error            = null,
    updated_at       = now()
  where id = v_pay.id;

  insert into public.subscription_audit (company_id, action, actor_user_id, details)
  values (p_company, 'payment_applied', null, jsonb_build_object(
    'payment_id', v_pay.id, 'gateway', p_gateway, 'charge_id', p_charge_id,
    'days', p_days, 'paid_until_before', v_sub.paid_until, 'paid_until_after', v_new,
    'tier_before', v_sub.tier, 'tier_after', v_tier));

  return jsonb_build_object('paid_until', v_new, 'already_applied', false, 'tier', v_tier);
end;
$$;

revoke all on function public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid, text) to service_role;
