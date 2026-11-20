-- ─────────────────────────────────────────────────────────────────────────────
-- 0051_signup_phone.sql — celular del Dueño al crear la cuenta
--
--  · users.phone / companies.phone: celular peruano normalizado (9 dígitos, empieza con 9). NULL = sin dato
--    (cuentas anteriores, empleados y registros con Google).
--  · create_company() recibe p_phone (opcional) y lo guarda en users y companies. Se elimina la firma
--    anterior (text,text) para no dejar una sobrecarga ambigua en PostgREST.
--  · set_my_phone(p_phone): el usuario agrega/cambia/borra SU celular desde "Mis Datos" (si es Dueño,
--    también actualiza la empresa). Sin permisos nuevos: solo toca su propia fila.
-- Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.users     add column if not exists phone text;
alter table public.companies add column if not exists phone text;
alter table public.users     drop constraint if exists users_phone_format;
alter table public.users     add constraint users_phone_format     check (phone is null or phone ~ '^9[0-9]{8}$');
alter table public.companies drop constraint if exists companies_phone_format;
alter table public.companies add constraint companies_phone_format check (phone is null or phone ~ '^9[0-9]{8}$');

-- Normaliza: quita espacios/guiones/paréntesis y el prefijo +51. NULL si está vacío; error si no es un celular válido.
create or replace function public._normalize_pe_phone(p_raw text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare v text := regexp_replace(coalesce(p_raw, ''), '[^0-9]', '', 'g');
begin
  if v = '' then return null; end if;
  if length(v) = 11 and left(v, 2) = '51' then v := substr(v, 3); end if;
  if v !~ '^9[0-9]{8}$' then
    raise exception 'El número de celular no es válido (9 dígitos, empieza con 9).' using errcode = '22023';
  end if;
  return v;
end $$;
revoke all on function public._normalize_pe_phone(text) from public, anon;
grant execute on function public._normalize_pe_phone(text) to authenticated, service_role;

drop function if exists public.create_company(text, text);
create or replace function public.create_company(
  p_company_name text, p_owner_name text default 'Propietario', p_phone text default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_name text := nullif(btrim(p_company_name), '');
  v_owner text := coalesce(nullif(btrim(p_owner_name), ''), 'Propietario');
  v_phone text;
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
  v_phone := public._normalize_pe_phone(p_phone);
  select email into v_email from auth.users where id = v_uid;
  insert into public.companies (id, owner_id, name, plan, country, payment_gateway, currency_code, currency_symbol, phone)
  values (v_uid, v_uid, v_name, 'free', 'PE', 'culqi', 'PEN', 'S/', v_phone);
  insert into public.users (id, company_id, name, email, role, permissions, active, phone)
  values (v_uid, v_uid, v_owner, coalesce(v_email, ''), 'owner', '{}'::jsonb, true, v_phone);
  insert into public.subscriptions (company_id, status, plan, trial_ends_at, payment_gateway, currency_code)
  values (v_uid, 'trial', 'trial', now() + interval '14 days', 'culqi', 'PEN');
  return v_uid;
end;
$$;
revoke all on function public.create_company(text, text, text) from public, anon;
grant execute on function public.create_company(text, text, text) to authenticated, service_role;

-- La firma de 4 parámetros (compatibilidad) sigue delegando; se recrea para fijar su cuerpo a la nueva firma.
create or replace function public.create_company(p_company_name text, p_country text, p_owner_name text, p_owner_email text)
returns uuid language sql security definer set search_path = public, pg_temp as $$
  select public.create_company(p_company_name, p_owner_name, null::text)
$$;
revoke all on function public.create_company(text, text, text, text) from public, anon;
grant execute on function public.create_company(text, text, text, text) to authenticated, service_role;

create or replace function public.set_my_phone(p_phone text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_phone text; v_role text; v_company uuid;
begin
  if v_uid is null then raise exception 'No autenticado.'; end if;
  v_phone := public._normalize_pe_phone(p_phone);       -- vacío → NULL (borra el dato)
  select role, company_id into v_role, v_company from public.users where id = v_uid;
  if not found then raise exception 'Tu cuenta no tiene un perfil.'; end if;
  update public.users set phone = v_phone where id = v_uid;
  if v_role = 'owner' then update public.companies set phone = v_phone where id = v_company; end if;
  return v_phone;
end $$;
revoke all on function public.set_my_phone(text) from public, anon;
grant execute on function public.set_my_phone(text) to authenticated, service_role;

notify pgrst, 'reload schema';
