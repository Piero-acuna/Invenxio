-- ═══════════════════════════════════════════════════════════════════════════
-- 0054_record_sale_server_truth.sql — auditoría M-01 y M-02
--
-- M-01  record_sale guardaba como nombre y SKU de la línea lo que mandaba el
--       navegador (cart.name / cart.sku) y api/sunat.js los copia a la boleta o
--       factura. Un cajero con permiso de ventas y un cliente modificado podía
--       dejar cualquier texto en un comprobante. Ahora se leen de public.products
--       dentro de la función (como ya se hacía con precio y descripción). El
--       "baseUnitName" del carrito tampoco se confía: el cliente nunca lo manda
--       y quedaba siempre ''; ahora siempre queda ''.
--
-- M-02  La forma de products.presentations solo se validaba en el navegador. Una
--       presentación sin precio hacía que record_sale cobrara el precio unitario
--       por cada pack (6 unidades al precio de 1). Ahora:
--         · record_sale falla si la presentación elegida no tiene precio > 0 o
--           multiplicador > 0 (antes el multiplicador faltante valía 1);
--         · un TRIGGER valida cada presentación al insertar o cambiar
--           products.presentations (precio y multiplicador numéricos > 0).
--           Es trigger y no CHECK a propósito: un CHECK también se evalúa en cada
--           UPDATE de stock y bloquearía ventas de productos con datos viejos.
--
-- Antes de aplicar, para ver si hay productos ya mal guardados:
--   select id, company_id, name from public.products
--    where not public.presentations_valid(presentations);
-- Esos productos siguen vendiéndose por unidad; solo fallará vender SU presentación
-- defectuosa hasta que se corrija el producto.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.presentations_valid(p jsonb)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when p is null or jsonb_typeof(p) <> 'array' then false
    else not exists (
      select 1 from jsonb_array_elements(p) e
      where jsonb_typeof(e) <> 'object'
         or coalesce(e->>'price', '')      !~ '^[0-9]+(\.[0-9]+)?$'
         or coalesce(e->>'multiplier', '') !~ '^[0-9]+(\.[0-9]+)?$'
         or (case when coalesce(e->>'price','')      ~ '^[0-9]+(\.[0-9]+)?$' then (e->>'price')::numeric      else 0 end) <= 0
         or (case when coalesce(e->>'multiplier','') ~ '^[0-9]+(\.[0-9]+)?$' then (e->>'multiplier')::numeric else 0 end) <= 0
    )
  end;
$$;

create or replace function public.products_validate_presentations()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' or new.presentations is distinct from old.presentations then
    if not public.presentations_valid(new.presentations) then
      raise exception 'Cada presentación necesita un precio y un multiplicador de stock mayores a 0.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists products_validate_presentations on public.products;
create trigger products_validate_presentations
  before insert or update on public.products
  for each row execute function public.products_validate_presentations();

