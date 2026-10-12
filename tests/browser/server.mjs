import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

// Certificado autofirmado SOLO para pruebas locales (https://localhost). Se genera una vez con openssl.
function localCert() {
  const dir = path.join(os.tmpdir(), "invenxio-browser-tests"); fs.mkdirSync(dir, { recursive: true });
  const key = path.join(dir, "key.pem"), cert = path.join(dir, "cert.pem");
  if (!fs.existsSync(key) || !fs.existsSync(cert)) {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "7", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"], { stdio: "ignore" });
  }
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json" };

export function startServer({ port, vercelJson, publicDir, override = {}, onApi }) {
  if (!publicDir) throw new Error("startServer: falta publicDir");
  const cfg = JSON.parse(fs.readFileSync(vercelJson, "utf8"));
  const headersFor = (p) => {
    const h = {};
    for (const rule of cfg.headers) {
      if (new RegExp("^" + rule.source + "$").test(p)) for (const { key, value } of rule.headers) h[key] = value;
    }
    return { ...h, ...override };
  };
  const server = https.createServer(localCert(), (req, res) => {
    const p = new URL(req.url, "https://x").pathname;
    const h = headersFor(p);
    if (p.startsWith("/api/")) {
      // Las peticiones fetch con keepalive (como las de la telemetría) NO pasan por la interceptación de Puppeteer: se registran
      // aquí, en el servidor, que es además lo más fiel (llegaron por la red real y pasaron la CSP del navegador).
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      return req.on("end", () => {
        onApi?.({ path: p, method: req.method, body: Buffer.concat(chunks).toString("utf8"), headers: req.headers });
        if (p === "/api/client-error" && req.method === "POST") { res.writeHead(204, h); return res.end(); }
        res.writeHead(404, { ...h, "content-type": "application/json" }); res.end('{"ok":false}');
      });
    }
    let file = path.join(publicDir, p === "/" ? "index.html" : p);
    if (!file.startsWith(publicDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(publicDir, "index.html"); // SPA fallback
    res.writeHead(200, { ...h, "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(port, () => r(server)));
}

export function startAttacker({ port, victim }) {
  const server = https.createServer(localCert(), (req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><title>atacante</title><iframe id="f" src="${victim}" width="400" height="300"></iframe>`);
  });
  return new Promise((r) => server.listen(port, () => r(server)));
}
