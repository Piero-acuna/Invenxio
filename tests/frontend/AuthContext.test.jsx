import "./setup.mjs";
import React from "react";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, cleanup, waitFor, act } from "@testing-library/react";
import { AuthProvider, useAuth, PROFILE_FRESH_MS } from "../../src/contexts/AuthContext.jsx";
import { reportClientError, __resetTelemetry } from "../../src/utils/telemetry.js";
import { isAuthRejection } from "../../src/utils/authErrors.js";

const STRONG = "Tomate azul bajo la lluvia 77";
const sessionFor = (meta = {}) => ({ access_token: "t", user: { id: "u1", email: "ana.torres@tienda.pe", user_metadata: { name: "Ana Torres", ...meta }, identities: [{ provider: "email" }] } });

function setup({ session = null, updateUser, signUp, mustChange = false, completeChange } = {}) {
  const fake = {
    calls: { updateUser: [], signOut: 0, signUp: [], rpc: [] },
    emit: null,
    // supabase.rpc: complete_password_change (L-01) lo apaga el servidor; el resto (latido de actividad) responde vacío.
    rpc: async (name) => { fake.calls.rpc.push(name); return name === "complete_password_change" && completeChange ? completeChange() : { data: true, error: null }; },
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: (cb) => { fake.emit = cb; return { data: { subscription: { unsubscribe() {} } } }; },
      updateUser: async (a) => { fake.calls.updateUser.push(a); return updateUser ? updateUser(a) : { data: {}, error: null }; },
      signOut: async () => { fake.calls.signOut++; return {}; },
      signUp: async (a) => { fake.calls.signUp.push(a); return signUp ? signUp(a) : { data: { session: null, user: { id: "u9" } }, error: null }; },
    },
  };
  globalThis.__fakeSupabase = fake;
  globalThis.__svc = {
    getUserProfile: async () => ({ id: "u1", name: "Ana Torres", companyId: "c1", role: "empleado", active: true, mustChangePassword: mustChange }),
    getCompanyProfile: async () => ({ name: "Tienda", country: "PE", paymentGateway: "culqi", currencyCode: "PEN", currencySymbol: "S/" }),
    createCompany: async () => {},
  };
  return fake;
}
function Probe() {
  const a = useAuth(); globalThis.__ctx = a;
  return <div data-testid="p">{`${a.currentUser ? String(a.currentUser.mustChangePassword) : "nouser"}|${a.recoveryMode}|${a.loading ? "loading" : "ready"}`}</div>;
}
const mount = async () => { render(<AuthProvider><Probe /></AuthProvider>); await waitFor(() => assert.match(screen.getByTestId("p").textContent, /ready/)); };
const probe = () => screen.getByTestId("p").textContent;
// Una promesa que RECHAZA no se puede envolver en act(): React descarta el render programado al salir por
// excepción y el estado no se pinta (artefacto de act; en el navegador no existe). Se llama sin act y los
// efectos visibles se esperan con waitFor, como haría la app real.
const rejectsWith = async (fn, re) => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  try { await assert.rejects(fn, re); } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = true; }
};

beforeEach(() => { sessionStorage.clear(); });
afterEach(cleanup);

test("L-01: la marca viene del servidor (public.users.must_change_password) → mustChangePassword", async () => {
  setup({ session: sessionFor(), mustChange: true }); await mount();
  assert.equal(probe(), "true|false|ready");
});

test("L-01: editar user_metadata.must_change_password en el navegador NO enciende ni apaga nada", async () => {
  setup({ session: sessionFor({ must_change_password: true }), mustChange: false }); await mount();
  assert.equal(probe(), "false|false|ready", "metadata=true pero el servidor no lo exige");
  cleanup();
  setup({ session: sessionFor({ must_change_password: false }), mustChange: true }); await mount();
  assert.equal(probe(), "true|false|ready", "metadata=false pero el servidor sí lo exige");
});

test("sin la marca, un usuario normal NO es forzado a cambiar", async () => {
  setup({ session: sessionFor() }); await mount();
  assert.equal(probe(), "false|false|ready");
});

