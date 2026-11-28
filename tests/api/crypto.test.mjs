import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { encryptSecret, decryptSecret, readSecret, isEncrypted, isCurrent, secretAad } from "../../api/_crypto.js";
import { upgradeRow, run } from "../../scripts/reencrypt-einvoice.mjs";
import { createCipheriv, randomBytes } from "node:crypto";

const K1 = "ab".repeat(32), K2 = "cd".repeat(32);
const saved = { ...process.env };
const setEnv = (o) => { for (const k of ["EINVOICE_ENCRYPTION_KEY", "EINVOICE_ENCRYPTION_KEY_ID", "EINVOICE_ENCRYPTION_OLD_KEYS"]) delete process.env[k]; Object.assign(process.env, o); };
beforeEach(() => setEnv({ EINVOICE_ENCRYPTION_KEY: K1 }));
after(() => { for (const k of ["EINVOICE_ENCRYPTION_KEY", "EINVOICE_ENCRYPTION_KEY_ID", "EINVOICE_ENCRYPTION_OLD_KEYS"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

/** Valor en el formato heredado v1 (sin id de clave ni AAD), como lo dejaba la versión anterior. */
function legacyV1(plain, hex = K1) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", Buffer.from(hex, "hex"), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}

test("v2 lleva el id de clave y se liga a la AAD: otra empresa o campo no lo descifra", () => {
  const aad = secretAad("co-1", "api_token");
  const v = encryptSecret("secreto", aad);
  assert.match(v, /^v2:k1:/);
  assert.equal(decryptSecret(v, aad), "secreto");
  assert.throws(() => decryptSecret(v, secretAad("co-2", "api_token")));
  assert.throws(() => decryptSecret(v, secretAad("co-1", "sol_pass_enc")));
  assert.throws(() => decryptSecret(v));
});

test("lo cifrado con v1 (sin AAD) se sigue leyendo", () => {
  assert.equal(decryptSecret(legacyV1("clave-sol"), secretAad("co-1", "sol_pass_enc")), "clave-sol");
});

test("rotación: lo cifrado con la clave vieja se lee con OLD_KEYS; sin ella, error claro", () => {
  const v = encryptSecret("x", "a");                       // k1
  setEnv({ EINVOICE_ENCRYPTION_KEY: K2, EINVOICE_ENCRYPTION_KEY_ID: "k2" });
  assert.throws(() => decryptSecret(v, "a"), /"k1"/);
  setEnv({ EINVOICE_ENCRYPTION_KEY: K2, EINVOICE_ENCRYPTION_KEY_ID: "k2", EINVOICE_ENCRYPTION_OLD_KEYS: `k1:${K1}` });
  assert.equal(decryptSecret(v, "a"), "x");
  assert.match(encryptSecret("y"), /^v2:k2:/);
  assert.equal(isCurrent(v), false); assert.equal(isCurrent(encryptSecret("y")), true);
  assert.equal(decryptSecret(legacyV1("viejo", K1), ""), "viejo", "v1 con la clave anterior");
});

test("configuración inválida falla con claridad", () => {
  setEnv({ EINVOICE_ENCRYPTION_KEY: K1, EINVOICE_ENCRYPTION_KEY_ID: "mal id!" });
  assert.throws(() => encryptSecret("x"), /KEY_ID/);
  setEnv({ EINVOICE_ENCRYPTION_KEY: K1, EINVOICE_ENCRYPTION_OLD_KEYS: "k0:corta" });
  assert.throws(() => decryptSecret(legacyV1("x")), /OLD_KEYS/);
  setEnv({});
  assert.throws(() => encryptSecret("x"), /EINVOICE_ENCRYPTION_KEY/);
});

test("readSecret: texto plano heredado se devuelve tal cual; cifrado se descifra; vacío queda vacío", () => {
  assert.equal(readSecret("eyJ0eXAiOiJKV1Qi.plano"), "eyJ0eXAiOiJKV1Qi.plano");
  assert.equal(readSecret(encryptSecret("z", "a"), "a"), "z");
  assert.equal(readSecret(null), null); assert.equal(readSecret(""), "");
  assert.equal(isEncrypted("eyJ..."), false); assert.equal(isEncrypted(encryptSecret("z")), true);
});

// ── script de re-cifrado ─────────────────────────────────────────────────────
const CO = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
function fakeAdmin(rows) {
  const writes = [];
  return {
    writes,
    from: () => ({
      select: () => Promise.resolve({ data: rows, error: null }),
      update: (patch) => ({ eq: async (_k, id) => { writes.push({ id, patch }); Object.assign(rows.find((r) => r.company_id === id), patch); return { error: null }; } }),
    }),
  };
}
const mkRows = () => [
  { company_id: CO, api_token: "token-plano-" + "x".repeat(20), sol_pass_enc: legacyV1("sol"), cert_pfx_enc: encryptSecret("pfx", secretAad(CO, "cert_pfx_enc")), cert_pass_enc: null },
  { company_id: "otra", api_token: null, sol_pass_enc: null, cert_pfx_enc: null, cert_pass_enc: null },
];

test("script: simulacro no escribe; --apply deja todo en v2 con AAD y es idempotente", async () => {
  const rows = mkRows(); const admin = fakeAdmin(rows); const log = () => {};
  const dry = await run(admin, { apply: false, log });
  assert.deepEqual(dry, { scanned: 2, upgraded: 1, failed: 0 }); assert.equal(admin.writes.length, 0);

  const r = await run(admin, { apply: true, log });
  assert.equal(r.upgraded, 1);
  assert.deepEqual(Object.keys(admin.writes[0].patch).sort(), ["api_token", "sol_pass_enc"], "el ya vigente no se toca");
  assert.equal(readSecret(rows[0].api_token, secretAad(CO, "api_token")), "token-plano-" + "x".repeat(20));
  assert.equal(readSecret(rows[0].sol_pass_enc, secretAad(CO, "sol_pass_enc")), "sol");
  assert.match(rows[0].api_token, /^v2:k1:/);

  const again = await run(admin, { apply: true, log });
  assert.equal(again.upgraded, 0);
  assert.equal(upgradeRow(rows[0]), null);
});

test("script: un valor ilegible se informa como error y no frena a los demás", async () => {
  const rows = mkRows(); rows[0].sol_pass_enc = "v1:AAAA:AAAA:AAAA";
  const lines = [];
  const r = await run(fakeAdmin(rows), { apply: true, log: (l) => lines.push(l) });
  assert.equal(r.failed, 1); assert.ok(lines.some((l) => l.startsWith("✗")));
});
