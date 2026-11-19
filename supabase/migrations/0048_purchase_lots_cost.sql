-- ─────────────────────────────────────────────────────────────────────────────
-- 0048_purchase_lots_cost.sql — costo por lote/ingreso en las compras a proveedor
--
-- ANTES: si el costo de una compra no coincidía con el del producto, la app creaba un producto
--   duplicado "Nombre (S/ 3.20)" para no mezclar costos (y luego borraba duplicados en 0 stock).
-- AHORA: cada compra queda como un LOTE independiente (purchase_lots) con su costo exacto; el stock
--   anterior conserva el suyo. products.cost / warehouse_products.cost pasan a ser el COSTO PROMEDIO
--   PONDERADO del stock (para valorizar inventario y calcular márgenes). La compra puede, en la
--   misma transacción, actualizar el precio de venta (decisión tomada en la alerta de la pantalla).
--
-- Idempotente. record_purchase / record_warehouse_purchase ganan p_new_price (opcional): se reemplaza la
-- firma anterior (DROP + CREATE) para no dejar sobrecargas ambiguas en PostgREST.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.purchase_lots (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id) on delete cascade,
  catalog         text not null check (catalog in ('inventario','almacen')),
  product_id      uuid not null,                       -- products.id o warehouse_products.id según catalog
  transaction_id  uuid,                                -- transacción 'compra' que originó el lote
  supplier_id     uuid,
  supplier_name   text,
  qty             numeric not null check (qty > 0),    -- unidades (inventario) o empaques/kg (almacén)
  unit_label      text,                                -- "unidad", "Caja", "Kg"…
  unit_cost       numeric not null check (unit_cost >= 0),
  prev_unit_cost  numeric,                             -- costo del lote anterior (base de la alerta)
  price_before    numeric,                             -- precio de venta antes de la compra
  price_after     numeric,                             -- precio de venta después (= before si se mantuvo)
  received_at     date not null default current_date,
  created_by      text,
  created_at      timestamptz not null default now()
);
create index if not exists purchase_lots_product_idx
  on public.purchase_lots (company_id, catalog, product_id, received_at desc, created_at desc);

alter table public.purchase_lots enable row level security;
revoke all on public.purchase_lots from anon, authenticated;
grant select on public.purchase_lots to authenticated;
drop policy if exists purchase_lots_select on public.purchase_lots;
create policy purchase_lots_select on public.purchase_lots for select to authenticated
  using (public.has_perm(company_id, 'ver_metricas_financieras') or public.has_perm(company_id, 'registrar_compras'));
-- Escritura: solo las RPC de compra (security definer). Sin policies de insert/update/delete para clientes.

-- Al borrar un producto se borran sus lotes (no hay FK porque product_id apunta a dos tablas).
create or replace function public._purge_purchase_lots() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.purchase_lots where product_id = old.id and company_id = old.company_id;
  return old;
end $$;
revoke all on function public._purge_purchase_lots() from public, anon, authenticated;
drop trigger if exists purge_purchase_lots on public.products;
create trigger purge_purchase_lots after delete on public.products for each row execute function public._purge_purchase_lots();
drop trigger if exists purge_purchase_lots on public.warehouse_products;
create trigger purge_purchase_lots after delete on public.warehouse_products for each row execute function public._purge_purchase_lots();

-- Costo promedio ponderado: (stock·costo + qty·nuevo) / (stock+qty). Sin stock o sin costo previo → el nuevo.
create or replace function public._weighted_cost(p_stock numeric, p_cost numeric, p_qty numeric, p_new numeric)
returns numeric language sql immutable set search_path = public, pg_temp as $$
  select case when coalesce(p_stock,0) <= 0 or coalesce(p_cost,0) = 0 then p_new
              else round((p_stock * p_cost + p_qty * p_new) / (p_stock + p_qty), 4) end
$$;

