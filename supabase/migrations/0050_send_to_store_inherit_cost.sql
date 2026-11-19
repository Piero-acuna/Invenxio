-- ─────────────────────────────────────────────────────────────────────────────
-- 0050_send_to_store_inherit_cost.sql — "Enviar a Tienda" hereda el costo del lote de almacén
--
-- Al enviar N empaques de Almacén a un producto de Tienda se calcula el costo de lo consumido
-- (FIFO sobre los lotes de almacén: primero el stock sin lote, luego el lote más antiguo con
-- remanente), se divide entre las unidades por empaque y la Tienda recibe un LOTE propio
-- (purchase_lots, catalog 'inventario') con ese costo unitario. El costo promedio del producto de
-- tienda se recalcula solo (0049) sobre el stock realmente disponible → margen real en el POS.
-- Misma firma que antes (CREATE OR REPLACE): no cambia la API ni los permisos.
-- ─────────────────────────────────────────────────────────────────────────────

-- Costo POR EMPAQUE de consumir p_qty del almacén (FIFO). NULL si no hay ningún dato de costo.
create or replace function public._warehouse_consume_cost(p_company uuid, p_product uuid, p_qty numeric)
returns numeric language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_stock numeric; v_rem_sum numeric; v_legacy numeric; v_legacy_cost numeric; v_wh_cost numeric;
  v_need numeric := p_qty; v_val numeric := 0; v_take numeric; r record; v_has boolean := false;
begin
  if p_qty is null or p_qty <= 0 then return null; end if;
  select cost into v_wh_cost from public.warehouse_products where id = p_product and company_id = p_company;
  select coalesce(sum(qty), 0) into v_stock from public.warehouse_stock where company_id = p_company and product_id = p_product;
  select coalesce(sum(remaining_qty), 0) into v_rem_sum from public.purchase_lots
    where company_id = p_company and catalog = 'almacen' and product_id = p_product;
  select coalesce(prev_unit_cost, unit_cost) into v_legacy_cost from public.purchase_lots
    where company_id = p_company and catalog = 'almacen' and product_id = p_product
    order by received_at asc, created_at asc limit 1;
  v_has := found;
  if not v_has then return nullif(v_wh_cost, 0); end if;

  v_legacy := greatest(v_stock - v_rem_sum, 0);          -- stock anterior a los lotes: sale primero
  v_take := least(v_need, v_legacy);
  v_val := v_val + v_take * coalesce(v_legacy_cost, 0);
  v_need := v_need - v_take;
  for r in select remaining_qty, unit_cost from public.purchase_lots
           where company_id = p_company and catalog = 'almacen' and product_id = p_product and remaining_qty > 0
           order by received_at asc, created_at asc
  loop
    exit when v_need <= 0;
    v_take := least(v_need, r.remaining_qty);
    v_val := v_val + v_take * r.unit_cost;
    v_need := v_need - v_take;
  end loop;
  if p_qty - v_need <= 0 then return nullif(v_wh_cost, 0); end if;
  return round(v_val / (p_qty - v_need), 4);
end $$;
revoke all on function public._warehouse_consume_cost(uuid, uuid, numeric) from public, anon, authenticated;

