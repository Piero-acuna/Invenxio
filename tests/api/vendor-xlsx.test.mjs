// L-06: la lógica del script que vendoriza xlsx (sin red).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sri, verifyIntegrity, lockedXlsx, pointToVendored } from "../../scripts/vendor-xlsx.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("verifyIntegrity: acepta el contenido correcto y rechaza cualquier alteración", () => {
  const buf = Buffer.from("contenido del tgz");
  assert.doesNotThrow(() => verifyIntegrity(buf, sri(buf)));
  assert.throws(() => verifyIntegrity(Buffer.from("contenido del tgz!"), sri(buf)), /integridad no coincide/);
});

test("lockedXlsx: lee versión, URL e integridad del lockfile y falla si faltan", () => {
  const lock = { packages: { "node_modules/xlsx": { version: "0.20.3", resolved: "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz", integrity: "sha512-abc" } } };
  assert.deepEqual(lockedXlsx(lock), { version: "0.20.3", resolved: lock.packages["node_modules/xlsx"].resolved, integrity: "sha512-abc" });
  assert.throws(() => lockedXlsx({ packages: {} }), /entrada completa/);
});

test("pointToVendored: solo cambia la dependencia xlsx", () => {
  const out = pointToVendored({ name: "x", dependencies: { react: "^19", xlsx: "https://cdn.sheetjs.com/a.tgz" }, devDependencies: { a: "1" } }, "vendor/xlsx-0.20.3.tgz");
  assert.equal(out.dependencies.xlsx, "file:vendor/xlsx-0.20.3.tgz");
  assert.equal(out.dependencies.react, "^19"); assert.deepEqual(out.devDependencies, { a: "1" });
});

test("el proyecto declara xlsx o desde la CDN fijada por integridad o desde vendor/ (que existe)", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const dep = pkg.dependencies?.xlsx;
  if (!dep) return;                                   // el sandbox de pruebas puede no declararlo
  if (dep.startsWith("file:")) assert.ok(fs.existsSync(path.join(ROOT, dep.slice(5))), `falta ${dep.slice(5)}`);
  else assert.match(dep, /^https:\/\/cdn\.sheetjs\.com\/xlsx-\d+\.\d+\.\d+\/xlsx-\d+\.\d+\.\d+\.tgz$/, "versión fijada, no un rango");
});
