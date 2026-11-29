// ─────────────────────────────────────────────────────────────────────────────
// src/config/countryConfig.js
//
// Invenxio se cobra solo con Culqi, y Culqi afilia únicamente comercios ubicados
// en Perú (contrato de afiliación, cláusula 5.u). Por eso el producto se ofrece
// solo a empresas peruanas: moneda soles (PEN, "S/") y pasarela Culqi.
//
// Si algún día Culqi o una pasarela nueva habilita otro país, se agrega aquí una
// entrada a COUNTRIES y a CURRENCY_BY_COUNTRY (y se actualiza la migración SQL
// que restringe companies.country).
// ─────────────────────────────────────────────────────────────────────────────

export const COUNTRIES = [{ code: "PE", name: "Perú" }];

export const CURRENCY_BY_COUNTRY = {
  PE: { code: "PEN", symbol: "S/" },
};

/** Configuración de moneda/pasarela de la empresa. Hoy siempre es Perú + Culqi. */
export function getCountryConfig() {
  const currency = CURRENCY_BY_COUNTRY.PE;
  return {
    country: "PE",
    paymentGateway: "culqi",
    currencyCode: currency.code,
    currencySymbol: currency.symbol,
  };
}

export const LEGACY_DEFAULT_CONFIG = getCountryConfig();
