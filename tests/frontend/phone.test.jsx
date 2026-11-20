import test from "node:test";
import assert from "node:assert/strict";
import { normalizePePhone, formatPePhone } from "../../src/utils/phone.js";
test("normaliza celulares peruanos y rechaza inválidos", () => {
  assert.equal(normalizePePhone("987 654 321"), "987654321");
  assert.equal(normalizePePhone("+51 987-654-321"), "987654321");
  assert.equal(normalizePePhone("51987654321"), "987654321");
  assert.equal(normalizePePhone(""), "");
  assert.equal(normalizePePhone(null), "");
  assert.equal(normalizePePhone("abc"), "");        // sin dígitos = vacío: los formularios deben tratarlo como inválido
  for (const bad of ["812345678", "98765432", "9876543210", "+1 987654321"]) assert.equal(normalizePePhone(bad), null, bad);
  assert.equal(formatPePhone("987654321"), "+51 987 654 321");
  assert.equal(formatPePhone("x"), "");
});
