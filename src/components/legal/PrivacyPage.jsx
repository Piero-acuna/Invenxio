// /privacidad — Política de Privacidad (Ley N.° 29733)
import LegalLayout, { H2, P, UL, A } from "./LegalLayout";
import { LEGAL } from "../../config/legal";

export default function PrivacyPage() {
  return (
    <LegalLayout title="Política de Privacidad">
      <P>
        En {LEGAL.brand} tratamos tus datos personales conforme a la Ley N.° 29733, Ley de Protección de Datos
        Personales, y su Reglamento. Esta política explica qué datos recopilamos, para qué los usamos y cómo ejercer tus derechos.
      </P>

      <H2>1. Responsable del tratamiento</H2>
      <P>
        {LEGAL.razonSocial}, RUC {LEGAL.ruc}, con domicilio en {LEGAL.domicilio}. Contacto: {LEGAL.email}.
      </P>

      <H2>2. Datos que tratamos</H2>
      <UL>
        <li><strong>Cuenta:</strong> nombre, correo electrónico, contraseña (almacenada cifrada por el proveedor de autenticación), nombre y país de la empresa, rol y permisos de tus empleados. Si inicias sesión con Google, recibimos tu nombre y correo.</li>
        <li><strong>Datos de tu negocio:</strong> productos, inventario, ventas, compras, proveedores, ubicaciones y datos de facturación que tú ingresas. Tú decides qué información de tus clientes y proveedores registras.</li>
        <li><strong>Pagos:</strong> referencia, monto, fecha y estado del cobro. <em>No</em> recibimos ni guardamos números de tarjeta: los captura directamente la pasarela (Culqi o Mercado Pago).</li>
        <li><strong>Técnicos:</strong> registros de errores y de seguridad (dirección IP en forma resumida/cifrada para limitar abusos, navegador, ruta de la pantalla donde ocurrió un fallo).</li>
        <li><strong>Libro de Reclamaciones:</strong> los datos que completas en la hoja de reclamación.</li>
      </UL>

      <H2>3. Finalidades</H2>
      <UL>
        <li>Crear y gestionar tu cuenta y prestarte el Servicio contratado.</li>
        <li>Procesar pagos, activar tu plan y atender devoluciones.</li>
        <li>Brindar soporte y comunicarte avisos del Servicio (vencimiento de prueba o plan, cambios importantes, seguridad).</li>
        <li>Prevenir fraude y abuso, y detectar y corregir errores.</li>
        <li>Atender reclamos y quejas y cumplir obligaciones legales.</li>
      </UL>
      <P>No vendemos tus datos ni los usamos para publicidad de terceros.</P>

      <H2>4. Encargados y transferencias</H2>
      <P>
        Para operar usamos proveedores que tratan datos por nuestra cuenta: <strong>Supabase</strong> (base de datos y
        autenticación), <strong>Vercel</strong> (alojamiento de la aplicación), <strong>Culqi</strong> y <strong>Mercado Pago</strong>
        (cobros), <strong>Google</strong> (inicio de sesión opcional) y, si está activo, un servicio de envío de correo para las
        copias de reclamaciones. Algunos de ellos pueden alojar información fuera del Perú; exigimos medidas de
        seguridad adecuadas. También podemos comunicar datos a autoridades cuando la ley lo requiera.
      </P>

      <H2>5. Conservación</H2>
      <P>
        Conservamos tus datos mientras tengas una cuenta activa y, luego, durante el tiempo necesario para atender
        obligaciones legales, contables o reclamos (los registros del Libro de Reclamaciones y de pagos se conservan
        por el plazo que exige la normativa). Después los eliminamos o anonimizamos.
      </P>

      <H2>6. Tus derechos</H2>
      <P>
        Puedes ejercer tus derechos de acceso, rectificación, cancelación (supresión), oposición, información y
        revocación del consentimiento escribiendo a {LEGAL.email} con tu nombre, el correo de tu cuenta y tu
        solicitud. Responderemos dentro de los plazos legales. Si consideras que no atendimos tu solicitud, puedes
        acudir a la Autoridad Nacional de Protección de Datos Personales (Ministerio de Justicia y Derechos Humanos).
      </P>

      <H2>7. Seguridad</H2>
      <P>
        Aplicamos medidas técnicas y organizativas: conexiones cifradas (HTTPS), aislamiento de los datos de cada
        empresa mediante reglas de acceso en la base de datos, contraseñas con política de complejidad, permisos por
        empleado y límites contra abuso. Ningún sistema es infalible; si ocurre un incidente que te afecte, te lo comunicaremos.
      </P>

      <H2>8. Almacenamiento en tu navegador</H2>
      <P>
        Usamos almacenamiento local del navegador únicamente para mantener tu sesión iniciada y recordar preferencias de uso
        (por ejemplo, ajustes de tu dispositivo). No usamos cookies publicitarias.
      </P>

      <H2>9. Menores de edad</H2>
      <P>El Servicio está dirigido a personas mayores de edad que gestionan un negocio.</P>

      <H2>10. Cambios</H2>
      <P>
        Publicaremos cualquier actualización en esta página con su fecha. Consulta también nuestros{" "}
        <A href="/terminos">Términos y Condiciones</A>.
      </P>
    </LegalLayout>
  );
}
