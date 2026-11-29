// ─────────────────────────────────────────────────────────────────────────────
// src/utils/passwordPolicy.js
//
// Política de contraseñas ÚNICA para toda la app. La importan el frontend
// (registro, alta de empleados, cambio de contraseña) y el servidor
// (api/create-employee.js, que es la validación que NO se puede saltar).
//
// ANTES (auditoría, hallazgo medio): mínimo de 6 caracteres, repetido en 5 sitios
// distintos, sin ninguna otra comprobación — "123456" y "password" eran válidas.
//
// CRITERIO (inspirado en NIST SP 800-63B): lo que de verdad protege es la
// LONGITUD y NO usar contraseñas conocidas; las reglas de composición
// ("una mayúscula, un símbolo") empujan a "Password1!" y no ayudan.
//   • mínimo 10 caracteres (MIN_LENGTH), máximo 72 BYTES (bcrypt trunca a 72;
//     más largo daría una falsa sensación de seguridad);
//   • no es una contraseña común (lista corta + variantes: "P@ssw0rd2024!");
//   • no es solo números cortos, ni repeticiones, ni secuencias de teclado;
//   • no contiene el correo ni el nombre de la persona.
//
// Módulo ISOMÓRFICO: sin APIs de Node, solo JS estándar.
//
// LÍMITE: validar en el navegador es experiencia de usuario; quien llame
// directo a la API de Supabase se la salta. La aplicación REAL para el registro
// propio es el ajuste de Supabase Auth (ver LEEME: longitud mínima y "leaked
// password protection"). En create-employee sí es obligatoria (servidor).
// ─────────────────────────────────────────────────────────────────────────────

export const MIN_LENGTH = 10;
export const MAX_BYTES = 72;
export const PASSWORD_HINT = `Mínimo ${MIN_LENGTH} caracteres. Mejor una frase larga; evita contraseñas comunes o tu nombre/correo.`;

// Palabras base muy comunes (en minúsculas, sin acentos). Se comparan contra la contraseña
// quitando dígitos/símbolos de los extremos y deshaciendo el "leet" (@→a, 0→o, $→s…).
const COMMON_BASES = new Set(`
password passwd pass passw0rd contrasena clave claves secreto secret admin administrador administrator root user usuario
welcome bienvenido bienvenida qwerty qwertyuiop asdfghjkl asdfghjkll zxcvbnm abc abcdef abcdefg abcdefgh abcdefghij letmein iloveyou
tequiero teamo tequieromucho amor princess princesa monkey dragon master login test prueba temporal temporary default changeme cambiame
inventario inventory invenxio bodega almacen tienda negocio empresa ventas stock compras producto productos facturacion boleta
peru lima cusco arequipa trujillo chiclayo piura miraflores callao futbol football soccer alianza alianzalima universitario cristal
sporting boca river barcelona madrid realmadrid messi cristiano ronaldo jesus dios diosmio familia mivida micasa lindo bonita
sol sunshine shadow superman batman starwars pokemon facebook google whatsapp hotmail gmail outlook yahoo internet computadora
dragonball naruto minecraft fortnite iphone samsung motorola computer hello hola holamundo
enero febrero marzo abril mayo junio julio agosto setiembre septiembre octubre noviembre diciembre verano invierno otono primavera
`.split(/\s+/).filter(Boolean));

// Secuencias en las que una contraseña NO puede estar contenida por completo.
const SEQUENCES = [
  "01234567890123456789", "98765432109876543210",
  "abcdefghijklmnopqrstuvwxyz", "zyxwvutsrqponmlkjihgfedcba",
  "qwertyuiopasdfghjklzxcvbnm", "mnbvcxzlkjhgfdsapoiuytrewq",
  // Teclado en ESPAÑOL: la fila central termina en ñ (que fold() convierte en n).
  "qwertyuiopasdfghjklnzxcvbnm", "mnbvcxznlkjhgfdsapoiuytrewq",
  "1qaz2wsx3edc4rfv5tgb", "1q2w3e4r5t6y7u8i9o0p",
];