test("changePassword OK: cambia la contraseña y pide al SERVIDOR apagar la marca (sin tocar user_metadata)", async () => {
  const fake = setup({ session: sessionFor(), mustChange: true }); await mount();
  await act(async () => { await globalThis.__ctx.changePassword(STRONG); });
  assert.equal(fake.calls.updateUser.length, 1);
  assert.deepEqual(fake.calls.updateUser[0], { password: STRONG });
  assert.equal(fake.calls.rpc.filter((n) => n === "complete_password_change").length, 1);
  assert.equal(probe(), "false|false|ready");
});

test("si el servidor rechaza cerrar la marca (la contraseña no cambió), sigue obligado a cambiarla", async () => {
  const fake = setup({ session: sessionFor(), mustChange: true, completeChange: async () => ({ data: null, error: { message: "Todavía no cambiaste la contraseña temporal." } }) }); await mount();
  await rejectsWith(() => globalThis.__ctx.changePassword(STRONG), /no pudimos confirmarlo/);
  assert.equal(probe(), "true|false|ready");
  assert.equal(fake.calls.rpc.filter((n) => n === "complete_password_change").length, 1);
});

test("recuperación de contraseña (sin marca del servidor): no se llama a complete_password_change", async () => {
  const fake = setup({ session: sessionFor() }); await mount();
  await act(async () => { await globalThis.__ctx.changePassword(STRONG); });
  assert.equal(fake.calls.rpc.includes("complete_password_change"), false);
});

test("same_password con la marca encendida: si el servidor confirma que la contraseña ya cambió (intento anterior), se cierra", async () => {
  const fake = setup({ session: sessionFor(), mustChange: true, updateUser: async () => ({ error: { code: "same_password", message: "New password should be different from the old password." } }) }); await mount();
  await act(async () => { await globalThis.__ctx.changePassword(STRONG); });
  assert.equal(fake.calls.rpc.filter((n) => n === "complete_password_change").length, 1);
  assert.equal(probe(), "false|false|ready");
});

test("contraseña débil: se rechaza ANTES de llamar a Supabase y se informa", async () => {
  const fake = setup({ session: sessionFor(), mustChange: true }); await mount();
  await rejectsWith(() => globalThis.__ctx.changePassword("123456"), /Mínimo 10/);
  await rejectsWith(() => globalThis.__ctx.changePassword("Password123!"), /común/);
  await rejectsWith(() => globalThis.__ctx.changePassword("mi-torres-2024!"), /nombre|correo/);
  assert.equal(fake.calls.updateUser.length, 0);
  assert.equal(probe(), "true|false|ready", "sigue obligado a cambiarla");
  await waitFor(() => assert.match(globalThis.__ctx.authError, /nombre|correo/)); // act() que termina en excepción no vacía las actualizaciones pendientes
});

test("Supabase responde same_password → mensaje en español y sigue obligado", async () => {
  setup({ session: sessionFor(), mustChange: true, completeChange: async () => ({ data: null, error: { message: "Todavía no cambiaste la contraseña temporal." } }), updateUser: async () => ({ error: { code: "same_password", message: "New password should be different from the old password." } }) }); await mount();
  await rejectsWith(() => globalThis.__ctx.changePassword(STRONG), /distinta de la actual/);
  assert.equal(probe(), "true|false|ready");
});

test("Supabase responde weak_password (ajuste del servidor más estricto) → mensaje claro", async () => {
  setup({ session: sessionFor(), updateUser: async () => ({ error: { code: "weak_password", message: "x" } }) }); await mount();
  await rejectsWith(() => globalThis.__ctx.changePassword(STRONG), /demasiado débil/);
});

