// /cambios-y-devoluciones — Política de Cambios y Devoluciones
import LegalLayout, { H2, P, UL, A } from "./LegalLayout";
import { LEGAL } from "../../config/legal";
import { PLAN_DAYS } from "../../config/pricing";

export default function RefundPolicyPage() {
  return (
    <LegalLayout title="Política de Cambios y Devoluciones">
      <P>
        {LEGAL.brand} es un servicio digital por suscripción (software accesible desde el navegador). No vendemos ni
        enviamos productos físicos, por lo que no existen cambios de mercadería ni costos de envío. Esta política
        explica cuándo y cómo puedes cambiar tu plan o solicitar la devolución de un pago.
      </P>

      <H2>1. Prueba gratuita</H2>
      <P>
        Las cuentas nuevas disponen de 14 días de prueba sin costo y sin tarjeta. Te recomendamos evaluar el Servicio
        durante ese periodo antes de pagar.
      </P>

      <H2>2. Cancelación</H2>
      <UL>
        <li>No hay contratos de permanencia ni cargos automáticos: cada pago lo inicias tú. Para «cancelar» basta con no renovar; el acceso continúa hasta el final del periodo pagado ({PLAN_DAYS} días por pago).</li>
        <li>Si quieres además que eliminemos tu cuenta y tus datos, solicítalo a {LEGAL.email} (ver <A href="/privacidad">Política de Privacidad</A>).</li>
      </UL>

      <H2>3. Cuándo corresponde la devolución</H2>
      <P>Devolveremos el pago, total o parcialmente según el caso, cuando ocurra alguna de estas situaciones:</P>
      <UL>
        <li><strong>Cobro duplicado o por un monto distinto al mostrado</strong> en la pantalla de pago: devolvemos el exceso o el cobro repetido.</li>
        <li><strong>Pago realizado y acceso no activado:</strong> si pagaste y tu plan no se activó y no logramos resolverlo en un plazo de 72 horas desde tu aviso, devolvemos el pago completo.</li>
        <li><strong>Falla del Servicio atribuible a {LEGAL.brand}</strong> que te impida usarlo de forma sustancial durante el periodo pagado y que no podamos corregir en un plazo razonable: devolución proporcional a los días no disfrutados.</li>
        <li><strong>Primer pago:</strong> si es la primera vez que pagas y no estás conforme, puedes pedir la devolución completa dentro de los 7 días calendario siguientes al pago.</li>
        <li>Cualquier otro supuesto en que la ley peruana de protección al consumidor te reconozca el derecho a la devolución.</li>
      </UL>

      <H2>4. Cuándo no corresponde</H2>
      <UL>
        <li>Renovaciones y periodos ya aprovechados, cuando el Servicio funcionó con normalidad.</li>
        <li>Solicitudes fuera de los plazos de esta política, salvo cobros indebidos, que siempre se revisan.</li>
        <li>Cuentas suspendidas por incumplir los <A href="/terminos">Términos y Condiciones</A> (uso fraudulento o ilícito).</li>
      </UL>

      <H2>5. Cómo solicitarla</H2>
      <P>Escríbenos a {LEGAL.email} (o al {LEGAL.telefono}) indicando:</P>
      <UL>
        <li>nombre de tu empresa y correo con el que te registraste;</li>
        <li>fecha, monto y medio de pago (tarjeta o Yape / Mercado Pago) y, si la tienes, la referencia o captura del cobro;</li>
        <li>motivo de la solicitud.</li>
      </UL>
      <P>
        Confirmaremos la recepción y te responderemos en un máximo de 5 días hábiles. Si procede, tramitamos la
        devolución al mismo medio de pago usado, a través de la pasarela (Culqi o Mercado Pago). El abono en tu estado
        de cuenta depende del banco emisor y puede tardar hasta 15 días hábiles desde que lo procesamos. Al devolverse
        un pago, el acceso correspondiente a esos días se descuenta de tu plan.
      </P>

      <H2>6. Cambios</H2>
      <UL>
        <li><strong>Cambio de plan:</strong> actualmente existe un solo plan mensual. Si introducimos otros, podrás cambiar al renovar y te lo informaremos antes de cobrar.</li>
        <li><strong>Correcciones:</strong> si pagaste con un dato equivocado (por ejemplo, la empresa incorrecta), contáctanos y lo corregimos o lo trasladamos a la cuenta correcta sin costo.</li>
        <li><strong>País y moneda:</strong> se definen al registrar la empresa y no pueden cambiarse después del primer pago, porque determinan la pasarela y la moneda del cobro. Escríbenos si te equivocaste al registrarte.</li>
      </UL>

      <H2>7. ¿No estás conforme con la respuesta?</H2>
      <P>
        Puedes registrar un reclamo o queja en nuestro <A href="/libro-de-reclamaciones">Libro de Reclamaciones virtual</A>.
        También puedes acudir a INDECOPI; la formulación de un reclamo no impide acudir a otras vías de solución de controversias.
      </P>
    </LegalLayout>
  );
}
