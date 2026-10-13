-- ═══════════════════════════════════════════════════════════════════════════
-- 0028_lock_product_columns_and_invoice_counters.sql
--
-- RECONSTRUIDA (referenciada en tests/sql/run.sh). Idempotente.
--
-- HALLAZGOS (reproducidos con un "cajero": solo ver_inventario + registrar_ventas):
--
--  P1. products_update dejaba hacer UPDATE directo a quien tuviera
--      registrar_ventas o registrar_compras → el cajero cambiaba precio, costo
--      y nombre de cualquier producto (price=0, name='GRATIS'). Esos permisos
--      NO necesitan UPDATE directo: ventas y compras pasan por RPC SECURITY
--      DEFINER (record_sale, record_purchase...), que bypasean RLS.
--  P2. Mismo UPDATE directo permitía poner stock=99999 sin dejar rastro en
--      product_history (el cliente ya ajusta stock vía adjust_product_stock).
--  P3/P4. invoice_counters: policy de UPDATE con WITH CHECK (true) → el cajero
--      ponía el correlativo en 999999 (o lo bajaba y repetía números de
--      comprobante). El incremento real ya lo hace next_invoice_number()
--      (SECURITY DEFINER), así que el cliente no necesita escribir la tabla.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── products: UPDATE directo solo con 'editar_productos' ────────────────────
drop policy if exists products_update on public.products;
create policy products_update on public.products
  for update
  using      ( public.has_perm(company_id, 'editar_productos') )
  with check ( public.has_perm(company_id, 'editar_productos') );

-- Trigger: el stock NO cambia por UPDATE directo del cliente (solo por RPC
-- auditadas) y el estado siempre se recalcula en el servidor.
-- current_user es 'authenticated' en un UPDATE directo vía PostgREST y el dueño
-- de la función (postgres) dentro de una RPC SECURITY DEFINER.
create or replace function public.products_guard_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.company_id <> old.company_id then
    raise exception 'No se puede mover un producto a otra empresa.' using errcode = '42501';
  end if;

  if current_user in ('authenticated', 'anon') and new.stock is distinct from old.stock then
    raise exception 'El stock solo cambia con ventas, compras o ajustes registrados (adjust_product_stock).'
      using errcode = '42501';
  end if;

  new.status := public._stock_status(new.stock, new.min_stock);
  return new;
end;
$$;
revoke all on function public.products_guard_update() from public, anon;

drop trigger if exists trg_10_products_guard_update on public.products;
create trigger trg_10_products_guard_update
  before update on public.products
  for each row execute function public.products_guard_update();

-- ── invoice_counters: el cliente solo lee; escribe next_invoice_number() ────
drop policy if exists invoice_counters_insert on public.invoice_counters;
drop policy if exists invoice_counters_update on public.invoice_counters;
revoke insert, update, delete on public.invoice_counters from anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoice_counters_value_nonneg') then
    alter table public.invoice_counters
      add constraint invoice_counters_value_nonneg check (value >= 0) not valid;
  end if;
end $$;
