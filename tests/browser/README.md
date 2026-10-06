# Pruebas en navegador real (CSP, cabeceras y flujo de contraseña)

Verifican `vercel.json` y la app **compilada** en un Chrome real, servida por HTTPS local con las cabeceras
EXACTAS de `vercel.json` y con Supabase simulado a nivel de red. No tocan ningún servicio real.

    npm i -D esbuild puppeteer-core @sparticuz/chromium      # una vez (@sparticuz/chromium trae su propio Chromium)
    npm run build
    node tests/browser/csp.mjs     # 46 comprobaciones: cabeceras, bloqueo de XSS/exfiltración, PDF/Excel/códigos de barras/recibo,
                                   #   cámara/USB, dominios de Culqi (simulados), clickjacking
    node tests/browser/e2e.mjs     # 21 comprobaciones: contraseña temporal, recuperación (con refresco), registro y login

Variables opcionales: `DIST` (carpeta del build), `VERCEL_JSON`. Requiere `openssl` (certificado autofirmado de prueba).
Si usas un Chrome propio, sustituye `chromium.executablePath()` en los scripts.

Límite: el dominio de Culqi se SIMULA con un stub (no es alcanzable desde un entorno aislado); comprueba el
checkout real en un despliegue de Preview, con la consola del navegador abierta buscando "Refused to…".