const LEET = { "@": "a", "4": "a", "3": "e", "0": "o", "$": "s", "5": "s", "7": "t", "1": "i", "!": "i", "|": "l" };

/** minúsculas + sin acentos (ñ→n), para comparar de forma tolerante. */
function fold(s) {
  return String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function isCommon(pw) {
  const f = fold(pw);
  // núcleo: sin dígitos al inicio ni dígitos/símbolos al final ("Password123!" → "password")
  const core = f.replace(/^[0-9]+/, "").replace(/[0-9!@#$%^&*()_+=.,;:?-]+$/, "");
  if (!core) return false;
  // Sin caracteres "leet" el núcleo queda igual, así que esta sola comprobación cubre ambos casos.
  const unleet = core.replace(/[@43015$7!|]/g, (c) => LEET[c] ?? c);
  return COMMON_BASES.has(unleet);
}

const utf8Bytes = (s) => new TextEncoder().encode(s).length;

/**
 * @param {string} password
 * @param {{ email?: string, name?: string }} [ctx]  datos de la persona, para rechazar derivadas
 * @returns {{ ok: boolean, errors: string[], message: string }}
 */
export function validatePassword(password, { email = "", name = "" } = {}) {
  const errors = [];
  if (typeof password !== "string" || password.length === 0) {
    return { ok: false, errors: ["La contraseña es requerida."], message: "La contraseña es requerida." };
  }
  if (password.length < MIN_LENGTH) errors.push(`Mínimo ${MIN_LENGTH} caracteres.`);
  if (utf8Bytes(password) > MAX_BYTES) errors.push(`Máximo ${MAX_BYTES} caracteres (menos si usas tildes o emojis).`);

  if (errors.length === 0) {
    const f = fold(password);
    if (/^\d+$/.test(password) && password.length < 14) {
      errors.push("No uses solo números: combínalos con letras o alarga la contraseña.");
    } else if (/^(.{1,3})\1+$/.test(password) || SEQUENCES.some((s) => s.includes(f))) {
      errors.push("Evita repeticiones y secuencias como 1234567890 o qwertyuiop.");
    } else if (isCommon(password)) {
      errors.push("Es una contraseña muy común. Elige otra, mejor una frase larga.");
    } else {
      const fm = f.replace(/[^a-z0-9]/g, "");
      const local = fold(String(email).split("@")[0] || "").replace(/[^a-z0-9]/g, "");
      const nameTokens = fold(name).split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
      if ((local.length >= 4 && fm.includes(local)) || (email && f === fold(email)) || nameTokens.some((t) => fm.includes(t))) {
        errors.push("No uses tu correo ni tu nombre dentro de la contraseña.");
      }
    }
  }
  return { ok: errors.length === 0, errors, message: errors[0] || "" };
}

const TEMP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"; // sin I l O 0 1 (ambiguos)

/**
 * Contraseña temporal aleatoria (para que el Dueño no invente "123456" al dar de alta un empleado).
 * Usa crypto.getRandomValues con rechazo de sesgo.
 */
export function generateTempPassword(length = 14) {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.getRandomValues) throw new Error("Este navegador no ofrece un generador aleatorio seguro.");
  const n = TEMP_ALPHABET.length;
  const limit = 256 - (256 % n);
  for (let attempt = 0; attempt < 50; attempt++) {
    let out = "";
    while (out.length < length) {
      const buf = new Uint8Array(length * 2);
      cryptoObj.getRandomValues(buf);
      for (const b of buf) {
        if (b < limit && out.length < length) out += TEMP_ALPHABET[b % n];
      }
    }
    if (validatePassword(out).ok) return out;
  }
  throw new Error("No se pudo generar una contraseña válida.");
}
