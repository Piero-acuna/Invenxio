-- ─────────────────────────────────────────────────────────────────────────────
-- 0062_basico_one_employee.sql
--
-- El plan Básico pasa de "solo la cuenta Dueño" a 2 usuarios: Dueño + 1 empleado. Completo no cambia (Dueño + 4).
-- Cambia plan_limit(tier,'employees') de Básico 0 → 1 y ajusta los mensajes (singular/plural). El trigger de empleados y
-- plan_change_blockers conservan la lógica de 0058; bajar a Básico exige tener como máximo 1 empleado activo.
-- Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.plan_limit(p_tier text, p_kind text)
returns integer
language sql immutable
set search_path = public, pg_temp
as $$
  select case when p_tier = 'basico' then
           case p_kind when 'products' then 200 when 'locations' then 0 when 'employees' then 1 when 'suppliers' then 0 end
         else
           case p_kind when 'products' then null when 'locations' then 3 when 'employees' then 4 when 'suppliers' then null end
         end;
$$;
revoke all on function public.plan_limit(text, text) from public, anon, authenticated;
grant execute on function public.plan_limit(text, text) to service_role;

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
    raise exception '%', format('Tu plan %s permite hasta %s %s activo%s (%s usuarios contando al Dueño). Desactiva uno para registrar otro.',
      case when public.company_tier(new.company_id) = 'basico' then 'Básico' else 'Completo' end,
      v_max, case when v_max = 1 then 'empleado' else 'empleados' end, case when v_max = 1 then '' else 's' end, v_max + 1)
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_max_employees() from public, anon, authenticated;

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
          else format('Tienes %s empleado%s activo%s y el plan %s permite %s. Desactiva %s para poder cambiar.',
                      v_n, case when v_n = 1 then '' else 's' end, case when v_n = 1 then '' else 's' end, v_name, v_max, v_n - v_max) end);
    end if;
  end if;

  return v_out;
end;
$$;
revoke all on function public.plan_change_blockers(uuid, text) from public, anon, authenticated;
grant execute on function public.plan_change_blockers(uuid, text) to service_role;
