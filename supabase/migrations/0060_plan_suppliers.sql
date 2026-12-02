-- ─────────────────────────────────────────────────────────────────────────────
-- 0060_plan_suppliers.sql
--
-- El módulo Proveedores tampoco está incluido en el plan Básico (se ve, pero no se usa). El servidor lo hace cumplir:
-- en Básico no se pueden crear proveedores ni ventas a proveedor. Quien ya tenía datos (p. ej. bajó de plan) los conserva;
-- no se bloquea el cambio de plan por ellos. Misma idea que el Almacén en 0058. Idempotente.
--   plan_limit(tier, 'suppliers'): 0 = no incluido, NULL = incluido.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.plan_limit(p_tier text, p_kind text)
returns integer
language sql immutable
set search_path = public, pg_temp
as $$
  select case when p_tier = 'basico' then
           case p_kind when 'products' then 200 when 'locations' then 0 when 'employees' then 0 when 'suppliers' then 0 end
         else
           case p_kind when 'products' then null when 'locations' then 3 when 'employees' then 4 when 'suppliers' then null end
         end;
$$;
revoke all on function public.plan_limit(text, text) from public, anon, authenticated;
grant execute on function public.plan_limit(text, text) to service_role;

create or replace function public.enforce_plan_suppliers()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if public.plan_limit(public.company_tier(new.company_id), 'suppliers') = 0 then
    raise exception 'Tu plan Básico no incluye el módulo Proveedores. Cambia al plan Completo para usarlo.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists suppliers_plan_limit on public.suppliers;
create trigger suppliers_plan_limit
  before insert on public.suppliers
  for each row execute function public.enforce_plan_suppliers();

drop trigger if exists supplier_sales_plan_limit on public.supplier_sales;
create trigger supplier_sales_plan_limit
  before insert on public.supplier_sales
  for each row execute function public.enforce_plan_suppliers();

-- Función de trigger: no debe poder ejecutarla nadie desde la API (se me pasó el revoke en la primera versión).
revoke all on function public.enforce_plan_suppliers() from public, anon, authenticated;
