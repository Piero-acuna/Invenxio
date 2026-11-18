// XML UBL de los demás comprobantes del SEE: Nota de Crédito (07), Nota de Débito (08),
// Comunicación de Baja (RA) y Resumen Diario de Boletas (RC). Mismo criterio que api/_ubl.js:
// salen SIN firmar con ExtensionContent vacío; el orden de elementos es el del esquema.
import { SIGNATURE_ID } from "./_ubl.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
const clean = (s) => String(s ?? "").split("").map((ch) => { const c = ch.charCodeAt(0); return c < 32 && c !== 9 && c !== 10 && c !== 13 ? " " : ch; }).join("").trim();
const cdata = (s) => `<![CDATA[${clean(s).replace(/]]>/g, "]] >")}]]>`;
const money = (n) => Number(n).toFixed(2);
const qty = (n) => String(Number(Number(n).toFixed(10)));
const unit6 = (n) => String(Number(Number(n).toFixed(6)));
const CAT = "urn:pe:gob:sunat:cpe:see:gem:catalogos:catalogo";
const taxScheme = `<cac:TaxScheme><cbc:ID schemeName="Codigo de tributos" schemeAgencyName="PE:SUNAT" schemeURI="${CAT}05">1000</cbc:ID><cbc:Name>IGV</cbc:Name><cbc:TaxTypeCode>VAT</cbc:TaxTypeCode></cac:TaxScheme>`;

export const CREDIT_REASONS = {
  "01": "Anulación de la operación", "02": "Anulación por error en el RUC", "03": "Corrección por error en la descripción",
  "04": "Descuento global", "05": "Descuento por ítem", "06": "Devolución total", "07": "Devolución por ítem",
  "08": "Bonificación", "09": "Disminución en el valor", "10": "Otros conceptos", "13": "Ajustes de operaciones de exportación",
};
export const DEBIT_REASONS = { "01": "Intereses por mora", "02": "Aumento en el valor", "03": "Penalidades / otros conceptos" };
/** Motivos de nota de crédito que se pueden emitir copiando todo el comprobante (sin indicar ítems). */
export const FULL_COPY_REASONS = ["01", "02", "03", "06"];

const NS = {
  "07": { root: "CreditNote", ns: "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2", line: "CreditNoteLine", q: "CreditedQuantity", total: "LegalMonetaryTotal" },
  "08": { root: "DebitNote", ns: "urn:oasis:names:specification:ubl:schema:xsd:DebitNote-2", line: "DebitNoteLine", q: "DebitedQuantity", total: "RequestedMonetaryTotal" },
};

const sigBlock = (co) => `
  <cac:Signature>
    <cbc:ID>${esc(co.ruc)}</cbc:ID>
    <cac:SignatoryParty>
      <cac:PartyIdentification><cbc:ID>${esc(co.ruc)}</cbc:ID></cac:PartyIdentification>
      <cac:PartyName><cbc:Name>${cdata(co.razonSocial)}</cbc:Name></cac:PartyName>
    </cac:SignatoryParty>
    <cac:DigitalSignatureAttachment><cac:ExternalReference><cbc:URI>#${SIGNATURE_ID}</cbc:URI></cac:ExternalReference></cac:DigitalSignatureAttachment>
  </cac:Signature>`;
const extBlock = `<ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent></ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>`;

/**
 * Nota de crédito (07) / débito (08).
 * @param p payload con: tipoDoc "07"|"08", serie, correlativo, fechaEmision, tipoMoneda, company, client, details[],
 *   mtoOperGravadas, mtoIGV, mtoImpVenta, legends[], ref:{ tipoDoc:"01"|"03", numDoc:"F001-1" }, motivo:{ code, desc }
 */
