// ─────────────────────────────────────────────────────────────────────────────
// src/config/support.js
// Canales de contacto de soporte (pestaña "Soporte" del Panel).
// ─────────────────────────────────────────────────────────────────────────────

export const SUPPORT = {
  /** WhatsApp: número peruano sin "+" (el prefijo 51 se agrega en el enlace). */
  whatsapp: "938431397",
  whatsappCountryCode: "51",
  email: "acunaalesx29@gmail.com",
  instagram: "piero_acu18",
  whatsappMessage: "Hola, necesito soporte con Invenxio.",
};

export const supportLinks = {
  whatsapp: `https://wa.me/${SUPPORT.whatsappCountryCode}${SUPPORT.whatsapp}?text=${encodeURIComponent(SUPPORT.whatsappMessage)}`,
  email: `mailto:${SUPPORT.email}?subject=${encodeURIComponent("Soporte Invenxio")}`,
  instagram: `https://instagram.com/${SUPPORT.instagram}`,
};
