-- ─────────────────────────────────────────────────────────────────────────────
-- 0059_plan_change_converts_remaining_days.sql
--
-- Cierra un hueco de 0058: al cambiar de plan, los días ya pagados se sumaban TAL CUAL al plan nuevo. Quien prepagaba
-- varios meses de Básico (S/ 62.99) y luego pagaba UN mes de Completo (S/ 75.99) quedaba con todo en Completo.
-- Ahora el tiempo que queda se convierte por valor: días_nuevos = días_restantes × precio_viejo / precio_nuevo
-- (subir de plan acorta lo que queda; bajar lo alarga) y después se suman los días del pago. Renovar el mismo plan
-- sigue sumando días sin conversión. Los precios viven en plan_price_cents() y en src/config/plans.js (una prueba
-- comprueba que coinciden). Idempotente; misma firma que 0058.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.plan_price_cents(p_tier text)
returns integer
language sql immutable
set search_path = public, pg_temp
as $$ select case when p_tier = 'basico' then 6299 else 7599 end; $$;
revoke all on function public.plan_price_cents(text) from public, anon, authenticated;
grant execute on function public.plan_price_cents(text) to service_role;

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
  v_converted boolean := false;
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
    if v_sub.tier is distinct from v_tier then
      -- Cambio de plan con días ya pagados: el tiempo que queda se CONVIERTE al precio del plan nuevo (mismo valor,
      -- distinto número de días). Sin esto, pagar varios meses de Básico y luego un solo mes de Completo dejaría
      -- todo lo prepagado en Completo (y al revés, bajar de plan regalaría días de más).
      v_base := v_base + (v_sub.paid_until - v_base)
                         * public.plan_price_cents(v_sub.tier) / public.plan_price_cents(v_tier);
      v_converted := true;
    else
      v_base := v_sub.paid_until;
    end if;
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
    'tier_before', v_sub.tier, 'tier_after', v_tier, 'days_converted', v_converted));

  return jsonb_build_object('paid_until', v_new, 'already_applied', false, 'tier', v_tier);
end;
$$;

revoke all on function public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.apply_subscription_payment(uuid, text, text, integer, text, integer, uuid, text) to service_role;