test("evento PASSWORD_RECOVERY activa el modo recuperación (y lo recuerda en sessionStorage)", async () => {
  const fake = setup({ session: sessionFor() }); await mount();
  assert.equal(probe(), "false|false|ready");
  await act(async () => { await fake.emit("PASSWORD_RECOVERY", sessionFor()); });
  assert.equal(probe(), "false|true|ready");
  assert.equal(sessionStorage.getItem("invenxio.recovery"), "1");
  await act(async () => { await globalThis.__ctx.changePassword(STRONG); });
  assert.equal(probe(), "false|false|ready");
  assert.equal(sessionStorage.getItem("invenxio.recovery"), null);
});

test("un refresco de página en medio de la recuperación NO la pierde", async () => {
  sessionStorage.setItem("invenxio.recovery", "1");
  setup({ session: sessionFor() }); await mount();
  assert.equal(probe(), "false|true|ready");
});

test("logout limpia el modo recuperación y cierra la sesión", async () => {
  const fake = setup({ session: sessionFor() }); sessionStorage.setItem("invenxio.recovery", "1"); await mount();
  await act(async () => { await globalThis.__ctx.logout(); });
  assert.equal(fake.calls.signOut, 1);
  assert.equal(sessionStorage.getItem("invenxio.recovery"), null);
  assert.match(probe(), /\|false\|/);
});

test("register: contraseña débil se rechaza ANTES de signUp, con el mensaje real (no el genérico)", async () => {
  const fake = setup(); await mount();
  await rejectsWith(() => globalThis.__ctx.register("ana@x.pe", "abc12345", "Ana", "Mi Tienda"), /Mínimo 10/);
  assert.equal(fake.calls.signUp.length, 0);
  await waitFor(() => assert.match(globalThis.__ctx.authError, /Mínimo 10/));
  await act(async () => { await globalThis.__ctx.register("ana@x.pe", STRONG, "Ana", "Mi Tienda", "987654321"); });
  assert.equal(fake.calls.signUp.length, 1);
  assert.equal(fake.calls.signUp[0].password, STRONG);
  assert.equal(fake.calls.signUp[0].options.data.pendingPhone, "987654321");   // sobrevive a la confirmación de correo
});

test("telemetría: AuthContext pasa el token de sesión (y lo retira al cerrar sesión) para asociar errores al usuario", async () => {
  __resetTelemetry();
  const fake = setup({ session: { ...sessionFor(), access_token: "jwt-abc" } }); await mount();
  const sent = []; const deps = { enabled: true, fetchFn: async (u, i) => { sent.push(i.headers); return {}; }, win: { location: { pathname: "/" } } };
  reportClientError(new Error("con sesión"), {}, deps);
  assert.equal(sent[0].Authorization, "Bearer jwt-abc");
  await act(async () => { await fake.emit("SIGNED_OUT", null); });
  reportClientError(new Error("sin sesión"), {}, deps);
  assert.equal(sent[1].Authorization, undefined);
});

// ── M-06 ─────────────────────────────────────────────────────────────────────
const PROFILE = { id: "u1", name: "Ana Torres", companyId: "c1", role: "empleado", active: true };
const tick = () => new Promise((r) => setTimeout(r, 20));

test("M-06: un fallo de RED al cargar el perfil NO cierra la sesión: se conserva, se avisa y 'Reintentar' funciona", async () => {
  const fake = setup({ session: sessionFor() });
  globalThis.__svc.getUserProfile = async () => { throw new TypeError("Failed to fetch"); };
  await mount();
  assert.equal(fake.calls.signOut, 0, "no se debe cerrar la sesión por un error de red");
  assert.equal(probe().startsWith("false|"), true, "el usuario sigue en sesión");
  assert.match(globalThis.__ctx.profileError, /No pudimos cargar tu perfil/);
  assert.equal(globalThis.__ctx.authError, "");
  // vuelve la red
  globalThis.__svc.getUserProfile = async () => PROFILE;
  await act(async () => { await globalThis.__ctx.retryProfile(); });
  await waitFor(() => assert.equal(globalThis.__ctx.profileError, ""));
  assert.equal(globalThis.__ctx.userProfile.companyId, "c1");
  assert.equal(fake.calls.signOut, 0);
});

