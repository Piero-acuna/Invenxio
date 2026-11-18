-- ─────────────────────────────────────────────────────────────────────────────
-- 0045_einvoice_audit_fixes.sql  (hallazgos de la auditoría de noviembre 2026)
--  1. Índice que cubre la FK ref_document_id (el de 0044 empezaba por company_id).
--  2. Una sola baja/resumen "en trámite o aceptado" por comprobante (evita RA/RC duplicados
--     por doble clic o dos pestañas).
--  3. has_xml / has_cdr generadas: la lista "Comprobantes emitidos" ya no descarga los XML
--     completos solo para saber si existen.
-- Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
create index if not exists electronic_documents_ref_document_id_idx
  on public.electronic_documents (ref_document_id);
drop index if exists public.electronic_documents_ref_idx;

create unique index if not exists electronic_documents_one_open_void
  on public.electronic_documents (ref_document_id)
  where tipo_doc in ('RA','RC') and status in ('pending','accepted');

alter table public.electronic_documents
  add column if not exists has_xml boolean generated always as (xml_signed is not null) stored,
  add column if not exists has_cdr boolean generated always as (cdr_xml is not null) stored;
