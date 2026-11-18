# Facturación electrónica SUNAT en Invenxio

Hay dos emisores; la empresa elige en Panel → Facturación:

| | **Directo a SUNAT** (gratis) | **APIsPERU** |
|---|---|---|
| Costo por comprobante | Ninguno | Plan gratis 200/mes; luego de pago |
| Qué necesitas | Certificado digital .pfx + usuario SOL secundario | Cuenta y token de APIsPERU |
| Quién firma/envía | Invenxio (`api/_ubl.js`, `_sign.js`, `_sunatSoap.js`) | El proveedor |
| Se guarda | XML firmado + CDR de SUNAT | Resultado y JSON |

## Emisor directo (SEE – Del contribuyente)
1. En Vercel agrega `EINVOICE_ENCRYPTION_KEY` (64 hex; ver `.env.example`) y vuelve a desplegar.
2. Pruebas: Panel → Facturación → *Directo a SUNAT*, modo *Pruebas (beta)*, usuario `MODDATOS`, clave `MODDATOS`, sube cualquier .pfx (en beta SUNAT no valida el certificado).
3. Producción: crea en SUNAT Operaciones en Línea un **usuario secundario** con el perfil «Envío de comprobantes electrónicos», ten tu certificado digital vigente registrado en SOL (Empresas → Comprobantes de pago → SEE → Del contribuyente → Registro de certificado digital) y estar afiliado como emisor electrónico. Luego cambia a *Producción*.
4. Flujo técnico: UBL 2.1 → firma XMLDSig (RSA-SHA1, c14n 1.0, dentro de `ext:ExtensionContent`) → `.zip` → SOAP `sendBill` (WS-Security con RUC+usuario SOL) → CDR. SUNAT acepta (código 0, con posibles observaciones 4xxx) o rechaza (2xxx/3xxx); errores 0xxx son de credenciales/servicio y se reintentan.
4. Se conservan el XML firmado y el CDR (`electronic_documents.xml_signed / cdr_xml`; acción `xml` del endpoint, solo Dueño). SUNAT exige conservarlos.

> ⚠️ Esta ruta **no se pudo probar contra SUNAT** desde el entorno de desarrollo (sin acceso a e-beta.sunat.gob.pe). Está cubierta con pruebas locales (firma verificada, estructura UBL, zip/SOAP, lectura de CDR y todos los códigos de error), pero **debes validarla en el entorno beta de SUNAT antes de usarla en producción**.

---
## Emisor APIsPERU

Boletas (03) y facturas (01) con validez tributaria, **sin costo de licencia**, usando [APIsPERU](https://apisperu.com/servicios/facturacion)
(plan gratuito: 200 comprobantes/mes; Premium S/ 25/mes ilimitado — verifica precios vigentes). El proveedor genera el XML UBL 2.1,
lo firma y lo envía a SUNAT; Invenxio manda el JSON y guarda el resultado.

## Puesta en marcha (por empresa)
1. Regístrate en APIsPERU, crea tu empresa, sube el **certificado digital (.pfx)** y la **clave SOL (usuario secundario)** en su panel.
2. Copia tu token. En Invenxio: **Panel → Facturación → Facturación electrónica SUNAT**: pega el token, RUC, razón social, dirección/ubigeo y series (B001/F001), activa y guarda.
3. Prueba en **Pruebas (beta)**. Para producción: ser emisor electrónico ante SUNAT, certificado registrado en SOL, y cambiar a *Producción*.
4. En Movimientos → Venta marca "Emitir comprobante electrónico SUNAT", elige Boleta/Factura y los datos del cliente.

## Reglas implementadas
- IGV 18 % (precios con IGV incluido por defecto; configurable). Boleta ≥ S/ 700 exige DNI; factura exige RUC válido (dígito verificador).
- Correlativo atómico por serie. Idempotencia por venta: reintentar reutiliza el mismo número; una venta aceptada no se emite dos veces.
- El token nunca llega al navegador ni a los logs. Solo el Dueño configura; quien tiene `registrar_ventas` emite.

## Pendiente / límites conocidos
- Los nombres de campos de la respuesta del proveedor se leen de forma defensiva; **valida contra su documentación y el entorno beta** antes de producción (`api/_apisperu.js`).
- Solo operaciones gravadas con IGV (sin exoneradas/inafectas/ICBPER), moneda PEN, pago al contado.
- Emisor directo: la clave SOL y el certificado se cifran con AES-256-GCM; si pierdes `EINVOICE_ENCRYPTION_KEY` hay que volver a cargarlos. Firma con SHA-1 (el que usan los ejemplos de SUNAT).
- Notas de crédito/débito, bajas y anulación de boletas: **solo con el emisor directo** (no con APIsPERU, cuyos esquemas no se verificaron).
- Si el proveedor se cae tras enviar y SUNAT ya lo registró, el reintento podría responder "duplicado": revisar el panel del proveedor.

## Notas, bajas y anulaciones (emisor directo)
Todo desde **Panel → Facturación → Comprobantes emitidos** (solo Dueño):
- **Nota de crédito (07)**: series `FC01` (sobre factura) / `BC01` (sobre boleta). Motivos 01, 02, 03 y 06 copian el comprobante completo; los demás piden el ítem afectado. La suma de notas de crédito no puede superar el total original. La nota de débito (08, `FD01`/`BD01`) existe en la API (`action: "note", kind: "08"`) con ítems obligatorios.
- **Baja de factura (RA)**: comunicación de baja firmada, `sendSummary` → ticket → `getStatus` (se consulta 3 veces seguidas; si SUNAT sigue procesando queda "Pendiente" y se usa **Consultar ticket**). Al aceptarse, el original pasa a "Dado de baja".
- **Anulación de boleta (RC)**: resumen diario con `ConditionCode 3`. Mismo flujo de ticket.
- Plazo: 7 días desde la emisión; después, nota de crédito. Numeración de bajas: `RA-AAAAMMDD-n` / `RC-AAAAMMDD-n`.
- No se implementa el resumen diario *de alta* de boletas (las boletas se envían una a una con `sendBill`).
- **Sin verificar contra SUNAT real**: valida en beta (MODDATOS) una nota, una baja y una anulación antes de producción.
