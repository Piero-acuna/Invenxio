// ─────────────────────────────────────────────────────────────────────────────
// src/hooks/useWarehouseData.js
// Suscribe en tiempo real a las 4 colecciones del módulo de Almacén y avisa
// cuando las 4 primeras cargas ya llegaron (loading=false). Extraído de
// WarehouseModule.jsx al separar el monolito por componentes.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect } from "react";
import {
  subscribeToLocations, subscribeToWarehouseStock,
  subscribeToWarehouseMovements, subscribeToWarehouseProducts,
} from "../services/firestoreService";

export function useWarehouseData(companyId) {
  const [locations,         setLocations]         = useState([]);
  const [stock,             setStock]             = useState([]);
  const [movements,         setMovements]         = useState([]);
  const [warehouseProducts, setWarehouseProducts] = useState([]);
  const [loading,           setLoading]           = useState(true);
  const [errors,            setErrors]            = useState({});   // M-07: fallos de carga en curso (se reintentan solos)

  useEffect(() => {
    if (!companyId) return;
    // Cada colección cuenta UNA sola vez para el "loading" aunque falle y se reintente varias veces.
    const loaded = new Set();
    const check = (k) => { loaded.add(k); if (loaded.size >= 4) setLoading(false); };
    const fail = (k) => (err) => setErrors(prev => (!!prev[k] === !!err ? prev : { ...prev, [k]: !!err }));
    const u1 = subscribeToLocations(companyId, d => { setLocations(d); check("l"); }, fail("l"));
    const u2 = subscribeToWarehouseStock(companyId, d => { setStock(d); check("s"); }, fail("s"));
    const u3 = subscribeToWarehouseMovements(companyId, d => { setMovements(d); check("m"); }, 500, fail("m"));
    const u4 = subscribeToWarehouseProducts(companyId, d => { setWarehouseProducts(d); check("p"); }, fail("p"));
    return () => { u1(); u2(); u3(); u4(); };
  }, [companyId]);

  const error = Object.values(errors).some(Boolean);
  return { locations, stock, movements, warehouseProducts, loading, error };
}
