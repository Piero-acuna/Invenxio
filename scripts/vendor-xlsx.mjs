#!/usr/bin/env node
// L-06 — Deja de depender de cdn.sheetjs.com en cada instalación/build.
//
// `xlsx` (SheetJS) ya no se publica en npm, así que package.json lo toma de https://cdn.sheetjs.com/…: si esa CDN
// falla o está bloqueada, `npm ci` (tu máquina, CI, Vercel) falla. Este script:
//   1. descarga UNA vez el .tgz oficial desde la CDN,
//   2. verifica que su hash SHA-512 coincide con el que ya fija package-lock.json (integridad intacta),
//   3. lo guarda en vendor/ y apunta package.json a ese archivo local (file:vendor/…).
// Después ejecuta `npm install` (actualiza el lockfile) y haz commit de vendor/, package.json y package-lock.json.
//
//   node scripts/vendor-xlsx.mjs            descarga, verifica y deja el proyecto apuntando a vendor/
//   node scripts/vendor-xlsx.mjs --check    solo informa si ya está vendorizado
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** SHA-512 en el formato de npm ("sha512-<base64>"). */
export const sri = (buf) => "sha512-" + createHash("sha512").update(buf).digest("base64");

/** Lanza si el contenido no coincide con la integridad esperada. */
export function verifyIntegrity(buf, expected) {
  const got = sri(buf);
  if (got !== expected) throw new Error(`La integridad no coincide.\n  esperada: ${expected}\n  obtenida: ${got}\nNo se guardó nada.`);
}

/** Datos de xlsx fijados en el lockfile: { version, resolved, integrity }. */
export function lockedXlsx(lock) {
  const e = lock?.packages?.["node_modules/xlsx"];
  if (!e?.resolved || !e?.integrity || !e?.version) throw new Error("package-lock.json no tiene una entrada completa para xlsx.");
  return { version: e.version, resolved: e.resolved, integrity: e.integrity };
}

/** package.json con xlsx apuntando al archivo local. */
export function pointToVendored(pkg, file) {
  return { ...pkg, dependencies: { ...pkg.dependencies, xlsx: `file:${file}` } };
}

async function main() {
  const pkgPath = path.join(ROOT, "package.json");
  const lockPath = path.join(ROOT, "package-lock.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const current = pkg.dependencies?.xlsx || "";
  if (process.argv.includes("--check")) {
    console.log(current.startsWith("file:") ? `xlsx ya está vendorizado (${current}).` : `xlsx se descarga de la CDN (${current}). Ejecuta: node scripts/vendor-xlsx.mjs`);
    return;
  }
  if (current.startsWith("file:")) { console.log(`xlsx ya apunta a ${current}; nada que hacer.`); return; }
  const { version, resolved, integrity } = lockedXlsx(JSON.parse(fs.readFileSync(lockPath, "utf8")));
  console.log(`Descargando ${resolved} …`);
  const res = await fetch(resolved, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`La CDN respondió ${res.status}.`);
  const buf = Buffer.from(await res.arrayBuffer());
  verifyIntegrity(buf, integrity);
  const rel = `vendor/xlsx-${version}.tgz`;
  fs.mkdirSync(path.join(ROOT, "vendor"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, rel), buf);
  fs.writeFileSync(pkgPath, JSON.stringify(pointToVendored(pkg, rel), null, 2) + "\n");
  console.log(`Listo: ${rel} (${(buf.length / 1048576).toFixed(1)} MB, integridad verificada).`);
  console.log("Siguiente: npm install   (actualiza package-lock.json)  y haz commit de vendor/, package.json y package-lock.json.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
}
