// Cifrado en reposo (AES-256-GCM) de las credenciales de SUNAT: clave SOL y certificado digital.
// La clave maestra vive SOLO en el entorno del servidor: EINVOICE_ENCRYPTION_KEY = 64 caracteres
// hexadecimales (32 bytes). Genérala con:  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
// Formato guardado: "v1:<iv b64>:<tag b64>:<cifrado b64>".
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function masterKey() {
  const hex = process.env.EINVOICE_ENCRYPTION_KEY || "";
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw Object.assign(new Error("Falta EINVOICE_ENCRYPTION_KEY (64 caracteres hexadecimales) en el servidor."), { status: 500, expose: false, config: true });
  }
  return Buffer.from(hex, "hex");
}

export const encryptionConfigured = () => /^[0-9a-fA-F]{64}$/.test(process.env.EINVOICE_ENCRYPTION_KEY || "");

export function encryptSecret(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", masterKey(), iv);
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}

export function decryptSecret(stored) {
  const [v, iv, tag, enc] = String(stored || "").split(":");
  if (v !== "v1" || !iv || !tag || enc === undefined) throw new Error("Credencial cifrada con formato desconocido.");
  const d = createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}
