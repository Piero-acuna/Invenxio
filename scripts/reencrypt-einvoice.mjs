#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// scripts/reencrypt-einvoice.mjs — pasa las credenciales de facturación electrónica
// guardadas al formato vigente (v2 con la clave vigente y AAD por empresa+campo):
//   · token de APIsPERU guardado en texto plano (antes de la corrección M-03)
//   · valores v1 (sin id de clave ni AAD)
//   · valores v2 cifrados con una clave anterior (rotación)
//
// SIMULACRO por defecto: solo cuenta. Con --apply escribe. Es idempotente y no toca
// lo que ya está en el formato vigente. Verifica que cada valor re-cifrado se descifre
// igual al original ANTES de escribirlo.
//
// Uso (desde un equipo de confianza; usa la service_role, no la subas a ningún repo):
//   node --env-file=.env.reencrypt scripts/reencrypt-einvoice.mjs            # simulacro
//   node --env-file=.env.reencrypt scripts/reencrypt-einvoice.mjs --apply
//
// .env.reencrypt: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, EINVOICE_ENCRYPTION_KEY
//   (+ EINVOICE_ENCRYPTION_KEY_ID y EINVOICE_ENCRYPTION_OLD_KEYS si rotaste la clave).
// ─────────────────────────────────────────────────────────────────────────────
import { pathToFileURL } from "node:url";
import { encryptSecret, readSecret, isCurrent, isEncrypted, secretAad } from "../api/_crypto.js";

export const FIELDS = ["api_token", "sol_pass_enc", "cert_pfx_enc", "cert_pass_enc"];

/** @returns {{patch: object, fields: string[]}|null} columnas a escribir, o null si ya está todo al día. */
export function upgradeRow(row) {
  const patch = {};
  for (const f of FIELDS) {
    const v = row[f];
    if (v == null || v === "") continue;
    if (isEncrypted(v) && isCurrent(v)) continue;
    const aad = secretAad(row.company_id, f);
    const plain = readSecret(v, aad);
    const next = encryptSecret(plain, aad);
    if (readSecret(next, aad) !== plain) throw new Error(`Verificación fallida para ${f} de ${row.company_id}`);
    patch[f] = next;
  }
  const fields = Object.keys(patch);
  return fields.length ? { patch, fields } : null;
}

/** Recorre einvoice_settings. `admin` = cliente supabase (service_role). */
export async function run(admin, { apply = false, log = console.log } = {}) {
  const { data, error } = await admin.from("einvoice_settings").select("company_id, " + FIELDS.join(", "));
  if (error) throw new Error(`lectura: ${error.message}`);
  const out = { scanned: data.length, upgraded: 0, failed: 0 };
  for (const row of data) {
    let up;
    try { up = upgradeRow(row); }
    catch (e) { out.failed++; log(`✗ ${row.company_id}: ${e.message}`); continue; }
    if (!up) continue;
    if (apply) {
      const { error: werr } = await admin.from("einvoice_settings").update(up.patch).eq("company_id", row.company_id);
      if (werr) { out.failed++; log(`✗ ${row.company_id}: ${werr.message}`); continue; }
    }
    out.upgraded++;
    log(`${apply ? "✓ actualizado" : "· por actualizar"} ${row.company_id}: ${up.fields.join(", ")}`);
  }
  log(`${apply ? "Listo" : "Simulacro"}: ${out.scanned} empresas revisadas, ${out.upgraded} ${apply ? "actualizadas" : "por actualizar"}, ${out.failed} con error.`);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { supabaseAdmin } = await import("../api/_supabaseAdmin.js");
  const out = await run(supabaseAdmin(), { apply: process.argv.includes("--apply") });
  process.exit(out.failed ? 1 : 0);
}
