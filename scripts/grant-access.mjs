#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// scripts/grant-access.mjs — concede días de cortesía a una empresa.
//
// Inicia sesión con TU cuenta de Supabase (debe estar en public.platform_admins)
// y llama a POST /api/grant-access con ese token. Reemplaza al antiguo
// "curl con ADMIN_SECRET": ahora cada concesión queda atribuida a una persona.
//
// Uso:
//   node --env-file=.env.admin scripts/grant-access.mjs <companyId> <dias> "<motivo>"
//
// .env.admin (archivo SOLO con estas variables; no uses .env.local, que trae
// la service_role):
//   SUPABASE_URL=https://xxxx.supabase.co
//   SUPABASE_ANON_KEY=...           (la clave pública anon)
//   INVENXIO_API_URL=https://app.tu-dominio.com
//   ADMIN_EMAIL=tu@correo.com
//   ADMIN_PASSWORD=...              (opcional: si falta, se pide por teclado sin mostrarla)
// ─────────────────────────────────────────────────────────────────────────────
import { createClient } from "@supabase/supabase-js";

function fail(msg, code = 1) {
  console.error(`✗ ${msg}`);
  process.exit(code);
}

function askHidden(prompt) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) return resolve("");
    process.stdout.write(prompt);
    const chars = [];
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    const onData = (ch) => {
      if (ch === "\u0003") { process.stdout.write("\n"); process.exit(130); }
      if (ch === "\r" || ch === "\n") {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.off("data", onData);
        process.stdout.write("\n");
        return resolve(chars.join(""));
      }
      if (ch === "\u007f") chars.pop();
      else chars.push(ch);
    };
    process.stdin.on("data", onData);
  });
}

const [companyId, diasArg, ...motivoParts] = process.argv.slice(2);
const motivo = motivoParts.join(" ").trim();
const dias = Number(diasArg);
if (!companyId || !Number.isInteger(dias) || dias < 1 || motivo.length < 3) {
  fail('Uso: node --env-file=.env.admin scripts/grant-access.mjs <companyId> <dias 1-365> "<motivo>"', 2);
}

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const api = (process.env.INVENXIO_API_URL || "").replace(/\/+$/, "");
const email = process.env.ADMIN_EMAIL;
if (!url || !anon) fail("Faltan SUPABASE_URL y SUPABASE_ANON_KEY.");
if (!api) fail("Falta INVENXIO_API_URL (ej. https://app.tu-dominio.com).");
if (!email) fail("Falta ADMIN_EMAIL.");
const password = process.env.ADMIN_PASSWORD || (await askHidden(`Contraseña de ${email}: `));
if (!password) fail("Falta la contraseña (ADMIN_PASSWORD o terminal interactiva).");

const supabase = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
const { data, error } = await supabase.auth.signInWithPassword({ email, password });
if (error || !data?.session?.access_token) fail(`No se pudo iniciar sesión: ${error?.message || "sin sesión"}`);

const res = await fetch(`${api}/api/grant-access`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
  body: JSON.stringify({ companyId, dias, motivo }),
});
const out = await res.json().catch(() => ({}));
if (!res.ok || !out.ok) fail(`El servidor respondió ${res.status}: ${out.error || "error desconocido"}`);

console.log(`✓ Concedidos ${out.dias} días a ${out.companyId}`);
console.log(`  plan: ${out.plan} · activo hasta: ${out.paidUntil}`);
console.log(`  registrado a nombre de: ${out.grantedBy}`);
