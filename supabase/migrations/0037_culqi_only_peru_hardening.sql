-- ─────────────────────────────────────────────────────────────────────────────
-- 0037_culqi_only_peru_hardening.sql
--
-- 1) Mercado Pago se elimina: Culqi solo afilia comercios en Perú, así que
--    Invenxio queda solo para empresas peruanas (PE / culqi / PEN / "S/").
-- 2) create_company ya no confía en lo que envía el navegador (país, correo).
-- 3) is_subscription_active ya no permite consultar la suscripción de otra empresa.
-- 4) Los .sql auxiliares (audit_rls_coverage, auditoria_barcode) pasan a supabase/checks/.
--
-- Idempotente. Ejecutar como dueño (SQL editor / CLI): el trigger de facturación
-- no bloquea a roles distintos de authenticated/anon.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1) Datos existentes → Perú / Culqi / soles ------------------------------------
update public.companies
   set country = 'PE', payment_gateway = 'culqi', currency_code = 'PEN', currency_symbol = 'S/'
 where (country, payment_gateway, currency_code, currency_symbol)
       is distinct from ('PE', 'culqi', 'PEN', 'S/');

update public.subscriptions
   set payment_gateway = 'culqi', currency_code = 'PEN'
 where payment_gateway is distinct from 'culqi' or currency_code is distinct from 'PEN';

alter table public.companies drop constraint if exists companies_peru_culqi_only_chk;
alter table public.companies add constraint companies_peru_culqi_only_chk
  check (country = 'PE' and payment_gateway = 'culqi' and currency_code = 'PEN' and currency_symbol = 'S/');

-- NOT VALID: los cobros históricos de Mercado Pago (si existieran) se conservan
-- como evidencia contable, pero no se admiten cobros nuevos.
alter table public.subscription_payments drop constraint if exists subscription_payments_gateway_check;
alter table public.subscription_payments add constraint subscription_payments_gateway_check
  check (gateway = 'culqi') not valid;

-- 2) create_company: país fijo, correo tomado de auth.users, nombres acotados ----
create or replace function public.create_company(
  p_company_name text,
  p_owner_name   text default 'Propietario'
)
returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
  v_name  text := nullif(btrim(p_company_name), '');
  v_owner text := coalesce(nullif(btrim(p_owner_name), ''), 'Propietario');
begin
  if v_uid is null then raise exception 'No autenticado.'; end if;
  if v_name is null or char_length(v_name) > 120 then
    raise exception 'El nombre de la empresa es obligatorio (máx. 120 caracteres).' using errcode = '22023';
  end if;
  if char_length(v_owner) > 120 then
    raise exception 'El nombre del propietario es demasiado largo.' using errcode = '22023';
  end if;

  select email into v_email from auth.users where id = v_uid;

  insert into public.companies (id, owner_id, name, plan, country, payment_gateway, currency_code, currency_symbol)
  values (v_uid, v_uid, v_name, 'free', 'PE', 'culqi', 'PEN', 'S/');

  insert into public.users (id, company_id, name, email, role, permissions, active)
  values (v_uid, v_uid, v_owner, coalesce(v_email, ''), 'owner', '{}'::jsonb, true);

  insert into public.subscriptions (company_id, status, plan, trial_ends_at, payment_gateway, currency_code)
  values (v_uid, 'trial', 'trial', now() + interval '14 days', 'culqi', 'PEN');

  return v_uid;
end;
$$;
revoke all on function public.create_company(text, text) from public, anon;
grant execute on function public.create_company(text, text) to authenticated;

-- 3) is_subscription_active: solo la propia empresa (o contexto de servidor) -----
create or replace function public.is_subscription_active(p_company uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.subscriptions s
    where s.company_id = p_company
      and (auth.uid() is null or public.is_same_company(p_company))
      and (
        (s.status = 'trial'  and s.trial_ends_at is not null and s.trial_ends_at > now())
        or
        (s.status = 'active' and s.paid_until   is not null and s.paid_until   > now())
      )
  );
$$;
revoke all on function public.is_subscription_active(uuid) from public, anon;
grant execute on function public.is_subscription_active(uuid) to authenticated;

-- 4) Trigger de companies: ya no existe la rama "fuera de Perú" -------------------
create or replace function public.enforce_companies_update()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.owner_id <> old.owner_id then
    raise exception 'No se puede cambiar el dueño de la empresa.';
  end if;
  if new.plan <> old.plan then
    raise exception 'El plan solo lo cambia el backend de pagos.';
  end if;
  if (new.country, new.payment_gateway, new.currency_code, new.currency_symbol)
     is distinct from (old.country, old.payment_gateway, old.currency_code, old.currency_symbol) then
    raise exception 'Invenxio solo está disponible para empresas de Perú (Culqi, soles).';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- 5) Compatibilidad de despliegue: el frontend ANTERIOR llama a la firma de 4
--    argumentos. Se conserva como envoltorio que IGNORA país y correo del
--    cliente y delega en la versión segura. Se puede borrar cuando el frontend
--    nuevo esté desplegado:  drop function public.create_company(text,text,text,text);
drop function if exists public.create_company(text, text, text, text);
create function public.create_company(
  p_company_name text, p_country text, p_owner_name text, p_owner_email text
)
returns uuid
language sql security definer
set search_path = public, pg_temp
as $$ select public.create_company(p_company_name, p_owner_name) $$;
revoke all on function public.create_company(text, text, text, text) from public, anon;
grant execute on function public.create_company(text, text, text, text) to authenticated;
