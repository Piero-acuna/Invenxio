-- ─────────────────────────────────────────────────────────────────────────────
-- 0042_einvoice_sunat.sql
-- Facturación electrónica SUNAT (boletas 03 y facturas 01) vía proveedor REST
-- (APIsPERU, plan gratuito de 200 comprobantes/mes; ver api/sunat.js).
--
--   einvoice_settings    → configuración por empresa (incluye el token del
--                          proveedor: SOLO backend, deny-all para clientes).
--   einvoice_counters    → correlativo por (empresa, serie), atómico.
--   electronic_documents → libro de comprobantes emitidos (el Dueño lo lee;
--                          solo el backend escribe).
-- Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.einvoice_settings (
  company_id      uuid primary key references public.companies(id) on delete cascade,
  enabled         boolean not null default false,
  provider        text    not null default 'apisperu' check (provider in ('apisperu')),
  environment     text    not null default 'beta'     check (environment in ('beta','produccion')),
  api_token       text,
  ruc             text    check (ruc is null or ruc ~ '^[0-9]{11}$'),
  razon_social    text    check (razon_social is null or char_length(razon_social) <= 200),
  nombre_comercial text   check (nombre_comercial is null or char_length(nombre_comercial) <= 200),
  direccion       text    check (direccion is null or char_length(direccion) <= 250),
  ubigeo          text    check (ubigeo is null or ubigeo ~ '^[0-9]{6}$'),
  departamento    text,
  provincia       text,
  distrito        text,
  serie_boleta    text    not null default 'B001' check (serie_boleta  ~ '^B[A-Z0-9]{3}$'),
  serie_factura   text    not null default 'F001' check (serie_factura ~ '^F[A-Z0-9]{3}$'),
  igv_included    boolean not null default true,
  updated_at      timestamptz not null default now()
);

create table if not exists public.einvoice_counters (
  company_id  uuid not null references public.companies(id) on delete cascade,
  serie       text not null,
  last_number integer not null default 0 check (last_number >= 0),
  primary key (company_id, serie)
);

create table if not exists public.electronic_documents (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id) on delete cascade,
  sale_key        uuid not null,                 -- primera transacción de la venta: idempotencia
  transaction_ids uuid[] not null default '{}',
  tipo_doc        text not null check (tipo_doc in ('01','03')),
  serie           text not null,
  correlativo     integer not null check (correlativo > 0),
  status          text not null default 'pending' check (status in ('pending','accepted','rejected','error')),
  environment     text not null default 'beta',
  client_tipo_doc text,
  client_num_doc  text,
  client_name     text,
  total           numeric not null default 0,
  igv             numeric not null default 0,
  sunat_code      text,
  sunat_message   text,
  hash            text,
  error           text,
  payload         jsonb,                          -- JSON enviado (permite regenerar el PDF)
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (company_id, serie, correlativo),
  unique (company_id, sale_key)
);
create index if not exists electronic_documents_company_created_idx
  on public.electronic_documents (company_id, created_at desc);

alter table public.einvoice_settings    enable row level security;
alter table public.einvoice_counters    enable row level security;
alter table public.electronic_documents enable row level security;

-- Solo backend (service_role ignora RLS): se declara la intención explícita.
drop policy if exists deny_all_client_access on public.einvoice_settings;
create policy deny_all_client_access on public.einvoice_settings
  as restrictive for all to anon, authenticated using (false) with check (false);
drop policy if exists deny_all_client_access on public.einvoice_counters;
create policy deny_all_client_access on public.einvoice_counters
  as restrictive for all to anon, authenticated using (false) with check (false);

-- El Dueño lee su libro de comprobantes; nadie del navegador escribe.
revoke all on public.electronic_documents from anon, authenticated;
grant select on public.electronic_documents to authenticated;
drop policy if exists electronic_documents_select on public.electronic_documents;
create policy electronic_documents_select on public.electronic_documents
  for select to authenticated using (public.is_owner(company_id));

-- Correlativo atómico por serie (solo backend).
create or replace function public.next_einvoice_number(p_company uuid, p_serie text)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v integer;
begin
  insert into public.einvoice_counters as c (company_id, serie, last_number)
  values (p_company, p_serie, 1)
  on conflict (company_id, serie) do update set last_number = c.last_number + 1
  returning last_number into v;
  return v;
end;
$$;
revoke all on function public.next_einvoice_number(uuid, text) from public, anon, authenticated;
grant execute on function public.next_einvoice_number(uuid, text) to service_role;
