// Dobles de prueba para los endpoints /api (sin red, sin Supabase real).
import { randomUUID } from "node:crypto";
import { PLAN_AMOUNT_CENTS } from "../../src/config/pricing.js";

export const CID = "7c9e6679-7425-40de-944b-e07fc1f90ae7"; // empresa == uid del Dueño
export const OTHER = "11111111-2222-4333-8444-555555555555";

export function makeRes() {
  return {
    statusCode: 200, body: undefined, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    end() { this.ended = true; return this; },
  };
}
export const makeReq = (body, method = "POST", headers = {}) => ({ method, headers, body, query: {}, socket: {} });

/** Cliente supabase-admin falso, con las llamadas que usan los endpoints. */
export function makeAdmin(o = {}) {
  const st = {
    payments: new Map(), tokens: new Set(), updates: [], rpc: [], applyCalls: 0,
    company: "company" in o ? o.company : { id: CID, country: "PE" },
  };
  class Q {
    constructor(table) { this.table = table; this.filters = {}; }
    select(_cols, opts) { this.opts = opts; return this; }
    gte(k, v) { this.gteF = { k, v }; return this; }
    eq(k, v) { this.filters[k] = v; return this; }
    insert(row) { this.op = "insert"; this.row = row; return this; }
    update(obj) { this.op = "update"; this.obj = obj; return this; }
    single() { return this.run(); }
    maybeSingle() { return this.run(); }
    then(res, rej) { return this.run().then(res, rej); }
    async run() {
      if (this.table === "companies") return { data: st.company, error: o.companyError ?? null };
      if (this.table === "platform_admins") return { data: o.isAdmin ? { user_id: this.filters.user_id } : null, error: o.adminError ?? null };
      if (this.table === "subscription_payments") {
        if (this.op === "insert") {
          if (o.insertError) return { data: null, error: o.insertError };
          if (st.tokens.has(this.row.token_id)) return { data: null, error: { code: "23505", message: "duplicate key" } };
          st.tokens.add(this.row.token_id);
          const id = randomUUID();
          st.payments.set(id, { id, created_at: new Date().toISOString(), ...this.row });
          return { data: { id }, error: null };
        }
        if (this.op === "update") {
          st.updates.push({ id: this.filters.id, ...this.obj });
          if (o.updateError) return { data: null, error: o.updateError };
          const cur = st.payments.get(this.filters.id);
          if (cur) Object.assign(cur, this.obj);
          return { data: null, error: null };
        }
        if (this.opts?.count) {   // consulta de conteo (tope de intentos por país)
          if (o.capError) return { count: null, error: o.capError };
          const rows = [...st.payments.values()].filter((r) => Object.entries(this.filters).every(([k, v]) => r[k] === v) && (!this.gteF || r[this.gteF.k] >= this.gteF.v));
          return { count: rows.length, data: null, error: null };
        }
        if (o.readError) return { data: null, error: o.readError };
        return { data: st.payments.get(this.filters.id) ?? null, error: null };
      }
      throw new Error(`tabla inesperada en el mock: ${this.table}`);
    }
  }
  return {
    st,
    from: (t) => new Q(t),
    rpc: async (name, args) => {
      st.rpc.push({ name, args });
      if (name === "apply_subscription_payment") {
        const i = st.applyCalls++;
        const r = o.apply ? o.apply(i, args, st) : { data: { paid_until: "2030-01-31T00:00:00Z", already_applied: false } };
        if (!r.error && args.p_payment_id && st.payments.get(args.p_payment_id)) {
          Object.assign(st.payments.get(args.p_payment_id), { status: "applied", paid_until_after: r.data?.paid_until });
        }
        return r;
      }
      if (name === "plan_change_blockers") {   // 0058: qué impide pasar a un plan (vacío = se puede)
        if (o.blockersError) return { data: null, error: o.blockersError };
        return { data: o.blockers ? o.blockers(args) : [], error: null };
      }
      if (name === "grant_subscription_days") {
        return o.grant ? o.grant(args) : { data: { paid_until: "2030-02-01T00:00:00Z", plan: "cortesia" } };
      }
      throw new Error(`rpc inesperada: ${name}`);
    },
  };
}

/** fetch falso de Culqi. */
export function makeFetch(o = {}) {
  const calls = [];
  const fn = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body, auth: init.headers.Authorization });
    const spec = url.endsWith("/charges") ? (o.charge ?? { status: 201, json: { id: "chr_test_1", amount: PLAN_AMOUNT_CENTS, currency_code: "PEN" } })
                                          : (o.refund ?? { status: 201, json: { id: "ref_test_1" } });
    if (spec.throws) throw new Error(spec.throws);
    return { ok: spec.status >= 200 && spec.status < 300, status: spec.status, json: async () => spec.json };
  };
  fn.calls = calls;
  return fn;
}

export function makeDeps(o = {}) {
  const logs = { error: [], warn: [] };
  const alerts = [];
  const sleeps = [];
  const admin = o.admin ?? makeAdmin(o.adminOpts);
  const fetchFn = o.fetchFn ?? makeFetch(o.fetchOpts);
  return {
    admin, fetchFn, logs, sleeps, alerts,
    deps: {
      getAdmin: () => admin,
      verify: o.verify ?? (async () => ({ id: CID, email: "dueno@empresa.pe" })),
      limit: async () => false,
      fetchFn,
      sleep: async (ms) => { sleeps.push(ms); },
      log: { error: (...a) => logs.error.push(a), warn: (...a) => logs.warn.push(a) },
      alert: async (event, fields) => { alerts.push({ event, fields }); },
    },
  };
}