-- ── Inventario ───────────────────────────────────────────────────────────────
drop function if exists public.record_purchase(uuid,uuid,text,uuid,text,text,text,numeric,numeric,numeric,text,text,boolean,numeric,text,text,date);
create or replace function public.record_purchase(
  p_company uuid, p_supplier_id uuid, p_supplier_name text, p_product_id uuid, p_product_name text, p_sku text,
  p_description text, p_qty numeric, p_unit_cost numeric, p_total numeric, p_note text, p_user_name text,
  p_pack_mode boolean default false, p_pack_qty numeric default 0, p_pack_name text default ''::text,
  p_base_unit_name text default ''::text, p_client_date date default null, p_new_price numeric default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_tx_id uuid;
  v_stock numeric; v_min_stock numeric; v_new_stock numeric; v_cost numeric; v_price numeric;
  v_last_lot numeric; v_baseline numeric;
  v_orders integer; v_spent numeric;
  v_total numeric := p_qty * p_unit_cost;
  v_date date := coalesce(p_client_date, current_date);
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;
  if p_qty is null or p_qty <= 0 then raise exception 'La cantidad debe ser mayor que cero.'; end if;
  if p_unit_cost is null or p_unit_cost < 0 then raise exception 'El costo no es válido.'; end if;
  if p_new_price is not null and p_new_price <= 0 then raise exception 'El nuevo precio de venta debe ser mayor que cero.'; end if;
  if p_new_price is not null and not public.has_perm(p_company,'editar_productos') then
    raise exception 'No tienes permiso para cambiar el precio de venta.';
  end if;

  insert into public.transactions (
    company_id, type, date, product, sku, description, qty, unit_cost, total,
    supplier, supplier_id, note, created_by, pack_mode, pack_qty, pack_name, base_unit_name
  ) values (
    p_company, 'compra', v_date, p_product_name, p_sku, coalesce(p_description,''), p_qty, p_unit_cost, v_total,
    p_supplier_name, p_supplier_id, coalesce(p_note,''), p_user_name,
    p_pack_mode, case when p_pack_mode then p_pack_qty else 0 end,
    case when p_pack_mode then p_pack_name else '' end, case when p_pack_mode then p_base_unit_name else '' end
  ) returning id into v_tx_id;

  select stock, min_stock, cost, price into v_stock, v_min_stock, v_cost, v_price
    from public.products where id = p_product_id and company_id = p_company for update;
  if found then
    select unit_cost into v_last_lot from public.purchase_lots
      where company_id = p_company and catalog = 'inventario' and product_id = p_product_id
      order by received_at desc, created_at desc limit 1;
    v_baseline := coalesce(v_last_lot, nullif(v_cost, 0));

    v_new_stock := v_stock + p_qty;
    update public.products
      set stock = v_new_stock,
          cost = public._weighted_cost(v_stock, v_cost, p_qty, p_unit_cost),
          status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
      where id = p_product_id;

    if p_new_price is not null then
      update public.products set price = p_new_price where id = p_product_id;
      -- la presentación "Unidad" (multiplicador 1) es la que fija el precio base
      update public.products set presentations = (
          select coalesce(jsonb_agg(case when coalesce((e->>'multiplier')::numeric, 1) = 1
                                         then jsonb_set(e, '{price}', to_jsonb(p_new_price)) else e end order by ord), '[]'::jsonb)
          from jsonb_array_elements(presentations) with ordinality as t(e, ord))
        where id = p_product_id and jsonb_typeof(presentations) = 'array' and jsonb_array_length(presentations) > 0;
    end if;

    insert into public.purchase_lots (company_id, catalog, product_id, transaction_id, supplier_id, supplier_name,
        qty, unit_label, unit_cost, prev_unit_cost, price_before, price_after, received_at, created_by)
      values (p_company, 'inventario', p_product_id, v_tx_id, p_supplier_id, p_supplier_name,
        p_qty, 'unidad', p_unit_cost, v_baseline, v_price, coalesce(p_new_price, v_price), v_date, p_user_name);

    insert into public.product_history (company_id, product_id, date, action, qty, user_name)
      values (p_company, p_product_id, v_date, 'Compra', p_qty, p_user_name);
  end if;

  if p_supplier_id is not null then
    select total_orders, total_spent into v_orders, v_spent
      from public.suppliers where id = p_supplier_id and company_id = p_company for update;
    if found then
      update public.suppliers
        set total_orders = coalesce(v_orders,0) + 1, total_spent = coalesce(v_spent,0) + v_total,
            last_order = v_date::text, updated_at = now()
        where id = p_supplier_id;
    end if;
  end if;

  return v_tx_id;
end;
$$;
revoke all on function public.record_purchase(uuid,uuid,text,uuid,text,text,text,numeric,numeric,numeric,text,text,boolean,numeric,text,text,date,numeric) from public, anon;
grant execute on function public.record_purchase(uuid,uuid,text,uuid,text,text,text,numeric,numeric,numeric,text,text,boolean,numeric,text,text,date,numeric) to authenticated, service_role;

-- ── Almacén ──────────────────────────────────────────────────────────────────
drop function if exists public.record_warehouse_purchase(uuid,uuid,text,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,date,text);
create or replace function public.record_warehouse_purchase(
  p_company uuid, p_supplier_id uuid, p_supplier_name text, p_warehouse_product_id uuid, p_warehouse_product_name text,
  p_sku text, p_description text, p_location_id uuid, p_location_name text, p_pack_count numeric, p_pack_name text,
  p_pack_qty numeric, p_unit_cost numeric, p_note text, p_user_name text, p_client_date date default null,
  p_client_time text default null, p_new_price numeric default null
) returns numeric language plpgsql security definer set search_path = public as $$
declare
  v_tx_id uuid;
  v_total numeric := p_pack_count * p_unit_cost;
  v_orders integer; v_spent numeric;
  v_stock numeric; v_cost numeric; v_price numeric; v_last_lot numeric; v_baseline numeric; v_found boolean;
  v_date date := coalesce(p_client_date, current_date);
  v_time text := coalesce(p_client_time, to_char(now(),'HH24:MI'));
begin
  if not public.has_perm(p_company,'registrar_compras') then
    raise exception 'No autorizado.';
  end if;
  if p_pack_count is null or p_pack_count <= 0 then raise exception 'La cantidad debe ser mayor que cero.'; end if;
  if p_unit_cost is null or p_unit_cost < 0 then raise exception 'El costo no es válido.'; end if;
  if p_new_price is not null and p_new_price <= 0 then raise exception 'El nuevo precio de venta debe ser mayor que cero.'; end if;
  if p_new_price is not null and not public.has_perm(p_company,'gestionar_almacen') then
    raise exception 'No tienes permiso para cambiar el precio de venta.';
  end if;

  -- Stock y costo ANTES de la entrada (para el promedio ponderado).
  select cost, unit_price into v_cost, v_price
    from public.warehouse_products where id = p_warehouse_product_id and company_id = p_company for update;
  v_found := found;
  select coalesce(sum(qty), 0) into v_stock from public.warehouse_stock
    where company_id = p_company and product_id = p_warehouse_product_id;

  insert into public.transactions (
    company_id, type, target, date, time, product, sku, description, qty,
    pack_name, pack_qty, unit_cost, total, supplier, supplier_id, location_id, location_name, note, created_by
  ) values (
    p_company, 'compra', 'almacen', v_date, v_time, p_warehouse_product_name, p_sku, coalesce(p_description,''), p_pack_count,
    p_pack_name, p_pack_qty, p_unit_cost, v_total, p_supplier_name, p_supplier_id, p_location_id, p_location_name, coalesce(p_note,''), p_user_name
  ) returning id into v_tx_id;

  perform public.add_warehouse_movement(
    p_company            => p_company,
    p_type                => 'entrada',
    p_product_id          => p_warehouse_product_id,
    p_product_name        => p_warehouse_product_name,
    p_sku                 => p_sku,
    p_qty                 => p_pack_count,
    p_to_location_id      => p_location_id,
    p_to_location_name    => p_location_name,
    p_reason              => 'Compra a proveedor: ' || p_supplier_name,
    p_user_name           => p_user_name,
    p_pack_name           => p_pack_name,
    p_pack_qty            => p_pack_qty,
    p_client_date         => v_date,
    p_client_time         => v_time
  );

  if v_found then
    select unit_cost into v_last_lot from public.purchase_lots
      where company_id = p_company and catalog = 'almacen' and product_id = p_warehouse_product_id
      order by received_at desc, created_at desc limit 1;
    v_baseline := coalesce(v_last_lot, nullif(v_cost, 0));

    update public.warehouse_products
      set cost = public._weighted_cost(v_stock, v_cost, p_pack_count, p_unit_cost),
          unit_price = coalesce(p_new_price, unit_price), updated_at = now()
      where id = p_warehouse_product_id and company_id = p_company;

    insert into public.purchase_lots (company_id, catalog, product_id, transaction_id, supplier_id, supplier_name,
        qty, unit_label, unit_cost, prev_unit_cost, price_before, price_after, received_at, created_by)
      values (p_company, 'almacen', p_warehouse_product_id, v_tx_id, p_supplier_id, p_supplier_name,
        p_pack_count, coalesce(nullif(p_pack_name, ''), 'empaque'), p_unit_cost, v_baseline, v_price, coalesce(p_new_price, v_price), v_date, p_user_name);
  end if;

  if p_supplier_id is not null then
    select total_orders, total_spent into v_orders, v_spent
      from public.suppliers where id = p_supplier_id and company_id = p_company for update;
    if found then
      update public.suppliers
        set total_orders = coalesce(v_orders,0)+1, total_spent = coalesce(v_spent,0) + v_total,
            last_order = v_date::text, updated_at = now()
        where id = p_supplier_id;
    end if;
  end if;

  return v_total;
end;
$$;
revoke all on function public.record_warehouse_purchase(uuid,uuid,text,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,date,text,numeric) from public, anon;
grant execute on function public.record_warehouse_purchase(uuid,uuid,text,uuid,text,text,text,uuid,text,numeric,text,numeric,numeric,text,text,date,text,numeric) to authenticated, service_role;

notify pgrst, 'reload schema';
