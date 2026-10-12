// ─────────────────────────────────────────────────────────────────────────────
// src/pages/PoliticasDevoluciones.jsx — Invenxio
// Políticas de Reembolso, Cancelación y Devolución del Servicio SaaS
// Requerido para cumplimiento de Culqi y normativa de comercio electrónico
// ─────────────────────────────────────────────────────────────────────────────
import LegalLayout from "./LegalLayout";
import {
  ShieldAlert,
  Sparkles,
  HelpCircle,
  XCircle,
  Mail,
  Calendar,
  CheckCircle2,
  Clock,
  RefreshCw,
} from "lucide-react";

export default function PoliticasDevoluciones() {
  return (
    <LegalLayout
      badge="Políticas de Reembolso y Devolución"
      title="Política de Cancelación y Reembolsos"
      subtitle="Conozca los términos que rigen los reembolsos, el período de prueba y las cancelaciones para los servicios de suscripción de Invenxio."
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
              Naturaleza del Servicio (Software como Servicio)
            </h2>
          </div>
          <p className="text-slate-300">
            <strong>Invenxio</strong> presta un servicio de software alojado en la nube (SaaS por sus siglas en inglés: <em>Software as a Service</em>). No se comercializan bienes físicos ni productos tangibles susceptibles de entrega o devolución física por encomienda o mensajería.
          </p>
          <div className="p-3.5 bg-slate-900 border border-slate-800 rounded-xl text-xs sm:text-sm text-slate-400">
            Debido a la naturaleza digital e inmediata de la prestación del software, el acceso a las funciones, módulos de ventas, inventarios y reportes se habilita de forma instantánea tras la confirmación del pago.
          </div>
        </section>

        {/* Sección 2 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              2
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Período de Prueba Gratuita
            </h2>
          </div>
          <p className="text-slate-300">
            Con el propósito de que cada cliente compruebe la adecuación de la herramienta a sus procesos de inventario y facturación antes de asumir cualquier compromiso financiero, Invenxio otorga a todas las cuentas nuevas un <strong>período de prueba gratuito</strong> con acceso irrestricto a los módulos del sistema.
          </p>
          <ul className="list-disc list-inside space-y-1.5 text-slate-300 pl-2">
            <li>No se requiere ingresar tarjeta de crédito para iniciar la prueba gratuita.</li>
            <li>El usuario puede cargar productos reales, realizar pruebas de venta y evaluar el desempeño del software sin riesgo económico.</li>
            <li>Al finalizar el período de prueba, el usuario decide libremente si suscribe el plan comercial o discontinúa el uso.</li>
          </ul>
        </section>

        {/* Sección 3 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              3
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Política de Reembolsos y Excepciones
            </h2>
          </div>
          <p className="text-slate-300">
            Habiendo dispuesto de un período de prueba gratuito completo previo al primer cobro, una vez contratada y facturada la suscripción mensual, <strong>los pagos realizados no son reembolsables</strong> con carácter retroactivo. No se emiten reembolsos prorrateados por meses utilizados parcialmente ni por períodos en los que el usuario no haya iniciado sesión por decisión propia.
          </p>

          <h3 className="text-sm font-semibold text-white mt-4 uppercase tracking-wider">
            Excepciones válidas para solicitud de reembolso:
          </h3>
          <div className="space-y-3">
            <div className="p-3.5 bg-slate-900 border border-slate-800 rounded-xl space-y-1">
              <div className="flex items-center gap-2 text-amber-400 font-semibold text-sm">
                <RefreshCw size={16} />
                <span>Cargos Duplicados o Erróneos</span>
              </div>
              <p className="text-xs sm:text-sm text-slate-300">
                Si por una falla en la red o comunicación con la pasarela se originara un cobro duplicado dentro del mismo período de facturación, nuestra pasarela de pagos (Culqi / Mercado Pago) revertirá automáticamente el cobro duplicado, o nuestro equipo procederá al reembolso íntegro del cobro indebido dentro de las 72 horas hábiles siguientes al reporte.
              </p>
            </div>

            <div className="p-3.5 bg-slate-900 border border-slate-800 rounded-xl space-y-1">
              <div className="flex items-center gap-2 text-amber-400 font-semibold text-sm">
                <ShieldAlert size={16} />
                <span>Interrupción Técnica Grave y Prolongada Atribuible a Invenxio</span>
              </div>
              <p className="text-xs sm:text-sm text-slate-300">
                Si una falla técnica interna imputable directamente a la infraestructura de Invenxio impidiera totalmente el uso de la plataforma por un período continuo superior a 72 horas continuas sin solución técnica ni canal de contingencia, el cliente podrá solicitar el reembolso proporcional del mes en curso.
              </p>
            </div>
          </div>
        </section>

        {/* Sección 4 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              4
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Cancelación de la Suscripción
            </h2>
          </div>
          <p className="text-slate-300">
            El cliente puede cancelar su suscripción en cualquier momento sin penalidades ni plazos forzosos de permanencia:
          </p>
          <ul className="list-disc list-inside space-y-2 text-slate-300 pl-2">
            <li>
              <strong>Continuidad del Acceso:</strong> Al cancelar o suspender los pagos futuros, la empresa mantendrá acceso completo al sistema hasta que concluyan los 30 días del ciclo de facturación pagado.
            </li>
            <li>
              <strong>Conservación y Retención de Datos:</strong> Una vez expirado el ciclo pagado, la cuenta pasa a estado inactivo. Los datos empresariales (catálogo, inventario y registros de ventas) se conservan de forma segura durante un período prudencial de al menos noventa (90) días calendario para permitir la reactivación o exportación previa solicitud.
            </li>
            <li>
              <strong>Descarga de Información:</strong> Recomendamos descargar o exportar sus reportes en hojas de cálculo (Excel) antes de la fecha límite de vencimiento de la suscripción.
            </li>
          </ul>
        </section>

        {/* Sección 5 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              5
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Soporte Técnico y Asistencia
            </h2>
          </div>
          <p className="text-slate-300">
            Antes de considerar una baja en el servicio debido a inconvenientes de configuración, recuerde que nuestro equipo técnico está disponible para asistirle en:
          </p>
          <ul className="list-disc list-inside space-y-1 text-slate-300 pl-2">
            <li>Importación masiva de catálogos y listas de precios desde Excel.</li>
            <li>Configuración de alertas de stock crítico y almacenes sucursales.</li>
            <li>Resolución de dudas sobre usuarios, cajas chicas y cierres de turno.</li>
          </ul>
        </section>

        {/* Sección 6 */}
        <section className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold text-sm">
              6
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-amber-400">
              Contacto y Procedimiento de Solicitudes
            </h2>
          </div>
          <p className="text-slate-300">
            Para solicitar una revisión de cobro extraordinario, aclaración de facturación o notificación de cancelación, dirija su solicitud vía correo electrónico indicando:
          </p>
          <div className="p-4 bg-slate-900 border border-slate-800 rounded-xl space-y-2 text-xs sm:text-sm text-slate-300">
            <p>1. Nombre de la empresa registrada y correo del Dueño de la cuenta.</p>
            <p>2. Fecha e importe del cobro objeto de consulta.</p>
            <p>3. Comprobante de la transacción emitido por Culqi o su entidad bancaria.</p>
          </div>
          <div className="inline-flex items-center gap-3 p-3.5 bg-slate-800/60 border border-slate-700/60 rounded-xl text-slate-200 mt-2">
            <Mail size={18} className="text-amber-400 flex-shrink-0" />
            <div>
              <div className="text-xs text-slate-400">Correo Electrónico de Atención al Cliente</div>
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
