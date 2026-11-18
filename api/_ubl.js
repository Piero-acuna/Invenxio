// Generador del XML UBL 2.1 de Factura (01) y Boleta (03) para SUNAT (SEE – Del contribuyente).
// Entrada: el mismo JSON que arma api/_sunatPayload.js. Salida: XML SIN firmar (con el
// ExtensionContent vacío donde api/_sign.js inserta la firma). Solo operaciones gravadas (IGV 18 %).
// El orden de los elementos es el del esquema UBL 2.1: cambiarlo hace que SUNAT rechace el archivo.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
// Quita caracteres de control que invalidan el XML.
const clean = (s) => String(s ?? "").split("").map((ch) => { const c = ch.charCodeAt(0); return c < 32 && c !== 9 && c !== 10 && c !== 13 ? " " : ch; }).join("").trim();
const money = (n) => Number(n).toFixed(2);
const qty = (n) => String(Number(Number(n).toFixed(10)));
const unit6 = (n) => String(Number(Number(n).toFixed(6)));

const CAT = "urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo";
const taxScheme = `<cac:TaxScheme><cbc:ID schemeName="Codigo de tributos" schemeAgencyName="PE:SUNAT" schemeURI="${CAT}05">1000</cbc:ID><cbc:Name>IGV</cbc:Name><cbc:TaxTypeCode>VAT</cbc:TaxTypeCode></cac:TaxScheme>`;

export const SIGNATURE_ID = "SignatureSP";

/** Nombre base del archivo según SUNAT: RUC-TT-SERIE-CORRELATIVO */
export const fileBaseName = (ruc, tipoDoc, serie, correlativo) => `${ruc}-${tipoDoc}-${serie}-${Number(correlativo)}`;

