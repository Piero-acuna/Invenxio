-- ═══════════════════════════════════════════════════════════════════════════
-- 0030_subscription_payments_and_audited_grants.sql
--
-- HALLAZGO #6 (auditoría) — Culqi y renovaciones:
--   a) Si el cobro salía bien pero fallaba el upsert, el cliente pagaba sin
--      acceso y no quedaba ningún registro del cobro.
--   b) Cada pago fijaba paid_until = ahora + 30 días: pagar con 10 días
--      pendientes regalaba 10 días a la pasarela (se perdían).
--   c) culqi-charge no comprobaba que la empresa fuera de Perú, y el dueño
--      puede editar companies.country / payment_gateway / currency_code
--      (companies_update = is_owner) justo antes de pagar → pagar S/ 62.99
--      en vez de US$ 39.99.
-- HALLAZGO #7 — grant-access:
--   • sobrescribía paid_until con ahora + N (podía ACORTAR un plan pagado) y
--     pisaba plan con 'cortesia';
--   • no dejaba registro de quién concedió qué ni por qué.
--
-- CORRECCIÓN
--   1. subscription_payments: libro de pagos. Se inserta 'pending' ANTES de
--      cobrar (unique por token de la pasarela → un token no se procesa dos
--      veces) y se cierra al activar. Si algo falla queda rastro para conciliar.
--   2. apply_subscription_payment(): aplica el pago de forma ATÓMICA e
--      IDEMPOTENTE por (pasarela, charge_id). Suma 30 días sobre lo que reste
--      (no reinicia). Bajo un lock por empresa: webhooks duplicados o pagos
--      simultáneos no pueden regalar ni perder días.
--   3. grant_subscription_days(): suma días (nunca acorta), conserva el plan de
--      pago vigente, exige actor + motivo y limita a 365 días.
--   4. subscription_audit: bitácora append-only (UPDATE/DELETE prohibidos).
--   5. platform_admins: quién puede llamar a api/grant-access (reemplaza al
--      ADMIN_SECRET compartido por identidad individual).
--   6. Trigger: tras el primer pago, el cliente ya no puede cambiar
--      country / payment_gateway / currency_* de su empresa.
--
-- Solo service_role (los endpoints /api) puede ejecutar las funciones y
-- escribir estas tablas. Es idempotente (create if not exists / or replace).
-- ═══════════════════════════════════════════════════════════════════════════

-- 1) Libro de pagos -----------------------------------------------------------
-- Sin FK a companies a propósito: el historial de cobros debe sobrevivir al
-- borrado de una empresa/usuario (contabilidad y reclamos).
create table if not exists public.subscription_payments (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid        not null,
  gateway          text        not null check (gateway in ('culqi', 'mercadopago')),
  token_id         text,
  charge_id        text,
  amount_cents     integer,
  currency_code    text,
  status           text        not null default 'pending'
                   check (status in ('pending', 'charged', 'applied', 'failed',
                                     'unknown', 'refunded', 'refund_failed')),
  error            text,
  paid_until_after timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create unique index if not exists subscription_payments_gateway_token_uq
  on public.subscription_payments (gateway, token_id) where token_id is not null;
create unique index if not exists subscription_payments_gateway_charge_uq
  on public.subscription_payments (gateway, charge_id) where charge_id is not null;
create index if not exists subscription_payments_company_idx
  on public.subscription_payments (company_id, created_at desc);
-- Para conciliar: cobros que no terminaron bien.
create index if not exists subscription_payments_attention_idx
  on public.subscription_payments (created_at)
  where status in ('pending', 'charged', 'unknown', 'refund_failed');

alter table public.subscription_payments enable row level security;
revoke all on public.subscription_payments from anon, authenticated;
grant select on public.subscription_payments to authenticated;
drop policy if exists subscription_payments_select on public.subscription_payments;
create policy subscription_payments_select on public.subscription_payments
  for select to authenticated
  using (public.is_owner(company_id));          -- el Dueño ve su propio historial

-- 2) Bitácora append-only -------------------------------------------------------
create table if not exists public.subscription_audit (
  id            bigint generated always as identity primary key,
  company_id    uuid        not null,
  action        text        not null,
  actor_user_id uuid,
  details       jsonb       not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists subscription_audit_company_idx
  on public.subscription_audit (company_id, created_at desc);

alter table public.subscription_audit enable row level security;
revoke all on public.subscription_audit from anon, authenticated;

create or replace function public.subscription_audit_immutable()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'subscription_audit es de solo inserción.';
end;
$$;
drop trigger if exists trg_subscription_audit_immutable on public.subscription_audit;
create trigger trg_subscription_audit_immutable
  before update or delete on public.subscription_audit
  for each row execute function public.subscription_audit_immutable();

-- 3) Administradores de plataforma (quién puede conceder acceso) -----------------
create table if not exists public.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from anon, authenticated;
-- Permisos explícitos del rol que usan los endpoints /api (no depender de privilegios por defecto).
-- subscription_audit no necesita ninguno: solo la escriben las funciones SECURITY DEFINER.
grant select, insert, update on public.subscription_payments to service_role;
grant select                  on public.platform_admins       to service_role;

