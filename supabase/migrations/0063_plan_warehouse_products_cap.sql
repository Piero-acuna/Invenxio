-- ─────────────────────────────────────────────────────────────────────────────
-- 0063_plan_warehouse_products_cap.sql
--
-- El Almacén (plan Completo) admite hasta 300 productos de almacén. Quien ya tenga más los conserva, pero no puede agregar
-- más (igual que los demás límites). Básico sigue sin Almacén. Idempotente.
--   plan_limit(tier, 'warehouse_products'): Básico 0 (no incluido), Completo 300.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.plan_limit(p_tier text, p_kind text)
returns integer
language sql immutable
set search_path = public, pg_temp
as $$
  select case when p_tier = 'basico' then
           case p_kind when 'products' then 200 when 'locations' then 0 when 'employees' then 1 when 'suppliers' then 0
                       when 'warehouse_products' then 0 end
         else
           case p_kind when 'products' then null when 'locations' then 3 when 'employees' then 4 when 'suppliers' then null
                       when 'warehouse_products' then 300 end
         end;
$$;
revoke all on function public.plan_limit(text, text) from public, anon, authenticated;
grant execute on function public.plan_limit(text, text) to service_role;

create or replace function public.enforce_plan_warehouse_products()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_max integer;
begin
  v_max := public.plan_limit(public.company_tier(new.company_id), 'warehouse_products');
  if v_max is null then return new; end if;
  if v_max = 0 then
    raise exception 'Tu plan Básico no incluye el módulo Almacén. Cambia al plan Completo para usarlo.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('plan:warehouse_products:' || new.company_id::text, 0));
  if (select count(*) from public.warehouse_products where company_id = new.company_id) >= v_max then
    raise exception 'Tu plan permite hasta % productos en el Almacén. Elimina alguno para agregar más.', v_max
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_plan_warehouse_products() from public, anon, authenticated;
