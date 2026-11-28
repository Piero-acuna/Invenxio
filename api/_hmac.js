// Hash con clave (HMAC-SHA256) para datos personales que se guardan o se usan como llave (IP, correo).
//
// Un SHA-256 simple de una IP es reversible por fuerza bruta (el espacio IPv4 son 4 300 millones de valores y se
// recorre en minutos). Con una clave que solo conoce el servidor, quien robe la base no puede reconstruir las IP.
//
// Clave: COMPLAINTS_IP_HMAC_KEY (≥ 16 caracteres, recomendada y propia). Si no está definida se deriva una subclave
// de SUPABASE_SERVICE_ROLE_KEY (o, en su defecto, de EINVOICE_ENCRYPTION_KEY), que el servidor ya necesita para
// funcionar. Cambiar la clave cambia los hashes nuevos: los anteriores dejan de coincidir (no se pueden correlacionar).
import { createHmac } from "node:crypto";

const MIN_KEY = 16;

function key() {
  const dedicated = String(process.env.COMPLAINTS_IP_HMAC_KEY || "");
  if (dedicated.length >= MIN_KEY) return dedicated;
  const base = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.EINVOICE_ENCRYPTION_KEY || "";
  if (!base) return null;
  return createHmac("sha256", base).update("invenxio:keyed-hash:v1").digest();   // subclave: no se usa la clave original tal cual
}

/** ¿Hay una clave con la que firmar? */
export const keyedHashAvailable = () => key() !== null;

/**
 * HMAC-SHA256 hex de `value` separado por `context` (misma entrada en otro contexto da otro valor).
 * Devuelve null si el servidor no tiene ninguna clave configurada (nunca cae a un hash sin clave).
 */
export function keyedHash(context, value, len = 32) {
  const k = key();
  if (k === null) return null;
  return createHmac("sha256", k).update(`${context}|${value}`).digest("hex").slice(0, len);
}
