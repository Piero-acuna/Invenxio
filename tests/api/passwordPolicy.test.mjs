import test from "node:test";
import assert from "node:assert/strict";
import { validatePassword, generateTempPassword, MIN_LENGTH, MAX_BYTES } from "../../src/utils/passwordPolicy.js";

const ok = (p, ctx) => validatePassword(p, ctx).ok;
const why = (p, ctx) => validatePassword(p, ctx).message;

test("límites de longitud: 9 no, 10 sí; vacío / no-string no", () => {
  assert.equal(MIN_LENGTH, 10);
  assert.equal(ok("aB3$eF6hJ"), false);
  assert.match(why("aB3$eF6hJ"), /Mínimo 10/);
  assert.equal(ok("aB3$eF6hJk"), true);
  for (const bad of ["", undefined, null, 12345678901234, {}]) assert.equal(ok(bad), false);
});

test("máximo 72 BYTES (bcrypt trunca): 72 ASCII sí, 73 no; con 'ñ' (2 bytes) se cuenta en bytes", () => {
  assert.equal(MAX_BYTES, 72);
  const base = "Xk9#mQ2$vL";                       // 10
  const p72 = (base.repeat(8)).slice(0, 72); const p73 = p72 + "z";
  assert.equal(ok(p72), true); assert.equal(ok(p73), false);
  const nn = "ñ".repeat(37) + "Xk9#mQ2$vL";       // 37 caracteres = 74 bytes + 10
  assert.equal(nn.length, 47); assert.equal(ok(nn), false); assert.match(why(nn), /Máximo 72/);
});

test("rechaza las contraseñas que ANTES eran válidas (6+ caracteres)", () => {
  for (const p of ["123456", "1234567", "password", "qwerty123", "abc12345"]) assert.equal(ok(p), false, p);
});

test("rechaza contraseñas comunes y sus variantes (sufijos, leet, mayúsculas, acentos)", () => {
  const weak = ["Password123!", "password2024", "P@ssw0rd2024!", "PASSWORD-2024", "contraseña2024", "Contrasena#1", "123contrasena",
    "invenxio2024", "Invenxio.2025!", "inventario123", "bienvenido2024", "Qwerty12345", "iloveyou2024", "tequieromucho1", "admin12345!" ];
  for (const p of weak) assert.equal(ok(p), false, `${p} debería rechazarse`);
});

test("rechaza solo-números cortos, repeticiones y secuencias de teclado", () => {
  for (const p of ["1234567890", "0000000000", "98765432109", "123456789012", "aaaaaaaaaa", "abababababab", "abcabcabcabc", "qwertyuiop", "asdfghjklñ", "abcdefghij", "1q2w3e4r5t6y"])
    assert.equal(ok(p), false, p);
  assert.equal(ok("12345678901234"), false, "14 dígitos consecutivos: es una secuencia");
  assert.equal(ok("48391027561843"), true, "≥14 dígitos aleatorios: la regla 'solo números' ya no aplica");
  // fila central del teclado en español (termina en ñ), en ambos sentidos
  for (const p of ["asdfghjklñ", "ñlkjhgfdsa"]) assert.equal(ok(p), false, p);
});

test("rechaza contraseñas con el correo o el nombre de la persona", () => {
  assert.equal(ok("juanperez2024", { name: "Juan Pérez" }), false);
  assert.equal(ok("xX-Perez-77-qZ", { name: "Juan Pérez" }), false);
  assert.equal(ok("MariaLopez#88x", { email: "maria.lopez@x.pe" }), false);
  assert.equal(ok("Zz-lopezmaria-9", { email: "lopezmaria@x.pe" }), false);
  assert.equal(ok("pedro.rios@tienda.pe", { email: "pedro.rios@tienda.pe" }), false);
  assert.match(why("juanperez2024", { name: "Juan Pérez" }), /correo ni tu nombre/);
});

test("NO rechaza por nombres cortos (<4) ni por coincidencias que no existen", () => {
  assert.equal(ok("Tomate azul bajo la lluvia", { name: "Ana Li", email: "al@x.pe" }), true);
  assert.equal(ok("Cielo-rojo-Montaña-81", { name: "Juan Pérez", email: "juan@x.pe" }), true);
});

test("acepta frases largas y contraseñas aleatorias, aunque tengan espacios o tildes", () => {
  for (const p of ["Mi perro Rocky nació en 2019", "tomate-azul-lluvia", "correct horse battery staple", "Xk9#mQ2$vLw7", "señor-ñandú-cascada-42", "Nº5 de Chanel y 3 limones"])
    assert.equal(ok(p), true, p);
});

test("devuelve un mensaje en español y la lista de errores", () => {
  const r = validatePassword("123456");
  assert.equal(r.ok, false); assert.ok(Array.isArray(r.errors) && r.errors.length >= 1); assert.equal(r.message, r.errors[0]);
});

test("generateTempPassword: 14 caracteres, alfabeto sin ambiguos, siempre válida y distinta cada vez", () => {
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const p = generateTempPassword();
    assert.match(p, /^[A-HJ-NP-Za-km-z2-9]{14}$/);
    assert.equal(ok(p), true);
    seen.add(p);
  }
  assert.equal(seen.size, 300, "300 contraseñas, 300 distintas");
  assert.equal(generateTempPassword(20).length, 20);
});

test("generateTempPassword: sin sesgo de módulo (cada carácter ≈ 1/57; un sesgo de módulo daría ±11 %)", () => {
  // 40 000 contraseñas × 14 = 560 000 caracteres → ~9 825 por carácter, ruido ≈ 1 % (σ).
  // Margen del 5 % = 5σ: falso fallo ≈ 3e-5. Sin rechazo de sesgo (256 % 57 = 28) los 28 primeros
  // caracteres saldrían ~+11 % y el resto ~−11 % (≈ 11σ): se detectaría siempre.
  const counts = {}; let total = 0;
  for (let i = 0; i < 40000; i++) for (const c of generateTempPassword()) { counts[c] = (counts[c] || 0) + 1; total++; }
  const n = Object.keys(counts).length;
  assert.equal(n, 57, "los 57 caracteres del alfabeto aparecen");
  const expected = total / n;
  for (const [c, k] of Object.entries(counts)) assert.ok(Math.abs(k - expected) / expected < 0.05, `${c}: ${k} vs ~${expected.toFixed(0)}`);
});