comment on table public.platform_admins is
  'Usuarios autorizados a usar api/grant-access. Alta manual: insert into platform_admins(user_id, note) select id, ''tu nombre'' from auth.users where email = ''...'';';

-- 4) Aplicar un pago: atómico, idempotente, suma días ----------------------------
create or replace function public.apply_subscription_payment(
  p_company      uuid,
  p_gateway      text,
  p_charge_id    text,
  p_amount_cents integer,
  p_currency     text,
  p_days         integer,
  p_payment_id   uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_pay  public.subscription_payments;
  v_sub  public.subscriptions;
  v_base timestamptz := now();
  v_new  timestamptz;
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
  if not exists (select 1 from public.companies where id = p_company) then
    raise exception 'La empresa no existe.' using errcode = 'P0002';
  end if;

  -- Serializa TODO lo de facturación de esta empresa (cubre también el caso de
  -- empresa sin fila en subscriptions, donde un FOR UPDATE no tendría qué bloquear).
  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_company::text, 0));

  -- Fila del libro de pagos
  if p_payment_id is not null then
    select * into v_pay from public.subscription_payments where id = p_payment_id for update;
    if not found or v_pay.company_id <> p_company or v_pay.gateway <> p_gateway then
      raise exception 'El pago no existe o no coincide con la empresa.' using errcode = 'P0002';
    end if;
  else
    insert into public.subscription_payments (company_id, gateway, charge_id, amount_cents, currency_code, status)
    values (p_company, p_gateway, p_charge_id, p_amount_cents, p_currency, 'charged')
    on conflict (gateway, charge_id) where charge_id is not null do nothing;
    select * into v_pay from public.subscription_payments
      where gateway = p_gateway and charge_id = p_charge_id for update;
    if v_pay.company_id <> p_company then
      raise exception 'Ese cobro ya pertenece a otra empresa.' using errcode = '42501';
    end if;
  end if;

  -- Idempotencia: el mismo cobro nunca extiende dos veces.
  if v_pay.status = 'applied' then
    return jsonb_build_object('paid_until', v_pay.paid_until_after, 'already_applied', true);
  end if;
  if v_pay.status = 'refunded' then
    raise exception 'Ese cobro fue reembolsado y no puede activar la suscripción.' using errcode = '42501';
  end if;

  -- Suma sobre lo que reste (si sigue vigente); si venció, desde ahora.
  select * into v_sub from public.subscriptions where company_id = p_company for update;
  if found and v_sub.status = 'active' and v_sub.paid_until is not null and v_sub.paid_until > v_base then
    v_base := v_sub.paid_until;
  end if;
  v_new := v_base + make_interval(days => p_days);

  insert into public.subscriptions
    (company_id, status, plan, paid_until, last_payment_at, last_charge_id, payment_gateway, currency_code, updated_at)
  values
    (p_company, 'active', 'monthly', v_new, now(), p_charge_id, p_gateway, p_currency, now())
  on conflict (company_id) do update set
    status          = 'active',
    plan            = 'monthly',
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
    paid_until_after = v_new,
    error            = null,
    updated_at       = now()
  where id = v_pay.id;

  insert into public.subscription_audit (company_id, action, actor_user_id, details)
  values (p_company, 'payment_applied', null, jsonb_build_object(
    'payment_id', v_pay.id, 'gateway', p_gateway, 'charge_id', p_charge_id,
    'days', p_days, 'paid_until_before', v_sub.paid_until, 'paid_until_after', v_new));

  return jsonb_build_object('paid_until', v_new, 'already_applied', false);
end;
$$;