export function buildInvoiceXml(p) {
  const cur = p.tipoMoneda || "PEN";
  const [date, rest] = String(p.fechaEmision).split("T");
  const time = (rest || "00:00:00").slice(0, 8);
  const co = p.company, ad = co.address, cl = p.client;
  const id = `${p.serie}-${Number(p.correlativo)}`;
  const clientId = cl.tipoDoc === "0" ? "-" : cl.numDoc;

  const lines = p.details.map((d, i) => `
  <cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${esc(d.unidad)}" unitCodeListID="UN/ECE rec 20" unitCodeListAgencyName="United Nations Economic Commission for Europe">${qty(d.cantidad)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${cur}">${money(d.mtoValorVenta)}</cbc:LineExtensionAmount>
    <cac:PricingReference>
      <cac:AlternativeConditionPrice>
        <cbc:PriceAmount currencyID="${cur}">${money(d.mtoPrecioUnitario)}</cbc:PriceAmount>
        <cbc:PriceTypeCode listName="Tipo de Precio" listAgencyName="PE:SUNAT" listURI="${CAT}16">01</cbc:PriceTypeCode>
      </cac:AlternativeConditionPrice>
    </cac:PricingReference>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="${cur}">${money(d.igv)}</cbc:TaxAmount>
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="${cur}">${money(d.mtoBaseIgv)}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="${cur}">${money(d.igv)}</cbc:TaxAmount>
        <cac:TaxCategory>
          <cbc:Percent>${money(d.porcentajeIgv)}</cbc:Percent>
          <cbc:TaxExemptionReasonCode listAgencyName="PE:SUNAT" listName="Afectacion del IGV" listURI="${CAT}07">${esc(d.tipAfeIgv)}</cbc:TaxExemptionReasonCode>
          ${taxScheme}
        </cac:TaxCategory>
      </cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Description><![CDATA[${clean(d.descripcion).replace(/]]>/g, "]] >")}]]></cbc:Description>
      <cac:SellersItemIdentification><cbc:ID>${esc(clean(d.codProducto))}</cbc:ID></cac:SellersItemIdentification>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="${cur}">${unit6(d.mtoValorVenta / d.cantidad)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`).join("");

  const legend = (p.legends || []).map((l) => `
  <cbc:Note languageLocaleID="${esc(l.code)}"><![CDATA[${clean(l.value).replace(/]]>/g, "]] >")}]]></cbc:Note>`).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">
  <ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent></ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>2.0</cbc:CustomizationID>
  <cbc:ID>${esc(id)}</cbc:ID>
  <cbc:IssueDate>${date}</cbc:IssueDate>
  <cbc:IssueTime>${time}</cbc:IssueTime>
  <cbc:InvoiceTypeCode listAgencyName="PE:SUNAT" listID="${esc(p.tipoOperacion || "0101")}" listName="Tipo de Documento" listURI="${CAT}01" name="Tipo de Operacion">${esc(p.tipoDoc)}</cbc:InvoiceTypeCode>${legend}
  <cbc:DocumentCurrencyCode listAgencyName="United Nations Economic Commission for Europe" listID="ISO 4217 Alpha" listName="Currency">${cur}</cbc:DocumentCurrencyCode>
  <cbc:LineCountNumeric>${p.details.length}</cbc:LineCountNumeric>
  <cac:Signature>
    <cbc:ID>${esc(co.ruc)}</cbc:ID>
    <cac:SignatoryParty>
      <cac:PartyIdentification><cbc:ID>${esc(co.ruc)}</cbc:ID></cac:PartyIdentification>
      <cac:PartyName><cbc:Name><![CDATA[${clean(co.razonSocial)}]]></cbc:Name></cac:PartyName>
    </cac:SignatoryParty>
    <cac:DigitalSignatureAttachment><cac:ExternalReference><cbc:URI>#${SIGNATURE_ID}</cbc:URI></cac:ExternalReference></cac:DigitalSignatureAttachment>
  </cac:Signature>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyIdentification><cbc:ID schemeID="6" schemeName="Documento de Identidad" schemeAgencyName="PE:SUNAT" schemeURI="${CAT}06">${esc(co.ruc)}</cbc:ID></cac:PartyIdentification>
      <cac:PartyName><cbc:Name><![CDATA[${clean(co.nombreComercial || co.razonSocial)}]]></cbc:Name></cac:PartyName>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName><![CDATA[${clean(co.razonSocial)}]]></cbc:RegistrationName>
        <cac:RegistrationAddress>
          <cbc:ID schemeName="Ubigeos" schemeAgencyName="PE:INEI">${esc(ad.ubigeo)}</cbc:ID>
          <cbc:AddressTypeCode listAgencyName="PE:SUNAT" listName="Establecimientos anexos">${esc(ad.codLocal || "0000")}</cbc:AddressTypeCode>
          <cbc:CityName>${esc(clean(ad.provincia))}</cbc:CityName>
          <cbc:CountrySubentity>${esc(clean(ad.departamento))}</cbc:CountrySubentity>
          <cbc:District>${esc(clean(ad.distrito))}</cbc:District>
          <cac:AddressLine><cbc:Line><![CDATA[${clean(ad.direccion)}]]></cbc:Line></cac:AddressLine>
          <cac:Country><cbc:IdentificationCode listAgencyName="United Nations Economic Commission for Europe" listID="ISO 3166-1" listName="Country">PE</cbc:IdentificationCode></cac:Country>
        </cac:RegistrationAddress>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyIdentification><cbc:ID schemeID="${esc(cl.tipoDoc)}" schemeName="Documento de Identidad" schemeAgencyName="PE:SUNAT" schemeURI="${CAT}06">${esc(clientId)}</cbc:ID></cac:PartyIdentification>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName><![CDATA[${clean(cl.rznSocial || "CLIENTE")}]]></cbc:RegistrationName>
        <cac:RegistrationAddress><cac:AddressLine><cbc:Line><![CDATA[${clean(cl.address?.direccion || "-")}]]></cbc:Line></cac:AddressLine><cac:Country><cbc:IdentificationCode>PE</cbc:IdentificationCode></cac:Country></cac:RegistrationAddress>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>${p.tipoDoc === "01" ? `
  <cac:PaymentTerms><cbc:ID>FormaPago</cbc:ID><cbc:PaymentMeansID>${esc(p.formaPago?.tipo || "Contado")}</cbc:PaymentMeansID></cac:PaymentTerms>` : ""}
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${cur}">${money(p.mtoIGV)}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${cur}">${money(p.mtoOperGravadas)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="${cur}">${money(p.mtoIGV)}</cbc:TaxAmount>
      <cac:TaxCategory>${taxScheme}</cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${cur}">${money(p.valorVenta)}</cbc:LineExtensionAmount>
    <cbc:TaxInclusiveAmount currencyID="${cur}">${money(p.mtoImpVenta)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${cur}">${money(p.mtoImpVenta)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${lines}
</Invoice>`;
}