test("M-06: si el servidor RECHAZA a la sesión (401 / RLS 42501 / JWT vencido) sí se cierra, con mensaje para el usuario", async () => {
  for (const err of [Object.assign(new Error("x"), { status: 401 }), Object.assign(new Error("denied"), { code: "42501" }), new Error("JWT expired")]) {
    cleanup();
    const fake = setup({ session: sessionFor() });
    globalThis.__svc.getUserProfile = async () => { throw err; };
    await mount();
    await waitFor(() => assert.equal(fake.calls.signOut, 1));
    assert.match(globalThis.__ctx.authError, /sesión ya no es válida/);
    assert.doesNotMatch(globalThis.__ctx.authError, /RLS|políticas/, "ya no se muestra texto para desarrolladores");
    assert.equal(globalThis.__ctx.profileError, "");
  }
});

test("M-06: el callback de onAuthStateChange es síncrono y NO consulta Supabase dentro de él (evita el interbloqueo)", async () => {
  const fake = setup({ session: null });
  let loads = 0; globalThis.__svc.getUserProfile = async () => { loads++; return PROFILE; };
  await mount();
  let ret;
  act(() => { ret = fake.emit("SIGNED_IN", sessionFor()); });
  assert.equal(ret, undefined, "el callback no devuelve una promesa (no hace await dentro del candado de supabase-js)");
  assert.equal(loads, 0, "la lectura del perfil no ocurre dentro del callback");
  await waitFor(() => assert.equal(loads, 1));
  await waitFor(() => assert.equal(globalThis.__ctx.userProfile?.companyId, "c1"));
});

test("M-06: bootstrap + INITIAL_SESSION (y eventos seguidos) comparten UNA sola carga de perfil", async () => {
  const fake = setup({ session: sessionFor() });
  let loads = 0; let release; const gate = new Promise((r) => { release = r; });
  globalThis.__svc.getUserProfile = async () => { loads++; await gate; return PROFILE; };
  render(<AuthProvider><Probe /></AuthProvider>);
  await act(async () => { await tick(); });
  act(() => { fake.emit("INITIAL_SESSION", sessionFor()); fake.emit("SIGNED_IN", sessionFor()); });
  await act(async () => { await tick(); release(); await tick(); });
  await waitFor(() => assert.match(probe(), /ready/));
  assert.equal(loads, 1);
});

test("M-06: TOKEN_REFRESHED del mismo usuario no vuelve a leer el perfil; un usuario distinto sí", async () => {
  const fake = setup({ session: sessionFor() });
  let loads = 0; globalThis.__svc.getUserProfile = async () => { loads++; return PROFILE; };
  await mount();
  const base = loads;
  await act(async () => { fake.emit("TOKEN_REFRESHED", sessionFor()); await tick(); });
  assert.equal(loads, base, "renovar el token no recarga el perfil");
  await act(async () => { fake.emit("SIGNED_IN", { ...sessionFor(), user: { ...sessionFor().user, id: "u2" } }); await tick(); });
  assert.equal(loads, base + 1);
});

// L-08: supabase-js re-emite SIGNED_IN / INITIAL_SESSION / USER_UPDATED al volver a la pestaña. Con el perfil del
// mismo usuario ya cargado y reciente, eso no debe repetir lecturas de perfil, empresa ni el latido de actividad.
const touches = (fake) => fake.calls.rpc.filter((n) => n === "touch_company_activity").length;
const withClock = async (offsetMs, fn) => {
  const real = Date.now; Date.now = () => real() + offsetMs;
  try { await fn(); } finally { Date.now = real; }
};

