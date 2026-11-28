// Cifrado en reposo (AES-256-GCM) de las credenciales de facturación electrónica:
// clave SOL, certificado digital y token del proveedor (APIsPERU).
//
// CLAVES (solo en el entorno del servidor; cada una = 64 caracteres hexadecimales = 32 bytes).
// Genérala con:  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
//   EINVOICE_ENCRYPTION_KEY       clave vigente (cifra todo lo nuevo)
//   EINVOICE_ENCRYPTION_KEY_ID    nombre de la clave vigente (por defecto "k1"; letras, números, _ y -; máx. 16)
//   EINVOICE_ENCRYPTION_OLD_KEYS  claves anteriores, para poder LEER lo ya cifrado: "k0:<hex>,k-1:<hex>"
//
// FORMATOS
//   v2:<keyId>:<iv b64>:<tag b64>:<cifrado b64>   (actual) — lleva el id de la clave y datos asociados (AAD):
//        el cifrado queda ligado a "<company_id>|<campo>", así un valor copiado a otra empresa u otro campo
//        no se descifra.
//   v1:<iv b64>:<tag b64>:<cifrado b64>            (heredado) — sin id ni AAD; se sigue pudiendo leer.
//
// ROTAR LA CLAVE: 1) pasa la clave actual a EINVOICE_ENCRYPTION_OLD_KEYS como "<idActual>:<hex>";
// 2) pon la nueva en EINVOICE_ENCRYPTION_KEY con otro EINVOICE_ENCRYPTION_KEY_ID; 3) ejecuta
// scripts/reencrypt-einvoice.mjs para re-cifrar lo guardado; 4) cuando no quede nada con la clave vieja, retírala.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const HEX64 = /^[0-9a-fA-F]{64}$/;
const KEY_ID = /^[A-Za-z0-9_-]{1,16}$/;
const configError = (msg) => Object.assign(new Error(msg), { status: 500, expose: false, config: true });

export const encryptionConfigured = () => HEX64.test(process.env.EINVOICE_ENCRYPTION_KEY || "");

function currentKey() {
  const hex = process.env.EINVOICE_ENCRYPTION_KEY || "";
  if (!HEX64.test(hex)) throw configError("Falta EINVOICE_ENCRYPTION_KEY (64 caracteres hexadecimales) en el servidor.");
  const id = process.env.EINVOICE_ENCRYPTION_KEY_ID || "k1";
  if (!KEY_ID.test(id)) throw configError("EINVOICE_ENCRYPTION_KEY_ID no es válido (letras, números, _ y -; máx. 16).");
  return { id, key: Buffer.from(hex, "hex") };
}

/** Claves por id: la vigente + las anteriores. */
function keyring() {
  const cur = currentKey();
  const ring = new Map([[cur.id, cur.key]]);
  for (const part of String(process.env.EINVOICE_ENCRYPTION_OLD_KEYS || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const [id, hex] = part.split(":");
    if (!KEY_ID.test(id || "") || !HEX64.test(hex || "")) throw configError("EINVOICE_ENCRYPTION_OLD_KEYS tiene un formato inválido (esperado: id:hex,id:hex).");
    if (!ring.has(id)) ring.set(id, Buffer.from(hex, "hex"));
  }
  return { ring, cur };
}

/** AAD que liga un valor cifrado a su empresa y campo. Sin empresa → sin ligadura. */
export const secretAad = (companyId, field) => (companyId ? `${companyId}|${field}` : "");

export function encryptSecret(plain, aad = "") {
  const { id, key } = currentKey();
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(String(aad), "utf8"));
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return ["v2", id, iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}

function open(key, iv, tag, enc, aad) {
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  if (aad !== null) d.setAAD(Buffer.from(String(aad), "utf8"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}

export function decryptSecret(stored, aad = "") {
  const parts = String(stored || "").split(":");
  const { ring } = keyring();
  if (parts[0] === "v2") {
    const [, id, iv, tag, enc] = parts;
    if (!id || !iv || !tag || enc === undefined) throw new Error("Credencial cifrada con formato desconocido.");
    const key = ring.get(id);
    if (!key) throw configError(`La credencial está cifrada con la clave "${id}", que no está configurada en el servidor.`);
    return open(key, iv, tag, enc, aad);
  }
  if (parts[0] === "v1") {
    const [, iv, tag, enc] = parts;
    if (!iv || !tag || enc === undefined) throw new Error("Credencial cifrada con formato desconocido.");
    let last;
    for (const key of ring.values()) {            // v1 no dice con qué clave: se prueban la vigente y las anteriores
      try { return open(key, iv, tag, enc, null); } catch (e) { last = e; }
    }
    throw last;
  }
  throw new Error("Credencial cifrada con formato desconocido.");
}

/** ¿Está guardado en un formato cifrado conocido (y no en texto plano)? */
export const isEncrypted = (stored) => /^v[12]:/.test(String(stored || ""));

/**
 * Valor listo para usar: descifra si está cifrado; si es un valor heredado en texto plano
 * (el token de APIsPERU antes de M-03) lo devuelve tal cual.
 */
export function readSecret(stored, aad = "") {
  if (stored == null || stored === "") return stored;
  return isEncrypted(stored) ? decryptSecret(stored, aad) : String(stored);
}

/** ¿`stored` está en el formato vigente (v2 con la clave vigente)? Para el script de re-cifrado. */
export function isCurrent(stored) {
  const p = String(stored || "").split(":");
  return p[0] === "v2" && p[1] === currentKey().id;
}
