// ─────────────────────────────────────────────────────────────────────────────
// src/pages/TerminosCondiciones.jsx — Invenxio
// Términos y Condiciones de Uso del Servicio SaaS
// Requerido para cumplimiento de Culqi y normativa de comercio electrónico
// ─────────────────────────────────────────────────────────────────────────────
import LegalLayout from "./LegalLayout";
import {
  ShieldCheck,
  Server,
  Users,
  CreditCard,
  Ban,
  FileCode2,
  Lock,
  AlertTriangle,
  RefreshCw,
  Scale,
  Mail,
  Calendar,
} from "lucide-react";

export default function TerminosCondiciones() {
  return (
    <LegalLayout
      badge="Términos y Condiciones Legales"
      title="Términos y Condiciones de Servicio"
      subtitle="Lea atentamente estos términos antes de utilizar la plataforma Invenxio. Al registrarse o acceder a nuestros servicios, usted acepta quedar vinculado por las presentes condiciones."
    >
      <div className="space-y-8 text-sm sm:text-base leading-relaxed text-slate-300">
        {/* Metadatos de vigencia */}
        <div className="flex items-center gap-2 text-xs text-slate-400 bg-slate-900/80 border border-slate-800 rounded-lg p-3">
          <Calendar size={15} className="text-amber-400 flex-shrink-0" />
          <span>
            <strong>Última actualización:</strong> 12 de octubre de 2026 | Versión vigente
          </span>
        </div>

        {/* Sección 1 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              1
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Objeto del Servicio
            </h2>
          </div>
          <p className="text-slate-300">
            <strong>Invenxio</strong> es una plataforma de software como servicio (<em>SaaS</em>) alojada en la nube, diseñada para optimizar y centralizar la administración operativa de empresas comerciales. El servicio comprende herramientas para:
          </p>
          <ul className="list-disc list-inside space-y-1.5 text-slate-300 pl-2">
            <li>Gestión y control de inventarios, stock en tiempo real y kardex valorizado.</li>
            <li>Puntos de venta (POS), emisión de tickets y registro de ventas.</li>
            <li>Administración de almacenes, traslados internos y ajustes de existencias.</li>
            <li>Reportes analíticos de rentabilidad, productos más vendidos y métricas financieras.</li>
          </ul>
          <p className="text-slate-400 text-xs sm:text-sm">
            Invenxio opera bajo demanda en navegadores web modernos y dispositivos móviles compatibles, asegurando alta disponibilidad e integridad en la gestión empresarial.
          </p>
        </section>

        {/* Sección 2 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              2
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Registro y Cuenta de Usuario
            </h2>
          </div>
          <p className="text-slate-300">
            Cada cliente u organización registrada dispone de un <strong>espacio de datos completamente aislado</strong> (arquitectura multinquilino con aislamiento lógico de base de datos).
          </p>
          <div className="space-y-2 text-slate-300">
            <p>
              <strong>2.1 Cuenta Principal (Dueño):</strong> El usuario que realiza el registro inicial asume el rol de Propietario (Dueño) de la cuenta y es el único responsable legal frente a Invenxio por las operaciones de su empresa.
            </p>
            <p>
              <strong>2.2 Cuentas de Colaboradores:</strong> El Propietario puede invitar, asignar roles y gestionar accesos para sus empleados o colaboradores (Administradores, Cajeros, Almaceneros). Cada usuario es responsable de salvaguardar sus credenciales de acceso.
            </p>
            <p>
              <strong>2.3 Veracidad de la Información:</strong> Usted se compromete a suministrar información verídica, exacta y actualizada sobre su identidad y los datos de su empresa.
            </p>
          </div>
        </section>

        {/* Sección 3 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              3
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Plan, Prueba Gratuita y Suscripción
            </h2>
          </div>
          <p className="text-slate-300">
            El acceso al sistema opera bajo la modalidad de suscripción periódica recurrente por empresa:
          </p>
          <div className="grid sm:grid-cols-2 gap-4 my-3">
            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
              <span className="text-xs uppercase font-mono text-amber-400 tracking-wider">Perú (Moneda Nacional)</span>
              <div className="text-2xl font-extrabold text-white mt-1">S/ 65.99 <span className="text-xs font-normal text-slate-400">/ mes</span></div>
              <p className="text-xs text-slate-400 mt-2">
                Procesado vía pasarela <strong>Culqi</strong> en Soles peruanos. Renovación cada 30 días calendario.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
              <span className="text-xs uppercase font-mono text-amber-400 tracking-wider">Internacional</span>
              <div className="text-2xl font-extrabold text-white mt-1">$ 39.99 USD <span className="text-xs font-normal text-slate-400">/ mes</span></div>
              <p className="text-xs text-slate-400 mt-2">
                Procesado vía pasarela <strong>Mercado Pago</strong> para clientes fuera de Perú. Renovación cada 30 días.
              </p>
            </div>
          </div>
          <p className="text-slate-300">
            <strong>Período de Prueba:</strong> Se ofrece un período de prueba gratuito sin costo inicial para que la empresa valide todas las funcionalidades del software antes de efectuar el primer pago. Finalizado el período de prueba, el titular debe activar su suscripción mensual para mantener el servicio activo.
          </p>
        </section>

        {/* Sección 4 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              4
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Medios de Pago y Facturación
            </h2>
          </div>
          <p className="text-slate-300">
            Las transacciones de pago son gestionadas mediante pasarelas autorizadas y certificadas con estándares PCI-DSS:
          </p>
          <ul className="list-disc list-inside space-y-2 text-slate-300 pl-2">
            <li>
              <strong>Para Perú (Culqi):</strong> Acepta tarjetas de crédito y débito (Visa, Mastercard, American Express, Diners Club) y pagos con billeteras digitales móviles (Yape).
            </li>
            <li>
              <strong>Para el resto del mundo (Mercado Pago):</strong> Acepta tarjetas internacionales y métodos locales autorizados según cada país.
            </li>
          </ul>
          <p className="text-slate-400 text-xs sm:text-sm">
            Invenxio <em>no almacena</em> en sus servidores los números completos de tarjeta de crédito ni códigos de seguridad CVV. Toda la recaudación se realiza directamente en entornos tokenizados seguros de las pasarelas.
          </p>
        </section>

        {/* Sección 5 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              5
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Uso Aceptable y Prohibiciones
            </h2>
          </div>
          <p className="text-slate-300">
            El usuario se compromete a usar el servicio de forma legal y diligente. Queda estrictamente prohibido:
          </p>
          <ul className="list-disc list-inside space-y-1.5 text-slate-300 pl-2">
            <li>Utilizar el servicio para actividades fraudulentas, ilícitas o violatorias del ordenamiento jurídico peruano.</li>
            <li>Realizar ingeniería inversa, descompilar, desensamblar o intentar extraer el código fuente del software.</li>
            <li>Efectuar ataques de denegación de servicio (DDoS), inyecciones de código o vulnerar medidas de seguridad y cifrado.</li>
            <li>Realizar extracción masiva no autorizada de datos (<em>scraping</em>, rastreadores automatizados o bots maliciosos).</li>
            <li>Subarrendar, vender o revender el acceso a la plataforma a terceros sin autorización expresa de Invenxio.</li>
          </ul>
        </section>

        {/* Sección 6 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              6
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Propiedad Intelectual
            </h2>
          </div>
          <p className="text-slate-300">
            Todos los derechos de propiedad intelectual relativos a la plataforma Invenxio —incluyendo el código fuente, diseño de interfaces, algoritmos, bases de datos de sistema, logotipos y marcas comerciales— son propiedad exclusiva de Invenxio.
          </p>
          <p className="text-slate-300">
            Se otorga al cliente una licencia de uso no exclusiva, intransferible y revocable mientras mantenga su suscripción vigente. Los datos ingresados (catálogos de productos, precios, nombres de clientes y ventas) son propiedad de la empresa cliente.
          </p>
        </section>

        {/* Sección 7 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              7
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Protección y Seguridad de Datos
            </h2>
          </div>
          <p className="text-slate-300">
            Invenxio aplica estándares avanzados de seguridad y confidencialidad en conformidad con la Ley N° 29733 (Ley de Protección de Datos Personales de la República del Perú):
          </p>
          <ul className="list-disc list-inside space-y-1.5 text-slate-300 pl-2">
            <li>
              <strong>Aislamiento Estricto por RLS (Row Level Security):</strong> Cada consulta a base de datos exige verificación criptográfica del identificador de empresa (<code>company_id</code>), impidiendo que una empresa acceda a la información de otra.
            </li>
            <li>
              <strong>Cifrado en Tránsito y en Reposo:</strong> Todas las comunicaciones se realizan bajo protocolo seguro TLS/HTTPS.
            </li>
            <li>
              <strong>Copias de Seguridad:</strong> Respaldos periódicos automáticos para salvaguardar la continuidad de su negocio ante contingencias.
            </li>
          </ul>
        </section>

        {/* Sección 8 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              8
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Limitación de Responsabilidad
            </h2>
          </div>
          <p className="text-slate-300">
            Invenxio realiza sus mejores esfuerzos técnicos para garantizar un nivel de disponibilidad óptimo (meta de 99.5% de uptime). No obstante, el servicio se ofrece &quot;tal como está&quot; y &quot;sujeto a disponibilidad&quot;.
          </p>
          <p className="text-slate-300">
            Invenxio no se hace responsable por interrupciones atribuibles a proveedores externos de infraestructura de internet, cortes de energía eléctrica del usuario, configuraciones erróneas del cliente o pérdidas comerciales derivadas del mal ingreso de datos contables por parte del usuario. En ningún caso la responsabilidad económica total de Invenxio excederá el importe abonado por el cliente durante el último mes de suscripción.
          </p>
        </section>

        {/* Sección 9 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              9
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Modificaciones de los Términos
            </h2>
          </div>
          <p className="text-slate-300">
            Invenxio se reserva el derecho de actualizar los presentes Términos y Condiciones para reflejar mejoras operativas, cambios legislativos o ajustes en precios. Cualquier cambio sustancial será notificado con un mínimo de quince (15) días de antelación a través de la aplicación o por correo electrónico al titular de la cuenta. El uso continuado del servicio tras la entrada en vigor de los cambios constituye la aceptación plena de los mismos.
          </p>
        </section>

        {/* Sección 10 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              10
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Legislación Aplicable y Jurisdicción
            </h2>
          </div>
          <p className="text-slate-300">
            Estos Términos y Condiciones se rigen e interpretan conforme a las leyes de la <strong>República del Perú</strong>. Para cualquier controversia o litigio que surja entre las partes derivado de la ejecución o interpretación de este documento, las partes se someten expresamente a la competencia de los jueces y tribunales del distrito judicial de <strong>Lima, Perú</strong>, renunciando a cualquier otro fuero que pudiera corresponderles.
          </p>
        </section>

        {/* Sección 11 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              11
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Atención y Contacto
            </h2>
          </div>
          <p className="text-slate-300">
            Si tiene alguna consulta técnica, comercial o legal sobre los presentes términos, puede comunicarse con nuestro equipo oficial:
          </p>
          <div className="inline-flex items-center gap-3 p-3.5 bg-slate-800/60 border border-slate-700/60 rounded-xl text-slate-200">
            <Mail size={18} className="text-amber-400 flex-shrink-0" />
            <div>
              <div className="text-xs text-slate-400">Correo Electrónico de Soporte Legal y Técnico</div>
              <a
                href="mailto:soporte@invenxio.com"
                className="text-amber-400 font-semibold hover:text-amber-300 underline underline-offset-2"
              >
                soporte@invenxio.com
              </a>
            </div>
          </div>
        </section>
      </div>
    </LegalLayout>
  );
}
