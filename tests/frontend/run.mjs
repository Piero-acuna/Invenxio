// Compila cada *.test.jsx con esbuild (alias a stubs) y lo ejecuta con node:test sobre jsdom.
// Requiere (devDependencies): esbuild, jsdom, @testing-library/react, @testing-library/dom
// Uso:  node tests/frontend/run.mjs [archivo.test.jsx]
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const out = path.join(root, "node_modules/.cache/frontend-tests");
fs.mkdirSync(out, { recursive: true });
const only = process.argv[2];
const tests = fs.readdirSync(here).filter((f) => f.endsWith(".test.jsx") && (!only || f === only));
let failed = 0;

for (const file of tests) {
  const realAuth = file.startsWith("AuthContext");
  const alias = {
    name: "alias",
    setup(b) {
      b.onResolve({ filter: /lib\/supabaseClient$/ }, () => ({ path: path.join(here, "stubs/supabaseClient.js") }));
      b.onResolve({ filter: /services\/dataService$/ }, () => ({ path: path.join(here, "stubs/dataService.js") }));
      b.onResolve({ filter: /components\/BarcodeUI$|^\.{1,2}\/BarcodeUI$/ }, () => ({ path: path.join(here, "stubs/BarcodeUI.jsx") }));
      b.onResolve({ filter: /data\/transactions$/ }, () => ({ path: path.join(here, "stubs/transactions.js") }));
      if (file.startsWith("BillingTab")) {   // las secciones de SUNAT tienen sus propias pruebas: aquí se sustituyen por un hueco
        b.onResolve({ filter: /\/(EinvoiceSettings|EinvoiceDocuments)$/ }, () => ({ path: path.join(here, "stubs/Empty.jsx") }));
      }
      if (file.startsWith("SaleReceipt")) b.onResolve({ filter: /utils\/emitReceiptDocument$/ }, () => ({ path: path.join(here, "stubs/emitReceiptDocument.js") }));
      if (!realAuth) b.onResolve({ filter: /contexts\/AuthContext(\.jsx)?$/ }, () => ({ path: path.join(here, "stubs/AuthContext.jsx") }));
      if (file.startsWith("App.")) {   // App.jsx: se sustituyen las pantallas pesadas; ChangePasswordScreen y ErrorBoundary son los reales
        b.onResolve({ filter: /\/InventorySystem$/ }, () => ({ path: path.join(here, "stubs/InventorySystem.jsx") }));
        b.onResolve({ filter: /components\/Login$/ }, () => ({ path: path.join(here, "stubs/Login.jsx") }));
      }
    },
  };
  const outfile = path.join(out, file.replace(".jsx", ".mjs"));
  await build({
    entryPoints: [path.join(here, file)], outfile, bundle: true, platform: "node", format: "esm",
    jsx: "automatic", loader: { ".js": "jsx" }, external: ["jsdom", "xlsx"], plugins: [alias], logLevel: "error",
    // Los *.prod.test.jsx se compilan como PRODUCCIÓN (import.meta.env.PROD=true) para probar el cableado real de la telemetría.
    define: { "import.meta.env": file.includes(".prod.") ? '{"PROD":true,"VITE_APP_RELEASE":"abc123def456"}' : '{"VITE_CULQI_PUBLIC_KEY":"pk_test_prueba"}' },
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  console.log(`\n▶ ${file}`);
  const r = spawnSync(process.execPath, ["--test", "--test-force-exit", "--test-reporter=spec", outfile], { stdio: "inherit", cwd: root });
  if (r.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
