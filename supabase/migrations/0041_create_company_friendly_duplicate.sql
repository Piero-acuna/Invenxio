-- 0041: create_company devuelve un error claro si el usuario ya tiene empresa
-- (antes: "duplicate key value violates unique constraint companies_pkey").
create or replace function public.create_company(p_company_name text, p_owner_name text default 'Propietario')
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_name text := nullif(btrim(p_company_name), '');
  v_owner text := coalesce(nullif(btrim(p_owner_name), ''), 'Propietario');
begin
  if v_uid is null then raise exception 'No autenticado.'; end if;
  if exists (select 1 from public.companies where id = v_uid) or exists (select 1 from public.users where id = v_uid) then
    raise exception 'Tu cuenta ya tiene una empresa registrada.' using errcode = '23505';
  end if;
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
