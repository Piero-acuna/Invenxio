// Firma digital XMLDSig (enveloped) del comprobante con el certificado .pfx de la empresa.
// Parámetros que SUNAT acepta para el SEE: c14n 1.0, RSA-SHA1/SHA1, Reference URI="" y la firma dentro
// de ext:UBLExtensions/ext:UBLExtension/ext:ExtensionContent. La clave privada solo vive en memoria.
import { SignedXml } from "xml-crypto";
import forge from "node-forge";
import { SIGNATURE_ID } from "./_ubl.js";

const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";

/**
 * Abre un PKCS#12 (.pfx/.p12) en base64. Lanza Error con mensaje legible si la clave es incorrecta,
 * no trae clave privada/certificado, o el certificado venció.
 * @returns {{ privateKeyPem: string, certPem: string, notAfter: Date, subject: string }}
 */
export function loadPfx(pfxBase64, passphrase) {
  let p12;
  try {
    const der = forge.util.decode64(String(pfxBase64 || "").replace(/\s+/g, ""));
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), false, String(passphrase ?? ""));
  } catch (e) {
    const msg = String(e?.message || "");
    if (/mac|password|invalid/i.test(msg)) throw new Error("La contraseña del certificado es incorrecta.");
    throw new Error("El archivo del certificado no es un .pfx/.p12 válido.");
  }
  const oid = forge.pki.oids;
  const bags = (t) => p12.getBags({ bagType: t })[t] || [];
  const key = [...bags(oid.pkcs8ShroudedKeyBag), ...bags(oid.keyBag)].map((b) => b.key).find(Boolean);
  if (!key) throw new Error("El certificado no contiene clave privada.");
  const certs = bags(oid.certBag).map((b) => b.cert).filter(Boolean);
  const mine = certs.find((c) => c.publicKey?.n && key.n && c.publicKey.n.compareTo(key.n) === 0) || certs[0];
  if (!mine) throw new Error("El archivo no contiene un certificado.");
  const now = new Date();
  if (mine.validity.notAfter < now) throw new Error(`El certificado venció el ${mine.validity.notAfter.toISOString().slice(0, 10)}.`);
  if (mine.validity.notBefore > now) throw new Error("El certificado todavía no es válido.");
  const cn = mine.subject.getField("CN")?.value || "";
  return {
    privateKeyPem: forge.pki.privateKeyToPem(key),
    certPem: forge.pki.certificateToPem(mine),
    notAfter: mine.validity.notAfter,
    subject: cn,
  };
}

/** Firma el XML UBL y devuelve { xml, digest } (digest = DigestValue, para el código QR). */
export function signUbl(xml, { privateKeyPem, certPem }) {
  const sig = new SignedXml({
    privateKey: privateKeyPem,
    publicCert: certPem,
    signatureAlgorithm: "http://www.w3.org/2000/09/xmldsig#rsa-sha1",
    canonicalizationAlgorithm: C14N,
    getKeyInfoContent: SignedXml.getKeyInfoContent,
  });
  sig.addReference({
    xpath: "/*",
    isEmptyUri: true,
    digestAlgorithm: "http://www.w3.org/2000/09/xmldsig#sha1",
    transforms: [ENVELOPED, C14N],
  });
  sig.computeSignature(xml, {
    prefix: "ds",
    attrs: { Id: SIGNATURE_ID },
    location: { reference: "//*[local-name(.)='ExtensionContent']", action: "append" },
  });
  const signed = sig.getSignedXml();
  const digest = /<(?:ds:)?DigestValue>([^<]+)<\/(?:ds:)?DigestValue>/.exec(signed)?.[1] || null;
  return { xml: signed, digest };
}

/** Verifica una firma (usado en pruebas y como autochequeo antes de enviar). */
export function verifySignature(signedXml, certPem) {
  const v = new SignedXml({ publicCert: certPem });
  const m = /<ds:Signature[\s\S]*<\/ds:Signature>/.exec(signedXml);
  if (!m) return false;
  v.loadSignature(m[0]);
  return v.checkSignature(signedXml);
}