export function buildNoteXml(p) {
  const k = NS[p.tipoDoc];
  if (!k) throw new Error("Tipo de nota no válido.");
  const cur = p.tipoMoneda || "PEN";
  const [date, rest] = String(p.fechaEmision).split("T");
  const time = (rest || "00:00:00").slice(0, 8);
  const co = p.company, ad = co.address, cl = p.client;
  const clientId = cl.tipoDoc === "0" ? "-" : cl.numDoc;
  const lines = p.details.map((d, i) => `
  <cac:${k.line}>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:${k.q} unitCode="${esc(d.unidad)}" unitCodeListID="UN/ECE rec 20" unitCodeListAgencyName="United Nations Economic Commission for Europe">${qty(d.cantidad)}</cbc:${k.q}>
    <cbc:LineExtensionAmount currencyID="${cur}">${money(d.mtoValorVenta)}</cbc:LineExtensionAmount>
    <cac:PricingReference><cac:AlternativeConditionPrice><cbc:PriceAmount currencyID="${cur}">${money(d.mtoPrecioUnitario)}</cbc:PriceAmount><cbc:PriceTypeCode listName="Tipo de Precio" listAgencyName="PE:SUNAT" listURI="${CAT}16">01</cbc:PriceTypeCode></cac:AlternativeConditionPrice></cac:PricingReference>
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
    <cac:Item><cbc:Description>${cdata(d.descripcion)}</cbc:Description><cac:SellersItemIdentification><cbc:ID>${esc(clean(d.codProducto))}</cbc:ID></cac:SellersItemIdentification></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="${cur}">${unit6(d.mtoValorVenta / d.cantidad)}</cbc:PriceAmount></cac:Price>
  </cac:${k.line}>`).join("");
  const legend = (p.legends || []).map((l) => `
  <cbc:Note languageLocaleID="${esc(l.code)}">${cdata(l.value)}</cbc:Note>`).join("");
  const monetary = `<cbc:PayableAmount currencyID="${cur}">${money(p.mtoImpVenta)}</cbc:PayableAmount>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<${k.root} xmlns="${k.ns}" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">
  ${extBlock}
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>2.0</cbc:CustomizationID>
  <cbc:ID>${esc(`${p.serie}-${Number(p.correlativo)}`)}</cbc:ID>
  <cbc:IssueDate>${date}</cbc:IssueDate>
  <cbc:IssueTime>${time}</cbc:IssueTime>${legend}
  <cbc:DocumentCurrencyCode listAgencyName="United Nations Economic Commission for Europe" listID="ISO 4217 Alpha" listName="Currency">${cur}</cbc:DocumentCurrencyCode>
  <cac:DiscrepancyResponse>
    <cbc:ReferenceID>${esc(p.ref.numDoc)}</cbc:ReferenceID>
    <cbc:ResponseCode listAgencyName="PE:SUNAT" listName="Tipo de nota de ${p.tipoDoc === "07" ? "credito" : "debito"}" listURI="${CAT}${p.tipoDoc === "07" ? "09" : "10"}">${esc(p.motivo.code)}</cbc:ResponseCode>
    <cbc:Description>${cdata(p.motivo.desc)}</cbc:Description>
  </cac:DiscrepancyResponse>
  <cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${esc(p.ref.numDoc)}</cbc:ID><cbc:DocumentTypeCode listAgencyName="PE:SUNAT" listName="Tipo de Documento" listURI="${CAT}01">${esc(p.ref.tipoDoc)}</cbc:DocumentTypeCode></cac:InvoiceDocumentReference></cac:BillingReference>${sigBlock(co)}
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyIdentification><cbc:ID schemeID="6" schemeName="Documento de Identidad" schemeAgencyName="PE:SUNAT" schemeURI="${CAT}06">${esc(co.ruc)}</cbc:ID></cac:PartyIdentification>
      <cac:PartyName><cbc:Name>${cdata(co.nombreComercial || co.razonSocial)}</cbc:Name></cac:PartyName>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${cdata(co.razonSocial)}</cbc:RegistrationName>
        <cac:RegistrationAddress>
          <cbc:ID schemeName="Ubigeos" schemeAgencyName="PE:INEI">${esc(ad.ubigeo)}</cbc:ID>
          <cbc:AddressTypeCode listAgencyName="PE:SUNAT" listName="Establecimientos anexos">${esc(ad.codLocal || "0000")}</cbc:AddressTypeCode>
          <cbc:CityName>${esc(clean(ad.provincia))}</cbc:CityName>
          <cbc:CountrySubentity>${esc(clean(ad.departamento))}</cbc:CountrySubentity>
          <cbc:District>${esc(clean(ad.distrito))}</cbc:District>
          <cac:AddressLine><cbc:Line>${cdata(ad.direccion)}</cbc:Line></cac:AddressLine>
          <cac:Country><cbc:IdentificationCode listAgencyName="United Nations Economic Commission for Europe" listID="ISO 3166-1" listName="Country">PE</cbc:IdentificationCode></cac:Country>
        </cac:RegistrationAddress>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyIdentification><cbc:ID schemeID="${esc(cl.tipoDoc)}" schemeName="Documento de Identidad" schemeAgencyName="PE:SUNAT" schemeURI="${CAT}06">${esc(clientId)}</cbc:ID></cac:PartyIdentification>
      <cac:PartyLegalEntity><cbc:RegistrationName>${cdata(cl.rznSocial || "CLIENTE")}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${cur}">${money(p.mtoIGV)}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${cur}">${money(p.mtoOperGravadas)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="${cur}">${money(p.mtoIGV)}</cbc:TaxAmount>
      <cac:TaxCategory>${taxScheme}</cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:${k.total}>${monetary}</cac:${k.total}>${lines}
</${k.root}>`;
}

const SAC = "urn:sunat:names:specification:ubl:peru:schema:xsd:SunatAggregateComponents-1";
const supplierAccount = (co) => `
  <cac:AccountingSupplierParty>
    <cbc:CustomerAssignedAccountID>${esc(co.ruc)}</cbc:CustomerAssignedAccountID>
    <cbc:AdditionalAccountID>6</cbc:AdditionalAccountID>
    <cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>${cdata(co.razonSocial)}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party>
  </cac:AccountingSupplierParty>`;

