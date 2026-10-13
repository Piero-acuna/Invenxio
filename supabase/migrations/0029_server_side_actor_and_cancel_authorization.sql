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
--  C1. cancel_sale() (devuelve stock y marca la venta cancelada) la podía
--      ejecutar cualquiera con registrar_ventas.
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

drop trigger if exists trg_20_stamp_actor on public.sales;
create trigger trg_20_stamp_actor before insert on public.sales
  for each row execute function public.stamp_actor_name('created_by');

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

-- ── 3. cancel_sale(): solo con 'eliminar_registros' (o Dueño) ───────────────
-- (cancel_supplier_sale conserva gestionar_proveedores: es el permiso de quien
--  crea esas ventas y la UI no pide otro; su bypass real era el UPDATE directo,
--  cerrado arriba.)
create or replace function public.cancel_sale(
  p_company     uuid,
  p_sale_id     uuid,
  p_user_name   text,
  p_client_date date default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_sale  public.sales;
  v_item  public.sale_items;
  v_stock numeric; v_min_stock numeric; v_new_stock numeric;
  v_date  date := coalesce(p_client_date, current_date);
begin
  if not public.has_perm(p_company, 'eliminar_registros') then
    raise exception 'No autorizado: cancelar una venta requiere el permiso eliminar_registros.';
  end if;

  select * into v_sale from public.sales where id = p_sale_id and company_id = p_company for update;
  if not found then raise exception 'Venta no encontrada.'; end if;
  if v_sale.status = 'cancelada' then return; end if;

  for v_item in select * from public.sale_items where sale_id = p_sale_id loop
    if v_item.product_id is not null then
      select stock, min_stock into v_stock, v_min_stock
        from public.products where id = v_item.product_id and company_id = p_company for update;
      if found then
        v_new_stock := v_stock + v_item.qty_base;
        update public.products
          set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
          where id = v_item.product_id;
        insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
          values (p_company, v_item.product_id, v_date, 'Devolución por venta cancelada', v_item.qty_base, p_user_name, 'Venta ' || p_sale_id);
      end if;
    end if;
  end loop;

  update public.sales set status = 'cancelada', updated_at = now() where id = p_sale_id;
end;
$$;
revoke all on function public.cancel_sale(uuid,uuid,text,date) from public, anon;
grant execute on function public.cancel_sale(uuid,uuid,text,date) to authenticated;
