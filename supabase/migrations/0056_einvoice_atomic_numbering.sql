-- ─────────────────────────────────────────────────────────────────────────────
-- 0056_einvoice_atomic_numbering.sql                                 (auditoría L-02)
--
-- Antes: next_einvoice_number() subía el contador y, en una llamada aparte, la API insertaba el comprobante.
-- Si el insert fallaba (choque de unicidad, error de red…), el correlativo ya estaba gastado: hueco en la
-- numeración (y las facturas/boletas/notas deben ser consecutivas).
--
-- Ahora create_einvoice_document() numera E inserta en UNA sola transacción: si el insert falla, el
-- contador también se deshace. Devuelve la fila insertada (jsonb). Solo service_role.
-- Las comunicaciones de baja (RA/RC) siguen con next_einvoice_number: su identificador diario no exige
-- consecutividad y su payload necesita el número antes de insertar.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.create_einvoice_document(p_company uuid, p_serie text, p_fields jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_n   integer;
  v_row public.electronic_documents;
  f     jsonb := coalesce(p_fields, '{}'::jsonb);
begin
  v_n := public.next_einvoice_number(p_company, p_serie);

  insert into public.electronic_documents (
    company_id, sale_key, transaction_ids, tipo_doc, serie, correlativo, status, environment, provider,
    created_by, ref_document_id, ref_number, reason_code, reason, payload, total, igv
  ) values (
    p_company,
    (f ->> 'sale_key')::uuid,
    coalesce(array(select jsonb_array_elements_text(f -> 'transaction_ids'))::uuid[], '{}'::uuid[]),
    f ->> 'tipo_doc',
    p_serie,
    v_n,
    coalesce(f ->> 'status', 'pending'),
    coalesce(f ->> 'environment', 'beta'),
    coalesce(f ->> 'provider', 'apisperu'),
    (f ->> 'created_by')::uuid,
    (f ->> 'ref_document_id')::uuid,
    f ->> 'ref_number',
    f ->> 'reason_code',
    f ->> 'reason',
    nullif(f -> 'payload', 'null'::jsonb),
    coalesce((f ->> 'total')::numeric, 0),
    coalesce((f ->> 'igv')::numeric, 0)
  )
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;
revoke all on function public.create_einvoice_document(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_einvoice_document(uuid, text, jsonb) to service_role;