/** Identificador RA-/RC-AAAAMMDD-N y nombre de archivo RUC-RA-AAAAMMDD-N */
export const summaryId = (prefix, issueDate, n) => `${prefix}-${String(issueDate).replace(/-/g, "")}-${Number(n)}`;

/**
 * Comunicación de baja.
 * @param p { id:"RA-20261115-1", referenceDate:"2026-11-14", issueDate:"2026-11-15", company:{ruc,razonSocial},
 *            lines:[{ tipoDoc:"01", serie:"F001", correlativo:7, reason:"Error en el RUC" }] }
 */
export function buildVoidedXml(p) {
  const lines = p.lines.map((l, i) => `
  <sac:VoidedDocumentsLine>
    <cbc:LineID>${i + 1}</cbc:LineID>
    <cbc:DocumentTypeCode>${esc(l.tipoDoc)}</cbc:DocumentTypeCode>
    <sac:DocumentSerialID>${esc(l.serie)}</sac:DocumentSerialID>
    <sac:DocumentNumberID>${Number(l.correlativo)}</sac:DocumentNumberID>
    <sac:VoidReasonDescription>${cdata(String(l.reason || "").slice(0, 100))}</sac:VoidReasonDescription>
  </sac:VoidedDocumentsLine>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<VoidedDocuments xmlns="urn:sunat:names:specification:ubl:peru:schema:xsd:VoidedDocuments-1" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns:sac="${SAC}">
  ${extBlock}
  <cbc:UBLVersionID>2.0</cbc:UBLVersionID>
  <cbc:CustomizationID>1.0</cbc:CustomizationID>
  <cbc:ID>${esc(p.id)}</cbc:ID>
  <cbc:ReferenceDate>${esc(p.referenceDate)}</cbc:ReferenceDate>
  <cbc:IssueDate>${esc(p.issueDate)}</cbc:IssueDate>${sigBlock(p.company)}${supplierAccount(p.company)}${lines}
</VoidedDocuments>`;
}

/**
 * Resumen diario de boletas (y de sus notas).
 * @param p { id:"RC-20261114-1", referenceDate, issueDate, company, lines:[{ tipoDoc:"03", serie, correlativo, client:{tipoDoc,numDoc},
 *            status:1|2|3 (1 adicionar, 2 modificar, 3 anular), total, valorGravado, igv }] }
 */
export function buildSummaryXml(p) {
  const cur = "PEN";
  const lines = p.lines.map((l, i) => `
  <sac:SummaryDocumentsLine>
    <cbc:LineID>${i + 1}</cbc:LineID>
    <cbc:DocumentTypeCode>${esc(l.tipoDoc)}</cbc:DocumentTypeCode>
    <cbc:ID>${esc(`${l.serie}-${Number(l.correlativo)}`)}</cbc:ID>
    <cac:AccountingCustomerParty>
      <cbc:CustomerAssignedAccountID>${esc(l.client.tipoDoc === "0" ? "-" : l.client.numDoc)}</cbc:CustomerAssignedAccountID>
      <cbc:AdditionalAccountID>${esc(l.client.tipoDoc)}</cbc:AdditionalAccountID>
    </cac:AccountingCustomerParty>
    <cac:Status><cbc:ConditionCode>${Number(l.status)}</cbc:ConditionCode></cac:Status>
    <sac:TotalAmount currencyID="${cur}">${money(l.total)}</sac:TotalAmount>
    <sac:BillingPayment><cbc:PaidAmount currencyID="${cur}">${money(l.valorGravado)}</cbc:PaidAmount><cbc:InstructionID>01</cbc:InstructionID></sac:BillingPayment>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="${cur}">${money(l.igv)}</cbc:TaxAmount>
      <cac:TaxSubtotal><cbc:TaxAmount currencyID="${cur}">${money(l.igv)}</cbc:TaxAmount><cac:TaxCategory>${taxScheme}</cac:TaxCategory></cac:TaxSubtotal>
    </cac:TaxTotal>
  </sac:SummaryDocumentsLine>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<SummaryDocuments xmlns="urn:sunat:names:specification:ubl:peru:schema:xsd:SummaryDocuments-1" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns:sac="${SAC}">
  ${extBlock}
  <cbc:UBLVersionID>2.0</cbc:UBLVersionID>
  <cbc:CustomizationID>1.1</cbc:CustomizationID>
  <cbc:ID>${esc(p.id)}</cbc:ID>
  <cbc:ReferenceDate>${esc(p.referenceDate)}</cbc:ReferenceDate>
  <cbc:IssueDate>${esc(p.issueDate)}</cbc:IssueDate>${sigBlock(p.company)}${supplierAccount(p.company)}${lines}
</SummaryDocuments>`;
}
