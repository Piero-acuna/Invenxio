// ─────────────────────────────────────────────────────────────────────────────
// api/_inactivityEmail.js
// Plantilla de los avisos de inactividad (día 15 y día 23). Todo dato variable
// se escapa y el enlace solo se imprime si es http(s).
// ─────────────────────────────────────────────────────────────────────────────
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const plural = (n) => `${n} ${n === 1 ? "día" : "días"}`;

function safeUrl(u) {
  try {
    const url = new URL(String(u));
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch { return null; }
}

/**
 * @param {{kind: 15|23, companyName: string, daysLeft: number, deleteAfterDays: number, appUrl?: string}} p
 * @returns {{subject: string, html: string}}
 */
export function buildInactivityNotice({ kind, companyName, daysLeft, deleteAfterDays, appUrl }) {
  const left = Math.max(1, Math.floor(Number(daysLeft) || 1));
  const last = kind === 23;
  const subject = last
    ? `Último aviso: tu cuenta de Invenxio se eliminará en ${plural(left)}`
    : `Tu cuenta de Invenxio se eliminará en ${plural(left)} si no vuelves a entrar`;
  const url = safeUrl(appUrl);
  const button = url
    ? `<p style="margin:20px 0"><a href="${esc(url)}" style="background:#f59e0b;color:#111;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Entrar a Invenxio</a></p>`
    : "";
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#222">
<h2 style="margin:0 0 12px">${last ? "Último aviso" : "Aviso de inactividad"}</h2>
<p>Hola, notamos que nadie de <strong>${esc(companyName)}</strong> ha usado Invenxio en los últimos días.</p>
<p>Si no vuelves a entrar, <strong>en ${esc(plural(left))}</strong> (a los ${esc(deleteAfterDays)} días de inactividad) eliminaremos la cuenta y todos sus datos de forma definitiva: productos, movimientos, proveedores y usuarios.</p>
<p>Para conservarla basta con iniciar sesión. Si prefieres guardar tu información, descárgala antes en Excel desde la aplicación.</p>
${button}
<p style="color:#666;font-size:12px">Si ya no usarás Invenxio puedes ignorar este correo.</p>
</div>`;
  return { subject, html };
}
