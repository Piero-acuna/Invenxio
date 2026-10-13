-- ═══════════════════════════════════════════════════════════════════════════
-- 0034_hardening_review.sql
--
-- Revisión completa de 0001–0033. Se asume aplicadas 0022 y 0026–0029
-- (reconstruidas en esta misma entrega). Idempotente.
--
-- Cada bloque dice el hallazgo, si se REPRODUJO en un Postgres real y qué
-- cambia. Todo se diseñó para NO cambiar las firmas de las RPC que usa el
-- cliente (src/services/firestore/*.js) ni romper sus flujos.
-- ═══════════════════════════════════════════════════════════════════════════


-- ═══ A. Aislamiento entre empresas: adjust_warehouse_stock() ═══════════════
-- HALLAZGO CRÍTICO (reproducido, T1): la función leía y hacía UPSERT sobre
-- warehouse_stock por `id` (= producto__ubicacion) SIN filtrar por empresa, y
-- el ON CONFLICT (id) DO UPDATE pisaba la fila de OTRA empresa. Un empleado de A
-- con registrar_compras que conozca/adivine los uuid de producto y ubicación de
-- B ponía el stock de B en cero (stock de B: 50 → 0).
-- Arreglo: la ubicación debe ser de la empresa, la fila existente debe ser de la
-- empresa, y el upsert solo actualiza filas de la empresa.
create or replace function public.adjust_warehouse_stock(
  p_company        uuid,
  p_product_id     uuid,
  p_product_name   text,
  p_sku            text,
  p_location_id    uuid,
  p_location_name  text,
  p_delta          numeric
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_id text := p_product_id::text || '__' || p_location_id::text;
  v_current numeric; v_next numeric;
begin
  if not (public.has_perm(p_company,'gestionar_almacen') or public.has_perm(p_company,'registrar_compras') or public.has_perm(p_company,'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;

  if not exists (select 1 from public.warehouse_locations where id = p_location_id and company_id = p_company) then
    raise exception 'La ubicación no existe o no pertenece a esta empresa.' using errcode = '42501';
  end if;
  if exists (select 1 from public.warehouse_stock where id = v_id and company_id <> p_company) then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;

  select qty into v_current from public.warehouse_stock where id = v_id and company_id = p_company for update;
  v_next := greatest(0, coalesce(v_current,0) + p_delta);

  insert into public.warehouse_stock (id, company_id, product_id, product_name, sku, location_id, location_name, qty, updated_at)
  values (v_id, p_company, p_product_id, p_product_name, p_sku, p_location_id, p_location_name, v_next, now())
  on conflict (id) do update
    set qty = v_next, product_name = p_product_name, sku = p_sku, location_name = p_location_name, updated_at = now()
    where public.warehouse_stock.company_id = p_company;

  return v_next;
end;
$$;
revoke all on function public.adjust_warehouse_stock(uuid,uuid,text,text,uuid,text,numeric) from public, anon;
grant execute on function public.adjust_warehouse_stock(uuid,uuid,text,text,uuid,text,numeric) to authenticated;


-- ═══ B. Cantidades y precios negativos / cero ═══════════════════════════════
-- HALLAZGO (reproducido, S2/S3): ninguna RPC valida el signo. Una venta con
-- qty = -50 pasa la validación de stock (stock < -50 es falso), SUBE el stock y
-- registra un total negativo; una compra con qty = -30 lo baja. Se valida en un
-- trigger (y no en cada RPC) para cubrir también las RPC futuras. Aplica a
-- filas NUEVAS: no revisa datos históricos, así que no puede fallar al migrar.
create or replace function public.validate_positive_quantities()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.qty is null or new.qty <= 0 then
    raise exception 'La cantidad debe ser mayor que cero.' using errcode = '22023';
  end if;

  if tg_table_name = 'transactions' then
    if coalesce(new.unit_cost, 0) < 0 or coalesce(new.unit_price, 0) < 0 or coalesce(new.total, 0) < 0 then
      raise exception 'Los precios, costos y totales no pueden ser negativos.' using errcode = '22023';
    end if;
  elsif tg_table_name = 'supplier_sales' then
    if coalesce(new.unit_price, 0) < 0 or coalesce(new.total, 0) < 0 then
      raise exception 'Los precios y totales no pueden ser negativos.' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.validate_positive_quantities() from public, anon;

do $$
declare t text;
begin
  foreach t in array array['transactions','product_history','warehouse_movements','supplier_sales']
  loop
    execute format('drop trigger if exists trg_30_positive_quantities on public.%I', t);
    execute format(
      'create trigger trg_30_positive_quantities before insert on public.%I
         for each row execute function public.validate_positive_quantities()', t);
  end loop;
end $$;


-- ═══ C. Fechas retroactivas ═════════════════════════════════════════════════
-- HALLAZGO (reproducido, S1): todas las RPC aceptan p_client_date del navegador
-- sin límite (0013). Un empleado fecha una venta en 2020 y altera reportes y
-- cierres. La fecha del cliente existe solo por la zona horaria, así que basta
-- una ventana de ±2 días respecto al servidor (UTC-12…UTC+14 cabe sobrados).
create or replace function public.enforce_business_date_window()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.date is not null and abs(new.date - current_date) > 2 then
    raise exception 'La fecha del registro no puede diferir más de 2 días de la fecha actual del servidor.'
      using errcode = '22008';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_business_date_window() from public, anon;

do $$
declare t text;
begin
  foreach t in array array['transactions','product_history','warehouse_movements','supplier_sales','sales']
  loop
    execute format('drop trigger if exists trg_31_business_date_window on public.%I', t);
    execute format(
      'create trigger trg_31_business_date_window before insert on public.%I
         for each row execute function public.enforce_business_date_window()', t);
  end loop;
end $$;


-- ═══ D. Escrituras directas que se saltan las RPC ═══════════════════════════
-- El cliente NO escribe estas tablas directamente (solo vía RPC SECURITY
-- DEFINER, que bypasean RLS). Las policies de INSERT/UPDATE permitían forjar
-- ventas/compras con cualquier total, fecha y autor, falsear el historial de
-- stock o fijar el stock de almacén sin movimiento. Se eliminan; las RPC siguen
-- funcionando igual. (addSupplierSale() del cliente no la llama ninguna
-- pantalla; sellWarehouseToSupplier es el flujo real.)
drop policy if exists transactions_insert         on public.transactions;
drop policy if exists product_history_insert      on public.product_history;
drop policy if exists warehouse_movements_insert  on public.warehouse_movements;
drop policy if exists warehouse_stock_insert      on public.warehouse_stock;
drop policy if exists warehouse_stock_update      on public.warehouse_stock;
drop policy if exists supplier_sales_insert       on public.supplier_sales;


-- ═══ E. Menor privilegio al leer transacciones ══════════════════════════════
-- HALLAZGO (reproducido, T4): transactions_select dejaba a quien solo tiene
-- registrar_ventas leer TAMBIÉN las compras (proveedor, costo unitario, total).
-- Ahora cada tipo exige su permiso; ver_metricas_financieras sigue viendo todo.
-- Efecto visible: un cajero deja de ver compras en el Historial/Dashboard.
drop policy if exists transactions_select on public.transactions;
create policy transactions_select on public.transactions
  for select using (
    public.has_perm(company_id, 'ver_metricas_financieras')
    or (type = 'venta'  and public.has_perm(company_id, 'registrar_ventas'))
    or (type = 'compra' and public.has_perm(company_id, 'registrar_compras'))
  );


-- ═══ F. Estadísticas de proveedor falsificables ═════════════════════════════
-- suppliers_update/insert dejan a registrar_compras escribir total_orders,
-- total_spent y last_order directo. Esas columnas las mantienen las RPC de
-- compra. En escrituras directas del cliente se conservan/ponen en cero (sin
-- error, para no romper el formulario, que manda el objeto completo).
create or replace function public.suppliers_guard_stats()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.total_orders := 0;
    new.total_spent  := 0;
  else
    new.total_orders := old.total_orders;
    new.total_spent  := old.total_spent;
    new.last_order   := old.last_order;
    if new.company_id <> old.company_id then
      raise exception 'No se puede mover un proveedor a otra empresa.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.suppliers_guard_stats() from public, anon;

drop trigger if exists trg_10_suppliers_guard_stats on public.suppliers;
create trigger trg_10_suppliers_guard_stats
  before insert or update on public.suppliers
  for each row execute function public.suppliers_guard_stats();


-- ═══ G. Referencias cruzadas entre empresas (supplier_id) ═══════════════════
-- transactions.supplier_id / supplier_sales.supplier_id son FK a suppliers(id)
-- pero la FK no comprueba la empresa: una RPC podía enlazar un proveedor ajeno.
create or replace function public.enforce_supplier_same_company()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if new.supplier_id is not null
     and not exists (select 1 from public.suppliers s where s.id = new.supplier_id and s.company_id = new.company_id) then
    raise exception 'El proveedor no pertenece a esta empresa.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_supplier_same_company() from public, anon;

drop trigger if exists trg_32_supplier_same_company on public.transactions;
create trigger trg_32_supplier_same_company before insert or update of supplier_id on public.transactions
  for each row execute function public.enforce_supplier_same_company();
drop trigger if exists trg_32_supplier_same_company on public.supplier_sales;
create trigger trg_32_supplier_same_company before insert or update of supplier_id on public.supplier_sales
  for each row execute function public.enforce_supplier_same_company();


-- ═══ H. Borrado por comodín en las limpiezas de duplicados ══════════════════
-- HALLAZGO (reproducido, T3): cleanup_zero_stock_products/_warehouse_products
-- usan `name LIKE p_base_name || ' (%'` sin escapar. Con p_base_name = '%' un
-- empleado que solo tiene registrar_compras borra TODOS los productos con
-- stock 0 cuyo nombre contenga " (" (no tiene eliminar_registros).
-- Se escapan \ % _ y se usa ESCAPE.
create or replace function public.cleanup_zero_stock_products(
  p_company   uuid,
  p_base_name text
)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_has_stock boolean;
  v_deleted   integer;
  v_pat       text;
begin
  if not public.has_perm(p_company, 'registrar_compras') then
    raise exception 'No autorizado.';
  end if;
  if p_base_name is null or length(trim(p_base_name)) = 0 then
    return 0;
  end if;

  v_pat := replace(replace(replace(p_base_name, '\', '\\'), '%', '\%'), '_', '\_') || ' (%';

  select exists (
    select 1 from public.products
    where company_id = p_company
      and (name = p_base_name or name like v_pat escape '\')
      and coalesce(stock, 0) > 0
  ) into v_has_stock;

  if not v_has_stock then
    return 0;
  end if;

  delete from public.products
  where company_id = p_company
    and (name = p_base_name or name like v_pat escape '\')
    and coalesce(stock, 0) <= 0;

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.cleanup_zero_stock_products(uuid,text) from public, anon;
grant execute on function public.cleanup_zero_stock_products(uuid,text) to authenticated;

create or replace function public.cleanup_zero_stock_warehouse_products(
  p_company   uuid,
  p_base_name text
)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_has_stock boolean;
  v_deleted   integer := 0;
  v_id        uuid;
  v_pat       text;
begin
  if not (public.has_perm(p_company, 'registrar_compras') or public.has_perm(p_company, 'gestionar_proveedores')) then
    raise exception 'No autorizado.';
  end if;
  if p_base_name is null or length(trim(p_base_name)) = 0 then
    return 0;
  end if;

  v_pat := replace(replace(replace(p_base_name, '\', '\\'), '%', '\%'), '_', '\_') || ' (%';

  select exists (
    select 1
    from public.warehouse_products wp
    where wp.company_id = p_company
      and (wp.name = p_base_name or wp.name like v_pat escape '\')
      and coalesce((select sum(ws.qty) from public.warehouse_stock ws
                     where ws.product_id = wp.id and ws.company_id = p_company), 0) > 0
  ) into v_has_stock;

  if not v_has_stock then
    return 0;
  end if;

  for v_id in
    select wp.id
    from public.warehouse_products wp
    where wp.company_id = p_company
      and (wp.name = p_base_name or wp.name like v_pat escape '\')
      and coalesce((select sum(ws.qty) from public.warehouse_stock ws
                     where ws.product_id = wp.id and ws.company_id = p_company), 0) <= 0
  loop
    delete from public.warehouse_stock    where product_id = v_id and company_id = p_company;
    delete from public.warehouse_products where id = v_id and company_id = p_company;
    v_deleted := v_deleted + 1;
  end loop;

  return v_deleted;
end;
$$;
revoke all on function public.cleanup_zero_stock_warehouse_products(uuid,text) from public, anon;
grant execute on function public.cleanup_zero_stock_warehouse_products(uuid,text) to authenticated;


-- ═══ I. users: id inmutable y permisos solo booleanos ═══════════════════════
-- enforce_users_update (0002) no protegía `id` ni el TIPO de los valores de
-- permissions. has_perm() hace (permissions->clave)::boolean: un valor no
-- booleano rompe con error TODA consulta de ese empleado. Se agregan ambas
-- comprobaciones; el resto del trigger queda idéntico.
create or replace function public.enforce_users_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.id <> old.id then
    raise exception 'No se puede cambiar el id de un usuario.';
  end if;
  if new.company_id <> old.company_id then
    raise exception 'No se puede mover un usuario a otra empresa.';
  end if;
  if new.role <> old.role then
    raise exception 'No se puede cambiar el rol de un usuario.';
  end if;
  if new.name <> old.name or new.email <> old.email then
    raise exception 'Este canal solo puede actualizar permissions/active.';
  end if;
  if new.permissions <> old.permissions then
    if jsonb_typeof(new.permissions) <> 'object' then
      raise exception 'permissions debe ser un objeto.';
    end if;
    if not (select coalesce(bool_and(key = any(public.valid_permission_keys())), true)
            from jsonb_object_keys(new.permissions) as key) then
      raise exception 'permissions contiene una clave inválida.';
    end if;
    if exists (select 1 from jsonb_each(new.permissions) e where jsonb_typeof(e.value) <> 'boolean') then
      raise exception 'Todos los valores de permissions deben ser true/false.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;


-- ═══ J. anon sin privilegios sobre tablas ═══════════════════════════════════
-- La app no usa el rol anon contra tablas (login = esquema auth; formularios
-- públicos pasan por endpoints con service_role). Defensa en profundidad: si
-- alguien deshabilita RLS por error en una tabla nueva, anon no la ve.
revoke all on all tables    in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables    from anon;
alter default privileges in schema public revoke all on sequences from anon;


-- ═══ K. Funciones trigger sin EXECUTE para PUBLIC/anon ══════════════════════
-- Higiene: estas funciones solo se usan como trigger (el disparo del trigger no
-- depende del EXECUTE del rol, ver nota en 0008). Nadie debe poder llamarlas.
revoke all on function public.enforce_product_presentations_write() from public, anon;
revoke all on function public.subscription_audit_immutable()        from public, anon;
revoke all on function public.lock_company_billing_fields()         from public, anon;
revoke all on function public.complaints_guard()                    from public, anon;
