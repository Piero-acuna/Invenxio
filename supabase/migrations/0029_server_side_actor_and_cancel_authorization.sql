-- ═══════════════════════════════════════════════════════════════════════════
-- 0029_server_side_actor_and_cancel_authorization.sql
--
-- RECONSTRUIDA (referenciada en tests/sql/run.sh). Idempotente.
--
-- HALLAZGOS (reproducidos):
--  S1. El "quién hizo esto" (transactions.created_by, product_history.user_name,
--      warehouse_movements.user_name, sales.created_by) viene del parámetro
--      p_user_name que manda el NAVEGADOR. Un cajero registra una venta
--      diciendo ser "Dueño A" y queda así en el historial de auditoría.
--  T2. supplier_sales_update (gestionar_proveedores) permitía UPDATE directo de
--      CUALQUIER columna: total=0.01, qty=99 y status='Cancelado' SIN devolver
--      el stock al almacén (la devolución solo la hace cancel_supplier_sale).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Actor sellado por el servidor ────────────────────────────────────────
-- Un trigger BEFORE INSERT sobrescribe la columna del actor con el nombre real
-- del perfil de quien está autenticado (auth.uid()), ignorando lo que mande el
-- cliente. Cubre RPC actuales/futuras e inserts directos. service_role (sin
-- uid) conserva el valor recibido.
create or replace function public.stamp_actor_name()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_name text;
begin
  if auth.uid() is null then
    return new;
  end if;

  select u.name into v_name
    from public.users u
   where u.id = auth.uid() and u.company_id = new.company_id;

  if v_name is not null then
    new := jsonb_populate_record(new, jsonb_build_object(tg_argv[0], v_name));
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_actor_name() from public, anon;

drop trigger if exists trg_20_stamp_actor on public.transactions;
create trigger trg_20_stamp_actor before insert on public.transactions
  for each row execute function public.stamp_actor_name('created_by');

drop trigger if exists trg_20_stamp_actor on public.product_history;
create trigger trg_20_stamp_actor before insert on public.product_history
  for each row execute function public.stamp_actor_name('user_name');

drop trigger if exists trg_20_stamp_actor on public.warehouse_movements;
create trigger trg_20_stamp_actor before insert on public.warehouse_movements
  for each row execute function public.stamp_actor_name('user_name');

-- ── 2. supplier_sales: sin edición libre desde el cliente ───────────────────
-- Un UPDATE directo solo puede cambiar `note` y mover el estado entre estados
-- NO cancelados (p. ej. Pendiente → Entregado, que usa la UI). Cancelar (o
-- "des-cancelar") exige cancel_supplier_sale(), que mueve el stock.
create or replace function public.supplier_sales_guard_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;   -- RPC SECURITY DEFINER / service_role / SQL editor
  end if;

  if (new.id, new.company_id, new.supplier, new.supplier_id, new.product, new.description,
      new.sku, new.qty, new.pack_name, new.pack_qty, new.unit_price, new.total,
      new.warehouse_product_id, new.location_id, new.location_name, new.date)
     is distinct from
     (old.id, old.company_id, old.supplier, old.supplier_id, old.product, old.description,
      old.sku, old.qty, old.pack_name, old.pack_qty, old.unit_price, old.total,
      old.warehouse_product_id, old.location_id, old.location_name, old.date) then
    raise exception 'Una venta a proveedor registrada no se edita: cancélala y registra una nueva.'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status
     and (new.status = 'Cancelado' or old.status = 'Cancelado') then
    raise exception 'Para cancelar una venta a proveedor usa "Cancelar": devuelve el stock al almacén.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;
revoke all on function public.supplier_sales_guard_update() from public, anon;

drop trigger if exists trg_10_supplier_sales_guard_update on public.supplier_sales;
create trigger trg_10_supplier_sales_guard_update
  before update on public.supplier_sales
  for each row execute function public.supplier_sales_guard_update();

-- (cancel_sale() ya no existe: la venta de tienda es un movimiento en `transactions`
--  y la anulación de ventas a proveedores va por cancel_supplier_sale().)
