-- ─────────────────────────────────────────────────────────────────────────────
-- 0043_einvoice_direct_sunat.sql
-- Emisor propio: la empresa firma con su certificado digital y envía directo a SUNAT
-- (proveedor 'sunat'), sin intermediarios ni costo por comprobante.
-- Credenciales (clave SOL y certificado .pfx + su contraseña) se guardan CIFRADAS con
-- AES-256-GCM desde el backend (clave maestra EINVOICE_ENCRYPTION_KEY); la tabla sigue
-- siendo deny-all para el navegador. Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.einvoice_settings drop constraint if exists einvoice_settings_provider_check;
alter table public.einvoice_settings
  add constraint einvoice_settings_provider_check check (provider in ('apisperu', 'sunat'));

alter table public.einvoice_settings
  add column if not exists sol_user        text check (sol_user is null or sol_user ~ '^[A-Z0-9]{1,20}$'),
  add column if not exists sol_pass_enc    text,
  add column if not exists cert_pfx_enc    text,
  add column if not exists cert_pass_enc   text,
  add column if not exists cert_subject    text,
  add column if not exists cert_expires_at timestamptz;

-- Qué emisor generó cada comprobante (para reimprimir con el mismo) y los archivos conservados.
alter table public.electronic_documents
  add column if not exists provider   text not null default 'apisperu' check (provider in ('apisperu', 'sunat')),
  add column if not exists xml_signed text,
  add column if not exists cdr_xml    text;
