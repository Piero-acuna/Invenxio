-- ═══════════════════════════════════════════════════════════════════════════
-- 0027_enforce_subscription_on_writes.sql
--
-- RECONSTRUIDA (referenciada en tests/sql/run.sh). Idempotente.
--
-- HALLAZGO: la suscripción solo se validaba en el alta de empleados (0018) y
-- en la UI (PaywallScreen). Con la suscripción VENCIDA, cualquier usuario
-- seguía escribiendo datos llamando directo a las RPC (record_sale,
-- record_purchase, adjust_product_stock...) o a las tablas por PostgREST.
-- REPRODUCIDO: record_sale e INSERT en products funcionan con la empresa
-- expirada.
--
-- Arreglo: un trigger BEFORE INSERT/UPDATE/DELETE en cada tabla de negocio.
-- Se usa un trigger (y no tocar cada RPC) porque los triggers también se
-- disparan DENTRO de las funciones SECURITY DEFINER, así que cubre de una vez
-- las RPC actuales y las futuras, y los INSERT/UPDATE/DELETE directos.
--
-- · Las LECTURAS siguen permitidas (el cliente puede ver/exportar sus datos).
-- · public.users NO se bloquea: el Dueño debe poder desactivar empleados aun
--   con la suscripción vencida.
-- · service_role / SQL editor / migraciones (auth.uid() IS NULL) no se
--   bloquean: son procesos del propio sistema (webhooks de pago, soporte).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.enforce_subscription_active_on_write()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_company uuid;
begin
  if auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  v_company := case when tg_op = 'DELETE' then old.company_id else new.company_id end;

  if not public.is_subscription_active(v_company) then
    raise exception 'La suscripción de esta empresa no está activa. Renueva tu plan para registrar o modificar datos.'
      using errcode = '42501';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.enforce_subscription_active_on_write() from public, anon;

do $$
declare
  t text;
begin
  foreach t in array array[
    'products', 'product_history', 'product_presentations', 'product_expiry_lots',
    'suppliers', 'transactions', 'supplier_sales',
    'sales', 'sale_items',
    'warehouse_locations', 'warehouse_stock', 'warehouse_movements', 'warehouse_products',
    'invoice_counters'
  ]
  loop
    execute format('drop trigger if exists trg_00_require_active_subscription on public.%I', t);
    execute format(
      'create trigger trg_00_require_active_subscription
         before insert or update or delete on public.%I
         for each row execute function public.enforce_subscription_active_on_write()', t);
  end loop;
end $$;
