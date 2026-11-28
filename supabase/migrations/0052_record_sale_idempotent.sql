-- ══════════════════════════════════════════════════════════════════════
-- 0052_record_sale_idempotent.sql
--
-- HALLAZGO H-01 (auditoría) — una venta podía registrarse dos veces: un doble
-- clic en «Cobrar», o un reintento tras perder la respuesta de red, ejecutaba
-- record_sale() otra vez y descontaba el stock de nuevo.
--
-- Arreglo: record_sale() recibe un identificador de solicitud opcional
-- (p_request_id, un uuid que genera el navegador por intento de venta). La
-- primera llamada lo registra en public.sale_requests y guarda las transacciones
-- que creó; cualquier repetición con el mismo id devuelve ese mismo resultado.
--
--   • Compatible hacia atrás: p_request_id tiene default null, así que el
--     frontend viejo (6 argumentos) sigue funcionando sin cambios.
--   • El resto del cuerpo es idéntico a la versión de 0040_sync_with_live.sql.
--   • Las solicitudes de más de 3 días se purgan al vender (por empresa).
-- Idempotente.
-- ══════════════════════════════════════════════════════════════════════

create table if not exists public.sale_requests (
  company_id  uuid        not null references public.companies(id) on delete cascade,
  request_id  uuid        not null,
  tx_ids      jsonb,
  created_at  timestamptz not null default now(),
  primary key (company_id, request_id)
);
create index if not exists sale_requests_company_created_idx
  on public.sale_requests (company_id, created_at);

alter table public.sale_requests enable row level security;
revoke all on public.sale_requests from anon, authenticated;
comment on table public.sale_requests is
  'Solicitudes de venta ya procesadas (idempotencia de record_sale). Sin acceso desde el cliente; solo la función SECURITY DEFINER.';

-- La firma de 6 argumentos se reemplaza por la de 7 (con default): evita que
-- ambas convivan y la llamada con nombres sea ambigua.
drop function if exists public.record_sale(uuid, jsonb, text, text, text, date);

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
      raise exception 'La cantidad de "%" debe ser mayor que cero.', coalesce(v_item->>'name','');
    end if;

    select stock, presentations, pack_qty into v_stock, v_presentations, v_pack_qty
      from public.products where id = v_product_id and company_id = p_company;
    if not found then
      raise exception 'El producto "%" ya no existe.', coalesce(v_item->>'name','');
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
          v_presentation_id, coalesce(v_item->>'name','');
      end if;
      v_multiplier := coalesce((v_presentation->>'multiplier')::numeric, 1);
      if v_multiplier <= 0 then
        raise exception 'La presentación "%" tiene un multiplicador inválido.', v_presentation_id;
      end if;
    end if;

    v_units := v_item_qty * v_multiplier;
    v_key   := v_product_id::text;
    v_needed := jsonb_set(v_needed, array[v_key],
                  to_jsonb(coalesce((v_needed->>v_key)::numeric, 0) + v_units));
    v_total := (v_needed->>v_key)::numeric;

    if v_stock < v_total then
      raise exception 'Stock insuficiente para "%": quedan % unidades, se intentó vender %.', v_item->>'name', v_stock, v_total;
    end if;
  end loop;

  -- Paso 2: aplicar la venta (precio y unidades recalculados en servidor).
  for v_item in select * from jsonb_array_elements(p_cart) loop
    v_product_id      := (v_item->>'id')::uuid;
    v_item_name       := v_item->>'name';
    v_item_qty        := (v_item->>'qty')::numeric;
    v_presentation_id := nullif(v_item->>'presentationId', '');

    select price, description, stock, min_stock, presentations, pack_qty
      into v_price, v_description, v_stock, v_min_stock, v_presentations, v_pack_qty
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
      v_multiplier := coalesce((v_presentation->>'multiplier')::numeric, 1);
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
      p_company, 'venta', v_date, v_item_name, v_item->>'sku', coalesce(v_description,''), v_units,
      v_unit_price, v_line_total, coalesce(p_client_name,'Cliente'), '', p_user_name,
      (v_multiplier <> 1), case when v_multiplier <> 1 then v_multiplier else 0 end,
      case when v_multiplier <> 1 then v_pack_name else '' end, coalesce(v_item->>'baseUnitName',''),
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
