// C-01 (defensa): que no se cuelen secretos reales en el código.
//   • Ningún archivo de entorno con valores (.env, .env.local…) está versionado en Git.
//   • .gitignore los excluye.
//   • Ningún archivo del proyecto contiene una clave secreta de Culqi en producción, un JWT con
//     rol service_role ni la clave maestra de cifrado escrita en claro.
// Los archivos .env* locales NO se escanean (es normal que existan en tu máquina; el riesgo es subirlos o
// zipearlos: usa `npm run pack:src`).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".vercel", "coverage"]);
const TEXT = /\.(js|jsx|mjs|cjs|ts|tsx|json|md|sql|sh|yml|yaml|html|css|txt|example)$/i;

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* walk(path.join(dir, e.name)); continue; }
    if (/^\.env(\.|$)/.test(e.name) && e.name !== ".env.example") continue;   // entornos locales
    if (!TEXT.test(e.name) && e.name !== ".gitignore") continue;
    const f = path.join(dir, e.name);
    if (fs.statSync(f).size > 2_000_000) continue;
    yield f;
  }
}

const b64json = (s) => { try { return JSON.parse(Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")); } catch { return null; } };
const JWT = /eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{20,}/g;
const CHECKS = [
  { name: "clave secreta de Culqi de producción (sk_live_…)", re: /\bsk_live_[A-Za-z0-9]{16,}/ },
  { name: "clave maestra de cifrado en claro", re: /EINVOICE_ENCRYPTION_KEY\s*[=:]\s*["']?[0-9a-fA-F]{64}\b/ },
  { name: "clave de Resend (re_…)", re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}\b/ },
];

test("no hay secretos reales en los archivos del proyecto", () => {
  const hits = [];
  for (const f of walk(ROOT)) {
    const rel = path.relative(ROOT, f);
    const txt = fs.readFileSync(f, "utf8");
    for (const c of CHECKS) if (c.re.test(txt)) hits.push(`${rel}: ${c.name}`);
    for (const m of txt.matchAll(JWT)) {
      const payload = b64json(m[1]);
      if (payload?.role === "service_role") hits.push(`${rel}: JWT con rol service_role`);
    }
  }
  assert.deepEqual(hits, [], "Quita el secreto del archivo y ROTA la clave (ya se considera expuesta).");
});

test(".gitignore excluye los archivos de entorno con valores reales", () => {
  const gi = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8").split(/\r?\n/).map((l) => l.trim());
  for (const needed of [".env", ".env.*", ".env.local", ".env.admin", ".env.reencrypt"]) assert.ok(gi.includes(needed), `falta ${needed} en .gitignore`);
  assert.ok(gi.includes("!.env.example"), "la plantilla .env.example debe poder versionarse");
});

test("ningún archivo de entorno con valores está versionado en Git (solo .env.example)", (t) => {
  let tracked;
  try { tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n"); }
  catch { return t.skip("no es un repositorio Git (o git no está disponible)"); }
  const bad = tracked.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith(".env.example"));
  assert.deepEqual(bad, [], "Quítalos del índice: git rm --cached <archivo>, y rota las claves que contenían.");
});

test("existe la plantilla .env.example y no contiene valores reales ni comillas/comas sobrantes", () => {
  const lines = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8").split(/\r?\n/).filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l));
  assert.ok(lines.length >= 10);
  for (const l of lines) {
    const v = l.slice(l.indexOf("=") + 1);
    assert.ok(!/^["']|["'],?$|,$/.test(v), `valor con comillas o coma sobrante: ${l.split("=")[0]}`);
  }
});
