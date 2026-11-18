-- ─────────────────────────────────────────────────────────────────────────────
-- 0044_einvoice_notes_voids.sql
-- Notas de crédito (07) y débito (08), comunicaciones de baja (RA) y resúmenes diarios (RC)
-- en el mismo libro electronic_documents. Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.electronic_documents drop constraint if exists electronic_documents_tipo_doc_check;
alter table public.electronic_documents
  add constraint electronic_documents_tipo_doc_check check (tipo_doc in ('01','03','07','08','RA','RC'));

alter table public.electronic_documents drop constraint if exists electronic_documents_status_check;
alter table public.electronic_documents
  add constraint electronic_documents_status_check check (status in ('pending','accepted','rejected','error','voided'));

alter table public.electronic_documents
  add column if not exists ref_document_id uuid references public.electronic_documents(id) on delete set null,
  add column if not exists ref_number      text,   -- número del comprobante que modifica/da de baja (ej. F001-12)
  add column if not exists reason_code     text,   -- catálogo 09/10 de SUNAT (notas)
  add column if not exists reason          text,
  add column if not exists ticket          text;   -- ticket de SUNAT (RA/RC) para consultar el resultado

create index if not exists electronic_documents_ref_idx
  on public.electronic_documents (company_id, ref_document_id) where ref_document_id is not null;
