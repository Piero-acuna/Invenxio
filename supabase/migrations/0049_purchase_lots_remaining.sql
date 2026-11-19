-- ─────────────────────────────────────────────────────────────────────────────
-- 0049_purchase_lots_remaining.sql — remanente por lote y costo promedio sobre el stock disponible
--
-- Cada lote (purchase_lots) lleva `remaining_qty`: lo que AÚN queda de ese ingreso. Se recalcula
-- solo, en la base de datos, cada vez que cambia el stock del producto por CUALQUIER vía (venta,
-- ajuste, salida/transferencia de almacén, venta a proveedor, envío a inventario, compra…), con
-- criterio FIFO: lo que se vende sale de lo más antiguo, así el stock actual lo "cubren" los lotes
-- más recientes. El stock que no pertenece a ningún lote (anterior al sistema de lotes) se valoriza
-- al costo que tenía antes del primer lote.
-- products.cost / warehouse_products.cost = promedio ponderado de ESE stock disponible.
-- Idempotente. cost pasa a 4 decimales para no perder precisión en el promedio.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.purchase_lots add column if not exists remaining_qty numeric not null default 0 check (remaining_qty >= 0);
alter table public.products           alter column cost type numeric(14,4);
alter table public.warehouse_products alter column cost type numeric(14,4);

create or replace function public._sync_purchase_lots(p_company uuid, p_catalog text, p_product uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_stock numeric; v_left numeric; v_val numeric := 0; v_rem numeric; v_legacy numeric;
  v_cost numeric; r record; v_has boolean := false;
begin
  if p_catalog = 'inventario' then
    select stock into v_stock from public.products where id = p_product and company_id = p_company;
  else
    select coalesce(sum(qty), 0) into v_stock from public.warehouse_stock where company_id = p_company and product_id = p_product;
  end if;
  if v_stock is null then return; end if;
  v_left := greatest(v_stock, 0);

  for r in select id, qty, unit_cost from public.purchase_lots
           where company_id = p_company and catalog = p_catalog and product_id = p_product
           order by received_at desc, created_at desc
  loop
    v_has := true;
    v_rem := least(v_left, r.qty);
    v_left := v_left - v_rem;
    update public.purchase_lots set remaining_qty = v_rem where id = r.id and remaining_qty is distinct from v_rem;
    v_val := v_val + v_rem * r.unit_cost;
  end loop;
  if not v_has then return; end if;

  if v_left > 0 then  -- stock sin lote: costo previo al primer lote
    select coalesce(prev_unit_cost, unit_cost) into v_legacy from public.purchase_lots
      where company_id = p_company and catalog = p_catalog and product_id = p_product
      order by received_at asc, created_at asc limit 1;
    v_val := v_val + v_left * coalesce(v_legacy, 0);
  end if;
  if v_stock <= 0 then return; end if;   -- sin stock: se conserva el último costo
  v_cost := round(v_val / v_stock, 4);

  if p_catalog = 'inventario' then
    update public.products set cost = v_cost where id = p_product and company_id = p_company and cost is distinct from v_cost;
  else
    update public.warehouse_products set cost = v_cost where id = p_product and company_id = p_company and cost is distinct from v_cost;
  end if;
end $$;
revoke all on function public._sync_purchase_lots(uuid, text, uuid) from public, anon, authenticated;

create or replace function public._trg_sync_lots_products() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin perform public._sync_purchase_lots(new.company_id, 'inventario', new.id); return new; end $$;
create or replace function public._trg_sync_lots_wh_stock() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then perform public._sync_purchase_lots(old.company_id, 'almacen', old.product_id);
  else perform public._sync_purchase_lots(new.company_id, 'almacen', new.product_id); end if;
  return null;
end $$;
create or replace function public._trg_sync_lots_self() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin perform public._sync_purchase_lots(new.company_id, new.catalog, new.product_id); return null; end $$;
revoke all on function public._trg_sync_lots_products(), public._trg_sync_lots_wh_stock(), public._trg_sync_lots_self() from public, anon, authenticated;

drop trigger if exists sync_lots_products on public.products;
create trigger sync_lots_products after update of stock on public.products
  for each row when (old.stock is distinct from new.stock) execute function public._trg_sync_lots_products();
drop trigger if exists sync_lots_wh_stock on public.warehouse_stock;
create trigger sync_lots_wh_stock after insert or update of qty or delete on public.warehouse_stock
  for each row execute function public._trg_sync_lots_wh_stock();
drop trigger if exists sync_lots_self on public.purchase_lots;
create trigger sync_lots_self after insert on public.purchase_lots
  for each row execute function public._trg_sync_lots_self();

-- Lotes existentes: recalcular remanente y costo.
do $$ declare r record; begin
  for r in select distinct company_id, catalog, product_id from public.purchase_lots loop
    perform public._sync_purchase_lots(r.company_id, r.catalog, r.product_id);
  end loop;
end $$;

notify pgrst, 'reload schema';