-- 5) Conceder días: suma, nunca acorta, con actor y motivo --------------------------
create or replace function public.grant_subscription_days(
  p_company uuid,
  p_days    integer,
  p_actor   uuid,
  p_reason  text
)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_sub  public.subscriptions;
  v_base timestamptz := now();
  v_new  timestamptz;
  v_plan text;
begin
  if p_days is null or p_days < 1 or p_days > 365 then
    raise exception 'dias debe estar entre 1 y 365.' using errcode = '22023';
  end if;
  if p_actor is null then
    raise exception 'Se requiere el usuario que concede el acceso.' using errcode = '22023';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'Se requiere un motivo (mínimo 3 caracteres).' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('billing:' || p_company::text, 0));

  select * into v_sub from public.subscriptions where company_id = p_company for update;
  if not found then
    raise exception 'No existe una suscripción para la empresa.' using errcode = 'P0002';
  end if;

  if v_sub.status = 'active' and v_sub.paid_until is not null and v_sub.paid_until > v_base then
    v_base := v_sub.paid_until;
  elsif v_sub.status = 'trial' and v_sub.trial_ends_at is not null and v_sub.trial_ends_at > v_base then
    v_base := v_sub.trial_ends_at;
  end if;
  v_new := v_base + make_interval(days => p_days);

  -- Un cliente que paga conserva su plan; solo los demás pasan a 'cortesia'.
  v_plan := case
              when v_sub.status = 'active' and v_sub.paid_until > now() and v_sub.plan <> 'cortesia'
                then v_sub.plan
              else 'cortesia'
            end;

  update public.subscriptions set
    status              = 'active',
    plan                = v_plan,
    paid_until          = v_new,
    granted_manually_at = now(),
    updated_at          = now()
  where company_id = p_company;

  insert into public.subscription_audit (company_id, action, actor_user_id, details)
  values (p_company, 'access_granted', p_actor, jsonb_build_object(
    'days', p_days, 'reason', btrim(p_reason),
    'before', jsonb_build_object('status', v_sub.status, 'plan', v_sub.plan,
                                 'paid_until', v_sub.paid_until, 'trial_ends_at', v_sub.trial_ends_at),
    'after',  jsonb_build_object('status', 'active', 'plan', v_plan, 'paid_until', v_new)));

  return jsonb_build_object('paid_until', v_new, 'plan', v_plan);
end;
$$;

-- Solo los endpoints /api (service_role) pueden ejecutarlas.
revoke all on function public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid) from public, anon, authenticated;
revoke all on function public.grant_subscription_days(uuid, integer, uuid, text)                          from public, anon, authenticated;
grant execute on function public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid) to service_role;
grant execute on function public.grant_subscription_days(uuid, integer, uuid, text)                          to service_role;

-- 6) País / pasarela / moneda: inmutables tras el primer pago -------------------------
-- (errcode por defecto P0001: la UI muestra este mensaje tal cual.)
create or replace function public.lock_company_billing_fields()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;                               -- service_role / SQL editor
  end if;

  if (new.country, new.payment_gateway, new.currency_code, new.currency_symbol)
     is distinct from
     (old.country, old.payment_gateway, old.currency_code, old.currency_symbol) then
    if exists (select 1 from public.subscription_payments
               where company_id = old.id
                 and status in ('applied', 'charged', 'unknown', 'refund_failed'))
       or exists (select 1 from public.subscriptions
                  where company_id = old.id and last_payment_at is not null) then
      raise exception 'El país y la moneda no se pueden cambiar después del primer pago. Contacta a soporte.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_companies_lock_billing_fields on public.companies;
create trigger trg_companies_lock_billing_fields
  before update on public.companies
  for each row execute function public.lock_company_billing_fields();

-- ── Operación (ejecutar a mano) ────────────────────────────────────────────────────
-- 1) Dar de alta a quien podrá conceder acceso:
--      insert into public.platform_admins (user_id, note)
--      select id, 'Soporte — Tu Nombre' from auth.users where email = 'tu@correo.com';
-- 2) Conciliación: cobros que requieren atención (pendientes/sin activar/sin reembolsar):
--      select id, company_id, gateway, charge_id, status, error, created_at
--      from public.subscription_payments
--      where status in ('pending','charged','unknown','refund_failed')
--        and created_at < now() - interval '10 minutes'
--      order by created_at;
--    Un cobro 'charged' se activa re-ejecutando apply_subscription_payment con su charge_id.
-- 3) Quién concedió qué:
--      select created_at, company_id, actor_user_id, details from public.subscription_audit
--      where action = 'access_granted' order by created_at desc;
