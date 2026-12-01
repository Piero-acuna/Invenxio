// /terminos — Términos y Condiciones del servicio
import LegalLayout, { H2, P, UL, A, ProviderData } from "./LegalLayout";
import { LEGAL } from "../../config/legal";
import { PLAN_DAYS } from "../../config/pricing";
import { PLANS, PLAN_IDS, planFeatureLines } from "../../config/plans";

export default function TermsPage() {
  return (
    <LegalLayout title="Términos y Condiciones">
      <P>
        Estos Términos y Condiciones regulan el acceso y uso de {LEGAL.brand} (el «Servicio»), un sistema web de
        inventario, ventas, compras, proveedores y control de almacén para negocios. Al crear una cuenta o usar el
        Servicio declaras haber leído y aceptado estos términos, la <A href="/privacidad">Política de Privacidad</A> y
        la <A href="/cambios-y-devoluciones">Política de Cambios y Devoluciones</A>.
      </P>

      <H2>1. Proveedor del Servicio</H2>
      <ProviderData />

      <H2>2. Descripción del Servicio</H2>
      <P>
        {LEGAL.brand} es un software como servicio (SaaS) que se usa desde el navegador. Permite registrar productos,
        movimientos de inventario, ventas, compras, proveedores y ubicaciones de almacén, emitir comprobantes
        internos, importar y exportar datos en Excel y administrar empleados con permisos por persona. Es un servicio
        digital: no se entrega ningún producto físico.
      </P>

      <H2>3. Cuenta y seguridad</H2>
      <UL>
        <li>Debes ser mayor de edad y tener capacidad legal para contratar. Al registrarte indicas el nombre de tu empresa y su país.</li>
        <li>La persona que crea la empresa es el «Dueño»: administra la suscripción, los pagos y los empleados.</li>
        <li>Eres responsable de la veracidad de tus datos, de custodiar tus credenciales y de toda actividad realizada con tu cuenta y las de tus empleados. Avísanos de inmediato si sospechas un uso no autorizado.</li>
        <li>Puedes tener una sola empresa por registro; cada empresa tiene sus datos aislados de las demás.</li>
      </UL>

      <H2>4. Prueba gratuita</H2>
      <P>
        Las cuentas nuevas reciben una prueba gratuita de 14 días con acceso al Servicio. No se solicita tarjeta para
        iniciarla ni se realiza ningún cobro automático al terminar. Al vencer, el acceso se bloquea hasta que el Dueño
        active el plan; tus datos se conservan.
      </P>

      <H2>5. Plan, precios y pagos</H2>
      <UL>
        <li>El plan es mensual y cada pago otorga {PLAN_DAYS} días de acceso. Si pagas antes de que venza tu plan, los {PLAN_DAYS} días se suman a los que te queden. Si al pagar cambias de plan, los días que te queden se convierten al precio del plan nuevo (al subir de plan quedan menos días; al bajar, más) y a eso se suman los {PLAN_DAYS} días del pago.</li>
        <li>
          Planes vigentes (pago mensual con tarjeta o Yape mediante Culqi; el servicio se ofrece a empresas registradas en Perú):
          <ul className="list-disc pl-5 mt-1">
            {PLAN_IDS.map((id) => (
              <li key={id}>
                <strong>Plan {PLANS[id].name}: S/ {PLANS[id].amountSoles.toFixed(2)}</strong> al mes — {planFeatureLines(id).join("; ").toLowerCase()}.
              </li>
            ))}
          </ul>
          El monto exacto se muestra en la pantalla de pago antes de confirmar. Cambiar de plan aplica de inmediato; para pasar al plan Básico debes estar dentro de sus límites.
        </li>
        <li><strong>No hay cargos recurrentes automáticos:</strong> cada pago lo inicias tú. Si no pagas, el plan simplemente vence.</li>
        <li>Los datos de tu tarjeta los procesa directamente la pasarela de pago (Culqi). {LEGAL.brand} no almacena números de tarjeta ni códigos de seguridad.</li>
        <li>Podemos modificar los precios. El cambio aplica a los pagos posteriores a su publicación y nunca a un periodo ya pagado.</li>
        <li>Los reembolsos se rigen por la <A href="/cambios-y-devoluciones">Política de Cambios y Devoluciones</A>.</li>
      </UL>

      <H2>6. Uso aceptable</H2>
      <P>Te comprometes a no:</P>
      <UL>
        <li>usar el Servicio para actividades ilícitas ni para almacenar contenido que infrinja derechos de terceros;</li>
        <li>intentar acceder a datos de otras empresas, vulnerar la seguridad, hacer ingeniería inversa o sobrecargar la plataforma;</li>
        <li>revender o ceder el acceso sin autorización escrita.</li>
      </UL>
      <P>Podemos suspender cuentas que incumplan esta cláusula, avisando cuando sea posible.</P>

      <H2>7. Tus datos y propiedad intelectual</H2>
      <P>
        La información que registras (productos, ventas, clientes, proveedores, etc.) es tuya. Nos autorizas a
        tratarla únicamente para prestarte el Servicio, según la <A href="/privacidad">Política de Privacidad</A>. Puedes
        exportarla a Excel mientras tengas acceso. El software, la marca, el diseño y la documentación de {LEGAL.brand}
        son de su titular y no se transfiere ningún derecho sobre ellos, salvo la licencia limitada, no exclusiva e
        intransferible de uso durante la vigencia de tu acceso.
      </P>

      <H2>8. Disponibilidad y soporte</H2>
      <P>
        Hacemos esfuerzos razonables para mantener el Servicio disponible, pero pueden existir interrupciones por
        mantenimiento, fallas de terceros (hosting, pasarelas de pago, conexión a internet) o causas de fuerza mayor.
        El soporte se brinda por los canales de contacto indicados en estos términos. Te recomendamos exportar copias
        periódicas de tu información.
      </P>

      <H2>9. Responsabilidad</H2>
      <P>
        El Servicio es una herramienta de gestión: las decisiones comerciales, contables y tributarias de tu negocio
        son de tu responsabilidad y los comprobantes internos que emite no sustituyen a los comprobantes de pago
        electrónicos exigidos por SUNAT, salvo que el propio Servicio indique lo contrario. En la medida permitida por
        la ley, nuestra responsabilidad se limita a los daños directos y previsibles y, salvo dolo o culpa inexcusable,
        no excederá del monto pagado por el Servicio en los últimos tres (3) meses. Nada en estos términos limita los
        derechos que el Código de Protección y Defensa del Consumidor te reconoce como consumidor.
      </P>

      <H2>10. Suspensión y terminación</H2>
      <P>
        Puedes dejar de usar el Servicio cuando quieras, sin penalidad ni permanencia mínima. Podemos suspender o
        terminar tu acceso por incumplimiento de estos términos, por uso fraudulento o por mandato legal. Tras
        la terminación, conservaremos tus datos durante el plazo indicado en la Política de Privacidad y luego los
        eliminaremos o anonimizaremos.
      </P>

      <H2>11. Libro de Reclamaciones</H2>
      <P>
        Conforme al Código de Protección y Defensa del Consumidor (Ley N.° 29571), ponemos a tu disposición un{" "}
        <A href="/libro-de-reclamaciones">Libro de Reclamaciones virtual</A> dentro de esta web. Responderemos en un plazo
        máximo de quince (15) días hábiles, prorrogable por otro periodo igual en los casos que la norma permite.
      </P>

      <H2>12. Cambios en estos términos</H2>
      <P>
        Podemos actualizar estos términos. Publicaremos la versión vigente en esta página con su fecha de
        actualización y, si el cambio es sustancial, lo avisaremos en la aplicación o por correo. El uso del Servicio
        después de la publicación implica la aceptación de la nueva versión; si no estás de acuerdo, puedes dejar de usarlo.
      </P>

      <H2>13. Ley aplicable y jurisdicción</H2>
      <P>
        Estos términos se rigen por las leyes de la República del Perú. Para cualquier controversia, las partes se
        someten a los jueces y tribunales de {LEGAL.ciudad}, sin perjuicio de tu derecho como consumidor a acudir ante
        INDECOPI o ante el fuero que la ley te reconozca.
      </P>

      <H2>14. Contacto</H2>
      <P>Para consultas sobre estos términos escríbenos a {LEGAL.email} o al {LEGAL.telefono}.</P>
    </LegalLayout>
  );
}