-- ── record_sale (misma firma que 0052; solo cambia lo de M-01 y M-02) ─────────
create or replace function public.record_sale(
  p_company uuid, p_cart jsonb, p_user_name text,
  p_client_name text default 'Cliente', p_payment_method text default 'Efectivo',
  p_client_date date default null,
  p_request_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_item jsonb;
  v_presentation jsonb;
  v_presentations jsonb;
  v_product_id uuid;
  v_presentation_id text;
  v_item_name text;
  v_item_qty numeric;
  v_multiplier numeric;
  v_units numeric;
  v_pack_qty numeric;
  v_pack_price numeric;
  v_pack_name text;
  v_price numeric; v_description text; v_stock numeric; v_min_stock numeric; v_new_stock numeric;
  v_unit_price numeric; v_line_total numeric;
  v_tx_ids uuid[] := '{}';
  v_tx_id uuid;
  v_date date := coalesce(p_client_date, current_date);
  v_needed jsonb := '{}'::jsonb;   -- unidades reales acumuladas por producto
  v_key text;
  v_total numeric;
  v_prev jsonb;
  v_db_name text; v_db_sku text;       -- M-01: nombre y SKU REALES (de products), no los del navegador
  v_pr_price text; v_pr_mult text;    -- M-02: validación de la presentación elegida
begin
  if not public.has_perm(p_company,'registrar_ventas') then
    raise exception 'No autorizado.';
  end if;
  if jsonb_typeof(p_cart) <> 'array' or jsonb_array_length(p_cart) = 0 then
    raise exception 'El carrito está vacío.';
  end if;

  -- ── Idempotencia (0052) ────────────────────────────────────────────────────
  -- Misma (empresa, p_request_id) = misma venta: un doble clic o un reintento
  -- tras perder la respuesta devuelve las transacciones ya creadas, sin volver a
  -- descontar stock. Si dos llamadas llegan a la vez, la segunda espera en el
  -- índice único hasta que la primera confirma (o revierte, y entonces procede).
  if p_request_id is not null then
    delete from public.sale_requests
     where company_id = p_company and created_at < now() - interval '3 days';
    insert into public.sale_requests (company_id, request_id)
    values (p_company, p_request_id)
    on conflict (company_id, request_id) do nothing;
    if not found then
      select tx_ids into v_prev from public.sale_requests
       where company_id = p_company and request_id = p_request_id;
      if v_prev is not null then
        return v_prev;
      end if;
      raise exception 'Esta venta ya se está procesando. Espera unos segundos.' using errcode = '55P03';
    end if;
  end if;

  perform 1 from public.products
    where company_id = p_company
      and id in (select (elem->>'id')::uuid from jsonb_array_elements(p_cart) elem)
    order by id
    for update;

  -- Paso 1: validar cada línea y ACUMULAR unidades reales por producto,
  -- para que renglones repetidos no se comparen cada uno contra el stock inicial.
  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id      := (v_item->>'id')::uuid;
    v_item_qty        := (v_item->>'qty')::numeric;
    v_presentation_id := nullif(v_item->>'presentationId', '');

    if v_item_qty is null or v_item_qty <= 0 then
      raise exception 'La cantidad de "%" debe ser mayor que cero.', coalesce(v_item->>'name','');   -- aún sin leer la fila
    end if;

    select stock, presentations, pack_qty, name into v_stock, v_presentations, v_pack_qty, v_db_name
      from public.products where id = v_product_id and company_id = p_company;
    if not found then
      raise exception 'El producto "%" ya no existe.', coalesce(v_item->>'name','');   -- no hay fila: solo queda el texto del cliente
    end if;

    v_multiplier := 1;
    if v_presentation_id = 'legacy_pack' then
      v_multiplier := greatest(coalesce(v_pack_qty, 1), 1);
    elsif v_presentation_id is not null then
      v_presentation := null;
      select elem into v_presentation
        from jsonb_array_elements(coalesce(v_presentations, '[]'::jsonb)) elem
        where elem->>'id' = v_presentation_id
        limit 1;
      if v_presentation is null then
        raise exception 'La presentación "%" de "%" no existe. Actualiza el producto e inténtalo de nuevo.',
          v_presentation_id, v_db_name;
      end if;
      -- M-02: precio y multiplicador de la presentación DEBEN existir y ser > 0 (antes un precio
      -- faltante hacía cobrar el precio unitario por cada pack).
      v_pr_price := v_presentation->>'price';
      v_pr_mult  := v_presentation->>'multiplier';
      if v_pr_price is null or v_pr_price !~ '^[0-9]+(\.[0-9]+)?$' or v_pr_price::numeric <= 0 then
        raise exception 'La presentación "%" de "%" no tiene un precio válido. Corrígela en el producto e inténtalo de nuevo.',
          v_presentation_id, v_db_name;
      end if;
      if v_pr_mult is null or v_pr_mult !~ '^[0-9]+(\.[0-9]+)?$' or v_pr_mult::numeric <= 0 then
        raise exception 'La presentación "%" de "%" tiene un multiplicador inválido.', v_presentation_id, v_db_name;
      end if;
      v_multiplier := v_pr_mult::numeric;
    end if;

    v_units := v_item_qty * v_multiplier;
    v_key   := v_product_id::text;
    v_needed := jsonb_set(v_needed, array[v_key],
                  to_jsonb(coalesce((v_needed->>v_key)::numeric, 0) + v_units));
    v_total := (v_needed->>v_key)::numeric;

    if v_stock < v_total then
      raise exception 'Stock insuficiente para "%": quedan % unidades, se intentó vender %.', v_db_name, v_stock, v_total;
    end if;
  end loop;

  -- Paso 2: aplicar la venta (precio y unidades recalculados en servidor).
  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id      := (v_item->>'id')::uuid;
    v_item_qty        := (v_item->>'qty')::numeric;
    v_presentation_id := nullif(v_item->>'presentationId', '');

    select price, description, stock, min_stock, presentations, pack_qty, name, sku
      into v_price, v_description, v_stock, v_min_stock, v_presentations, v_pack_qty, v_item_name, v_db_sku
      from public.products where id = v_product_id and company_id = p_company;

    v_multiplier := 1;
    v_pack_price := null;
    v_pack_name  := '';
    if v_presentation_id = 'legacy_pack' then
      v_multiplier := greatest(coalesce(v_pack_qty, 1), 1);
      v_pack_price := v_price * v_multiplier;
      v_pack_name  := 'Empaque';
    elsif v_presentation_id is not null then
      v_presentation := null;
      select elem into v_presentation
        from jsonb_array_elements(coalesce(v_presentations, '[]'::jsonb)) elem
        where elem->>'id' = v_presentation_id
        limit 1;
      v_multiplier := (v_presentation->>'multiplier')::numeric;     -- ya validados en el paso 1
      v_pack_price := (v_presentation->>'price')::numeric;
      v_pack_name  := coalesce(v_presentation->>'name', '');
    end if;

    v_units      := v_item_qty * v_multiplier;
    v_line_total := coalesce(v_pack_price, v_price) * v_item_qty;
    v_unit_price := case when v_units > 0 then round(v_line_total / v_units, 2) else coalesce(v_pack_price, v_price) end;

    v_new_stock := v_stock - v_units;
    if v_new_stock < 0 then
      raise exception 'Stock insuficiente para "%".', v_item_name;
    end if;

    insert into public.transactions (
      company_id, type, date, product, sku, description, qty, unit_price, total, client, note, created_by,
      pack_mode, pack_qty, pack_name, base_unit_name, payment_method
    ) values (
      p_company, 'venta', v_date, v_item_name, v_db_sku, coalesce(v_description,''), v_units,
      v_unit_price, v_line_total, coalesce(p_client_name,'Cliente'), '', p_user_name,
      (v_multiplier <> 1), case when v_multiplier <> 1 then v_multiplier else 0 end,
      case when v_multiplier <> 1 then v_pack_name else '' end, '',
      coalesce(p_payment_method,'Efectivo')
    ) returning id into v_tx_id;

    v_tx_ids := v_tx_ids || v_tx_id;

    update public.products
      set stock = v_new_stock, status = public._stock_status(v_new_stock, v_min_stock), updated_at = now()
      where id = v_product_id;

    insert into public.product_history (company_id, product_id, date, action, qty, user_name)
      values (p_company, v_product_id, v_date, 'Venta', v_units, p_user_name);
  end loop;

  if p_request_id is not null then
    update public.sale_requests set tx_ids = to_jsonb(v_tx_ids)
     where company_id = p_company and request_id = p_request_id;
  end if;

  return to_jsonb(v_tx_ids);
end;
$$;

revoke all on function public.record_sale(uuid,jsonb,text,text,text,date,uuid) from public, anon;
grant execute on function public.record_sale(uuid,jsonb,text,text,text,date,uuid) to authenticated;
