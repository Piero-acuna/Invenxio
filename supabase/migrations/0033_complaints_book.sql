-- ═══════════════════════════════════════════════════════════════════════════
-- 0033_complaints_book.sql  —  Libro de Reclamaciones virtual (INDECOPI)
--
-- Requisito de Culqi / Código de Protección y Defensa del Consumidor
-- (Ley 29571) y su Reglamento del Libro de Reclamaciones (D.S. 011-2011-PCM,
-- modificado por D.S. 101-2022-PCM): el libro debe estar en la propia web (no un
-- formulario externo ni un archivo en Drive), generar una hoja con número
-- correlativo y fecha/hora, y conservar los registros.
--
-- DISEÑO
--   • public.complaints: una fila = una hoja de reclamación. Solo service_role
--     (el endpoint api/libro-reclamaciones.js) la lee/escribe; anon y
--     authenticated no tienen NINGÚN acceso (RLS activada y sin políticas).
--   • register_complaint(): inserta de forma atómica, asigna el correlativo
--     (NNNNNN-AAAA, año en hora de Lima) y calcula la fecha máxima de respuesta
--     (15 días hábiles; solo excluye sábados y domingos, por lo que la fecha
--     calculada nunca es posterior a la legal — los feriados solo la alargan).
--   • Integridad: los datos que declaró el consumidor NO se pueden modificar y
--     las hojas NO se pueden borrar. Solo cambian los campos de gestión
--     (estado, respuesta, prórroga).
--
-- GESTIÓN (hasta que exista un panel): Supabase → Table editor → complaints.
-- Para responder: status='respondido', response_text, responded_at=now().
-- Idempotente.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.complaints (
  id               uuid        primary key default gen_random_uuid(),
  seq              bigint      generated always as identity,
  number           text        unique,                       -- NNNNNN-AAAA (lo asigna register_complaint)
  created_at       timestamptz not null default now(),
  due_at           date        not null,                     -- fecha máxima de respuesta (15 días hábiles)
  kind             text        not null check (kind in ('reclamo','queja')),

  -- Consumidor
  name             text        not null check (char_length(name)    between 3 and 150),
  doc_type         text        not null check (doc_type in ('DNI','CE','PASAPORTE','RUC')),
  doc_number       text        not null check (char_length(doc_number) between 5 and 20),
  address          text        not null check (char_length(address) between 5 and 250),
  phone            text        not null check (char_length(phone)   between 6 and 25),
  email            text        not null check (char_length(email)   between 5 and 150),
  is_minor         boolean     not null default false,
  guardian_name    text        check (guardian_name is null or char_length(guardian_name) <= 150),
  guardian_doc     text        check (guardian_doc  is null or char_length(guardian_doc)  <= 30),

  -- Bien contratado
  item_type        text        not null check (item_type in ('producto','servicio')),
  item_description text        not null check (char_length(item_description) between 3 and 250),
  claimed_amount   numeric(12,2) check (claimed_amount is null or claimed_amount >= 0),
  claimed_currency text        not null default 'PEN' check (claimed_currency in ('PEN','USD')),

  -- Detalle
  detail           text        not null check (char_length(detail)  between 20 and 3000),
  request          text        not null check (char_length(request) between 10 and 2000),
  response_channel text        not null default 'email' check (response_channel in ('email','domicilio')),

  -- Gestión por el proveedor (lo único que se puede modificar)
  status           text        not null default 'pendiente' check (status in ('pendiente','en_proceso','respondido')),
  extended_due_at  date,                                      -- prórroga única, motivada y comunicada antes del vencimiento
  response_text    text,
  responded_at     timestamptz,

  -- Trazabilidad
  copy_emailed_at  timestamptz,                               -- cuándo se envió la copia al consumidor
  ip_hash          text
);

create index if not exists complaints_status_due_idx on public.complaints (status, due_at);
create index if not exists complaints_email_idx      on public.complaints (lower(email));

