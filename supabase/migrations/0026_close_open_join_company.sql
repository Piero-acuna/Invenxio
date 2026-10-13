-- ═══════════════════════════════════════════════════════════════════════════
-- 0026_close_open_join_company.sql
--
-- RECONSTRUIDA (el archivo original no está en el repo; AuthContext.jsx y
-- tests/sql/run.sh la referencian por este nombre). Idempotente.
--
-- HALLAZGO H-1 — Auto-unión a cualquier empresa. REPRODUCIDO en un Postgres
-- real contra 0001–0025:
--   · join_company(<uuid de la empresa>, ...) es SECURITY DEFINER y está
--     concedida a `authenticated`. Solo exige que la empresa exista y tenga
--     suscripción vigente: NO hay invitación, código ni aprobación del Dueño.
--     Cualquier usuario recién registrado pasa a ver el inventario ajeno.
--   · La policy users_insert permite el mismo alta con un INSERT directo
--     (rama role='empleado').
--   · company_id == uid del Dueño y todo el personal lo conoce; un empleado
--     despedido (active=false) se registra con otro correo y se re-une con
--     los permisos por defecto (ver_inventario + registrar_ventas).
--
-- HALLAZGO H-X (misma raíz, más grave) — Trial infinito. Las policies
-- companies_insert, users_insert (rama 'owner') y subscriptions_insert dejan
-- que cualquier usuario autenticado cree SU PROPIA empresa a mano y se inserte
-- una suscripción 'trial' con trial_ends_at = now() + 100 años (la policy solo
-- exige status='trial' y plan='trial', no acota la fecha). Se saltea el cobro.
--
-- Arreglo: el alta de tenants y perfiles deja de ser posible desde el cliente.
--   · create_company() (SECURITY DEFINER) sigue siendo la ÚNICA forma de crear
--     empresa + dueño + trial de 14 días.
--   · Los empleados los crea SOLO api/create-employee.js (service_role, que
--     verifica que quien llama es el Dueño activo y que hay suscripción).
--   · join_company() no la usa ninguna pantalla (createUserProfile solo se
--     re-exporta, nadie la llama) → se elimina.
-- ═══════════════════════════════════════════════════════════════════════════

drop function if exists public.join_company(uuid, text, text);

drop policy if exists users_insert         on public.users;
drop policy if exists companies_insert     on public.companies;
drop policy if exists subscriptions_insert on public.subscriptions;

-- Defensa en profundidad: aunque alguien recree una policy por error, el rol
-- del cliente no tiene privilegio de INSERT sobre estas tres tablas.
-- (service_role y las funciones SECURITY DEFINER no se ven afectados.)
revoke insert on public.users         from anon, authenticated;
revoke insert on public.companies     from anon, authenticated;
revoke insert on public.subscriptions from anon, authenticated;

comment on table public.users is
  'Perfil de app de cada usuario. Se crea SOLO por create_company() (dueño) o por api/create-employee.js (empleado, service_role). Sin INSERT desde el cliente (0026).';
