// ─────────────────────────────────────────────────────────────────────────────
// src/hooks/useBarcodeAutofill.js
// Lógica del código de barras de las PRESENTACIONES de un producto (Unidad, Paquete, Caja…), para
// escaneo con cámara, lector USB (dígitos + Enter) y tecleo manual:
//   1. Si el código ya está en OTRA presentación del mismo formulario → aviso y NO se duplica
//      (se vacía ese campo).
//   2. Si no, se guarda en su presentación.
//   3. Con `autofill` y el "Nombre del producto" VACÍO (da igual en qué presentación se escaneó) se
//      consulta Open Food Facts y se completan nombre, marca y categoría (solo los que estén vacíos).
//      Con el nombre ya escrito/autocompletado NO se consulta: solo se guarda el código.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useRef, useCallback, useEffect } from "react";
import { lookupOpenFoodFacts, isLookupableBarcode } from "../lib/openFoodFacts";
import { findDuplicatePresentationBarcode } from "../utils/presentationBarcodes";

export default function useBarcodeAutofill({ form, setForm, autofill = true, lookup = lookupOpenFoodFacts }) {
  const [notice, setNotice] = useState(null); // { type: "info"|"warn"|"ok", msg }
  const formRef = useRef(form);
  useEffect(() => { formRef.current = form; }, [form]);
  const inFlight = useRef(new Set());
  const notFound = useRef(new Set());

  const commit = useCallback(async (index, rawCode) => {
    const code = String(rawCode ?? "").trim();
    if (!code) return;
    const list = formRef.current?.presentations || [];

    const dup = findDuplicatePresentationBarcode(list, index, code);
    if (dup >= 0) {
      setForm((p) => ({ ...p, presentations: p.presentations.map((x, i) => (i === index ? { ...x, barcode: "" } : x)) }));
      setNotice({ type: "warn", msg: `El código ${code} ya está en la presentación "${list[dup]?.name || `#${dup + 1}`}" de este producto. No se duplicó: cada presentación necesita su propio código.` });
      return;
    }

    setForm((p) => ({ ...p, presentations: p.presentations.map((x, i) => (i === index ? { ...x, barcode: code } : x)) }));
    setNotice(null);

    if (!autofill || !isLookupableBarcode(code)) return;
    if (String(formRef.current?.name ?? "").trim()) return;            // ya hay nombre: solo se guarda el código
    if (inFlight.current.has(code) || notFound.current.has(code)) return;

    inFlight.current.add(code);
    setNotice({ type: "info", msg: "Buscando el producto en Open Food Facts…" });
    try {
      const found = await lookup(code);
      if (String(formRef.current?.name ?? "").trim()) { setNotice(null); return; } // el usuario escribió el nombre mientras tanto
      if (!found) {
        notFound.current.add(code);
        setNotice({ type: "info", msg: "Ese código no está en Open Food Facts: escribe el nombre del producto." });
        return;
      }
      setForm((p) => (String(p.name ?? "").trim() ? p : {
        ...p, name: found.name, brand: p.brand || found.brand, category: p.category || found.category,
      }));
      setNotice({ type: "ok", msg: `Datos completados desde Open Food Facts: ${found.name}. Revísalos antes de guardar.` });
    } catch {
      setNotice({ type: "info", msg: "No se pudo consultar Open Food Facts (sin conexión). Escribe el nombre del producto." });
    } finally {
      inFlight.current.delete(code);
    }
  }, [setForm, autofill, lookup]);

  const clearNotice = useCallback(() => setNotice(null), []);
  return { notice, commit, clearNotice };
}