alter table public.complaints enable row level security;
revoke all on public.complaints from anon, authenticated;
grant select, insert, update on public.complaints to service_role;

-- Fecha + N días hábiles (sin sábados ni domingos).
create or replace function public.add_business_days(p_from date, p_days integer)
returns date
language plpgsql immutable
as $$
declare
  d date := p_from;
  n integer := 0;
begin
  while n < p_days loop
    d := d + 1;
    if extract(isodow from d) < 6 then n := n + 1; end if;
  end loop;
  return d;
end;
$$;

-- Alta atómica de una hoja de reclamación. Devuelve lo que ve el consumidor.
create or replace function public.register_complaint(p jsonb)
returns table (id uuid, number text, created_at timestamptz, due_at date)
language plpgsql security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_id    uuid;
  v_seq   bigint;
  v_now   timestamptz := now();
  v_today date := (v_now at time zone 'America/Lima')::date;
  v_due   date := public.add_business_days((v_now at time zone 'America/Lima')::date, 15);
begin
  insert into public.complaints as c (
    created_at, due_at, kind, name, doc_type, doc_number, address, phone, email,
    is_minor, guardian_name, guardian_doc, item_type, item_description,
    claimed_amount, claimed_currency, detail, request, response_channel, ip_hash
  ) values (
    v_now, v_due, p->>'kind', p->>'name', p->>'doc_type', p->>'doc_number', p->>'address', p->>'phone', p->>'email',
    coalesce((p->>'is_minor')::boolean, false), nullif(p->>'guardian_name',''), nullif(p->>'guardian_doc',''),
    p->>'item_type', p->>'item_description',
    nullif(p->>'claimed_amount','')::numeric, coalesce(nullif(p->>'claimed_currency',''), 'PEN'),
    p->>'detail', p->>'request', coalesce(nullif(p->>'response_channel',''), 'email'), p->>'ip_hash'
  )
  returning c.id, c.seq into v_id, v_seq;

  update public.complaints c
     set number = lpad(v_seq::text, 6, '0') || '-' || to_char(v_today, 'YYYY')
   where c.id = v_id;

  return query
    select c.id, c.number, c.created_at, c.due_at from public.complaints c where c.id = v_id;
end;
$$;

revoke all on function public.register_complaint(jsonb)   from public, anon, authenticated;
revoke all on function public.add_business_days(date, integer) from public, anon, authenticated;
grant execute on function public.register_complaint(jsonb)   to service_role;
grant execute on function public.add_business_days(date, integer) to service_role;

-- Integridad: no se borran hojas y no se alteran los datos declarados por el consumidor.
create or replace function public.complaints_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Las hojas de reclamación no se pueden eliminar.' using errcode = '42501';
  end if;
  -- El número lo asigna register_complaint() una sola vez, justo tras el alta.
  if old.number is not null and new.number is distinct from old.number then
    raise exception 'El número de la hoja no se puede modificar.' using errcode = '42501';
  end if;
  if (new.id, new.seq, new.created_at, new.due_at, new.kind, new.name, new.doc_type, new.doc_number,
      new.address, new.phone, new.email, new.is_minor, new.guardian_name, new.guardian_doc,
      new.item_type, new.item_description, new.claimed_amount, new.claimed_currency,
      new.detail, new.request, new.response_channel, new.ip_hash)
     is distinct from
     (old.id, old.seq, old.created_at, old.due_at, old.kind, old.name, old.doc_type, old.doc_number,
      old.address, old.phone, old.email, old.is_minor, old.guardian_name, old.guardian_doc,
      old.item_type, old.item_description, old.claimed_amount, old.claimed_currency,
      old.detail, old.request, old.response_channel, old.ip_hash) then
    raise exception 'Los datos declarados por el consumidor no se pueden modificar.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists complaints_guard_trg on public.complaints;
create trigger complaints_guard_trg
  before update or delete on public.complaints
  for each row execute function public.complaints_guard();
