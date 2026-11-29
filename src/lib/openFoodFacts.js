// ─────────────────────────────────────────────────────────────────────────────
// src/lib/openFoodFacts.js — búsqueda de un producto por código de barras en Open Food Facts
// (base de datos abierta y gratuita, sin clave). Solo sirve para códigos comerciales EAN/UPC
// (8–14 dígitos): los códigos internos que genera Invenxio (INV#########) no se consultan.
// La CSP de vercel.json permite connect-src https://world.openfoodfacts.org.
// ─────────────────────────────────────────────────────────────────────────────
const ENDPOINT = "https://world.openfoodfacts.org/api/v2/product";

/** ¿Tiene forma de código comercial (EAN-8/UPC-A/EAN-13/GTIN-14)? */
export const isLookupableBarcode = (code) => /^\d{8,14}$/.test(String(code ?? "").trim());

const firstOf = (csv) => String(csv ?? "").split(",").map((s) => s.trim()).find(Boolean) || "";
// "es:Bebidas" / "en:Snacks" → sin prefijo de idioma
const stripLang = (s) => s.replace(/^[a-z]{2,3}:/i, "").trim();

/**
 * Devuelve { name, brand, category } o null si el producto no está en la base.
 * Lanza Error si no se pudo consultar (sin red, timeout, HTTP ≠ 200/404) para que la UI avise distinto.
 */
export async function lookupOpenFoodFacts(code, { fetchFn = globalThis.fetch, timeoutMs = 6000 } = {}) {
  const clean = String(code ?? "").trim();
  if (!isLookupableBarcode(clean)) return null;
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const url = `${ENDPOINT}/${encodeURIComponent(clean)}.json?fields=product_name,product_name_es,generic_name,brands,categories&lc=es`;
    const res = await fetchFn(url, { signal: ctrl?.signal, headers: { Accept: "application/json" } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Open Food Facts respondió ${res.status}`);
    const json = await res.json();
    const p = json?.product;
    if (!p || json.status === 0) return null;
    const name = String(p.product_name_es || p.product_name || p.generic_name || "").trim();
    if (!name) return null;
    return { name, brand: firstOf(p.brands), category: stripLang(firstOf(p.categories)) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