create or replace function public.send_warehouse_to_inventory(
  p_company uuid, p_warehouse_product_id uuid, p_warehouse_product_name text, p_sku text,
  p_location_id uuid, p_location_name text, p_pack_count numeric, p_pack_name text,
  p_unit_qty numeric,            -- ya NO se usa (se recalcula con el pack_qty real); se deja por la firma
  p_store_product_id uuid, p_store_product_name text, p_reason text, p_user_name text,
  p_client_date date default null, p_client_time text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_stock numeric; v_min_stock numeric; v_new_stock numeric; v_movement_id uuid;
  v_pack_qty numeric; v_unit_qty numeric;
  v_store_cost numeric; v_store_price numeric; v_last_lot numeric; v_baseline numeric;
  v_pack_cost numeric; v_unit_cost numeric; v_unit_type text;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
begin
  if not public.has_perm(p_company,'gestionar_almacen') then
    raise exception 'No autorizado.';
  end if;

  select pack_qty into v_pack_qty
    from public.warehouse_products where id = p_warehouse_product_id and company_id = p_company;
  if not found then raise exception 'El producto de almacén ya no existe.'; end if;
  v_unit_qty := p_pack_count * coalesce(v_pack_qty, 1);

  -- Costo del lote que se consume, ANTES de descontar el stock (el descuento recalcula los remanentes).
  v_pack_cost := public._warehouse_consume_cost(p_company, p_warehouse_product_id, p_pack_count);
  v_unit_cost := case when v_pack_cost is null then null
                      else round(v_pack_cost / coalesce(nullif(v_pack_qty, 0), 1), 4) end;

  perform public.adjust_warehouse_stock(p_company, p_warehouse_product_id, p_warehouse_product_name, p_sku, p_location_id, p_location_name, -p_pack_count);

  select stock, min_stock, cost, price, unit_type into v_stock, v_min_stock, v_store_cost, v_store_price, v_unit_type
    from public.products where id = p_store_product_id and company_id = p_company for update;
  if not found then raise exception 'El producto de tienda seleccionado ya no existe.'; end if;

  select unit_cost into v_last_lot from public.purchase_lots
    where company_id = p_company and catalog = 'inventario' and product_id = p_store_product_id
    order by received_at desc, created_at desc limit 1;
  v_baseline := coalesce(v_last_lot, nullif(v_store_cost, 0));

  v_new_stock := coalesce(v_stock,0) + v_unit_qty;
  update public.products
    set stock = v_new_stock, status = public._stock_status(v_new_stock, coalesce(v_min_stock,0)), updated_at = now()
    where id = p_store_product_id;

  -- Lote de tienda con el costo heredado (dispara el recálculo del costo promedio del producto).
  if v_unit_cost is not null and v_unit_qty > 0 then
    insert into public.purchase_lots (company_id, catalog, product_id, transaction_id, supplier_id, supplier_name,
        qty, unit_label, unit_cost, prev_unit_cost, price_before, price_after, received_at, created_by)
      values (p_company, 'inventario', p_store_product_id, null, null, 'Transferencia desde Almacén',
        v_unit_qty, case when v_unit_type = 'peso' then 'kg' else 'unidad' end, v_unit_cost, v_baseline,
        v_store_price, v_store_price, v_date, p_user_name);
  end if;

  insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
    values (p_company, p_store_product_id, v_date, 'Recibido de Almacén', v_unit_qty, p_user_name,
            'Desde: ' || p_pack_count || ' ' || coalesce(p_pack_name,'empaque(s)') || ' de ' || p_warehouse_product_name
            || case when v_unit_cost is not null then ' · costo heredado ' || to_char(round(v_unit_cost, 2), 'FM999990.00') || ' c/u' else '' end);

  insert into public.warehouse_movements (
    company_id, type, product_id, product_name, sku, qty, unit_qty, pack_name,
    from_location_id, from_location_name, store_product_id, store_product_name,
    reason, user_name, date, time
  ) values (
    p_company, 'envio_inventario', p_warehouse_product_id, p_warehouse_product_name, p_sku, p_pack_count, v_unit_qty, p_pack_name,
    p_location_id, p_location_name, p_store_product_id, p_store_product_name,
    coalesce(p_reason,''), p_user_name, v_date, v_time
  ) returning id into v_movement_id;

  return v_movement_id;
end;
$$;
revoke all on function public.send_warehouse_to_inventory(uuid,uuid,text,text,uuid,text,numeric,text,numeric,uuid,text,text,text,date,text) from public, anon;
grant execute on function public.send_warehouse_to_inventory(uuid,uuid,text,text,uuid,text,numeric,text,numeric,uuid,text,text,text,date,text) to authenticated, service_role;

notify pgrst, 'reload schema';