test("L-08: SIGNED_IN / INITIAL_SESSION / USER_UPDATED del mismo usuario con perfil reciente NO repiten lecturas ni el latido", async () => {
  const fake = setup({ session: sessionFor() });
  let loads = 0, companyLoads = 0;
  globalThis.__svc.getUserProfile = async () => { loads++; return { id: "u1", name: "Ana", companyId: "c1", role: "empleado", active: true }; };
  globalThis.__svc.getCompanyProfile = async () => { companyLoads++; return { name: "Tienda" }; };
  await mount();
  const [l0, c0, t0] = [loads, companyLoads, touches(fake)];
  assert.ok(l0 >= 1 && t0 >= 1);
  for (const ev of ["SIGNED_IN", "INITIAL_SESSION", "USER_UPDATED", "TOKEN_REFRESHED"]) {
    await act(async () => { fake.emit(ev, sessionFor()); await tick(); });
  }
  assert.equal(loads, l0, "perfil: sin lecturas nuevas");
  assert.equal(companyLoads, c0, "empresa: sin lecturas nuevas");
  assert.equal(touches(fake), t0, "latido: no se repite");
  assert.equal(globalThis.__ctx.userProfile?.companyId, "c1", "el estado sigue intacto");
});

test("L-08: pasado PROFILE_FRESH_MS un SIGNED_IN del mismo usuario SÍ vuelve a leer (detecta, p. ej., una desactivación)", async () => {
  const fake = setup({ session: sessionFor() });
  let loads = 0;
  globalThis.__svc.getUserProfile = async () => { loads++; return { id: "u1", name: "Ana", companyId: "c1", role: "empleado", active: true }; };
  await mount();
  const base = loads;
  await withClock(PROFILE_FRESH_MS + 1000, async () => {
    await act(async () => { fake.emit("SIGNED_IN", sessionFor()); await tick(); });
  });
  assert.equal(loads, base + 1);
});

test("L-08: tras cerrar sesión, volver a entrar con el mismo usuario lee el perfil de nuevo", async () => {
  const fake = setup({ session: sessionFor() });
  let loads = 0;
  globalThis.__svc.getUserProfile = async () => { loads++; return { id: "u1", name: "Ana", companyId: "c1", role: "empleado", active: true }; };
  await mount();
  const base = loads;
  await act(async () => { fake.emit("SIGNED_OUT", null); await tick(); });
  await act(async () => { fake.emit("SIGNED_IN", sessionFor()); await tick(); });
  await waitFor(() => assert.equal(loads, base + 1));
});

test("L-08: si la carga del perfil falló (red), un SIGNED_IN posterior sí reintenta", async () => {
  const fake = setup({ session: sessionFor() });
  let loads = 0;
  globalThis.__svc.getUserProfile = async () => { loads++; if (loads === 1) throw new TypeError("Failed to fetch"); return { id: "u1", name: "Ana", companyId: "c1", role: "empleado", active: true }; };
  await mount();
  assert.notEqual(globalThis.__ctx.profileError, "");
  await act(async () => { fake.emit("SIGNED_IN", sessionFor()); await tick(); });
  await waitFor(() => assert.equal(globalThis.__ctx.userProfile?.companyId, "c1"));
  assert.equal(globalThis.__ctx.profileError, "");
});

test("M-06: SIGNED_OUT limpia el error de perfil", async () => {
  const fake = setup({ session: sessionFor() });
  globalThis.__svc.getUserProfile = async () => { throw new TypeError("Failed to fetch"); };
  await mount();
  assert.notEqual(globalThis.__ctx.profileError, "");
  await act(async () => { fake.emit("SIGNED_OUT", null); await tick(); });
  assert.equal(globalThis.__ctx.profileError, "");
  assert.equal(probe().startsWith("nouser"), true);
});

test("M-06: isAuthRejection distingue rechazo del servidor de fallo pasajero", () => {
  for (const e of [{ status: 401 }, { status: 403 }, { statusCode: 401 }, { code: "42501" }, { code: "PGRST301" }, new Error("JWT expired"), new Error('new row violates row-level security policy')]) assert.equal(isAuthRejection(e), true, JSON.stringify(e));
  for (const e of [new TypeError("Failed to fetch"), { status: 500 }, { status: 503 }, { code: "PGRST000" }, { name: "AbortError", message: "timeout" }, null, undefined, "boom"]) assert.equal(isAuthRejection(e), false, String(e));
});
