import test from "node:test";
import assert from "node:assert/strict";
import { countryEvidence, evaluateCountry, REQUIRED_COUNTRY, MAX_MISMATCHES_PER_DAY } from "../../api/_countryCheck.js";

test("constantes: Perú y 3 intentos por día", () => { assert.equal(REQUIRED_COUNTRY, "PE"); assert.equal(MAX_MISMATCHES_PER_DAY, 3); });

test("countryEvidence lee issuer e IP del objeto token y normaliza", () => {
  assert.deepEqual(countryEvidence({ iin: { issuer: { country_code: "us" } }, client: { ip_country_code: " pe " } }), { issuer: "US", ip: "PE" });
});

test("countryEvidence tolera todo lo raro sin lanzar", () => {
  for (const x of [undefined, null, 0, "x", [], {}, { iin: 1 }, { iin: { issuer: null } }, { client: "x" }, { iin: { issuer: { country_code: 5 } } }, { iin: { issuer: { country_code: "USA" } } }, { iin: { issuer: { country_code: "" } } }])
    assert.deepEqual(countryEvidence(x), { issuer: null, ip: null }, JSON.stringify(x));
});

test("evaluateCountry: matriz completa (modo enforce)", () => {
  const E = (i, p) => evaluateCountry({ issuer: i, ip: p });
  assert.equal(E("PE", "PE"), "pass"); assert.equal(E("PE", "US"), "pass"); assert.equal(E("MX", "PE"), "pass");
  assert.equal(E("PE", null), "pass"); assert.equal(E(null, "PE"), "pass");
  assert.equal(E("MX", "MX"), "mismatch"); assert.equal(E("US", null), "mismatch"); assert.equal(E(null, "AR"), "mismatch"); assert.equal(E("MX", "US"), "mismatch");
  assert.equal(E(null, null), "unknown");
});

test("evaluateCountry: modos monitor y off", () => {
  assert.equal(evaluateCountry({ issuer: "MX", ip: "MX" }, "monitor"), "monitor");
  assert.equal(evaluateCountry({ issuer: "PE", ip: "PE" }, "monitor"), "pass");
  assert.equal(evaluateCountry({ issuer: null, ip: null }, "monitor"), "unknown");
  assert.equal(evaluateCountry({ issuer: "MX", ip: "MX" }, "off"), "skipped");
});
