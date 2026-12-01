// ─────────────────────────────────────────────────────────────────────────────
// api/_billing.js
// Punto ÚNICO por el que un cobro confirmado activa/extiende una suscripción.
// Lo usa culqi-charge.js.
//
// Llama a la función SQL apply_subscription_payment() (migración 0030), que es:
//   • atómica y bajo lock por empresa,
//   • IDEMPOTENTE por (pasarela, charge_id): una notificación duplicada o un
//     reintento nunca extiende dos veces,
//   • aditiva: suma los días al tiempo que reste, en vez de reiniciar el contador,
//   • con plan: guarda el plan pagado (0058) y no activa un cambio de plan que la empresa no cumple.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @returns {Promise<{ paid_until: string, already_applied: boolean }>}
 * @throws  Error con `.code` de Postgres (P0002 empresa/pago inexistente,
 *          22023 parámetro inválido, 42501 cobro ajeno/reembolsado, …)
 */
export async function applyPayment(admin, { companyId, gateway, chargeId, amountCents = null, currency = null, days, paymentId = null, tier = null }) {
  const { data, error } = await admin.rpc("apply_subscription_payment", {
    p_company: companyId,
    p_gateway: gateway,
    p_charge_id: String(chargeId),
    p_amount_cents: amountCents,
    p_currency: currency,
    p_days: days,
    p_payment_id: paymentId,
    p_tier: tier,   // plan pagado (basico | completo); null = el que ya traía el cobro o la empresa
  });
  if (error) {
    throw Object.assign(new Error(error.message || "apply_subscription_payment falló"), { code: error.code });
  }
  return data;
}
