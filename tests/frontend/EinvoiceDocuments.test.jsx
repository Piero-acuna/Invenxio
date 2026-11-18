import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import EinvoiceDocuments from "../../src/components/EinvoiceDocuments.jsx";
afterEach(cleanup);

const rows = [
  { id: "1", tipo_doc: "01", serie: "F001", correlativo: 7, status: "accepted", provider: "sunat", total: 53.6, client_name: "ACME SAC", hasXml: true, hasCdr: true },
  { id: "2", tipo_doc: "RA", serie: "RA-20261114", correlativo: 1, status: "pending", provider: "sunat", total: 53.6, ticket: "T1", ref_number: "F001-00000009", hasXml: true },
];

test("lista comprobantes: muestra estado y acciones según tipo; bajas pendientes ofrecen consultar ticket", async () => {
  globalThis.__fakeSupabase = { from: () => ({ select() { return this; }, eq() { return this; }, order() { return this; }, limit: async () => ({ data: rows.map((r) => ({ ...r, has_xml: !!r.hasXml, has_cdr: !!r.hasCdr })), error: null }) }) };
  render(<EinvoiceDocuments companyId="c1" />);
  await waitFor(() => assert.ok(screen.getByText(/Factura F001-00000007/)));
  assert.ok(screen.getByText("Aceptado"));
  assert.ok(screen.getByText(/Baja RA-20261114-1/));
  assert.ok(screen.getByText("Consultar ticket"));
  assert.equal(screen.getAllByText("Nota de crédito").length, 1, "solo sobre el comprobante aceptado");
  fireEvent.click(screen.getByText("Dar de baja"));
  assert.ok(screen.getByRole("dialog"));
  assert.ok(screen.getByPlaceholderText(/Motivo de la baja/));
  fireEvent.click(screen.getByText("Cancelar"));
  assert.equal(screen.queryByRole("dialog"), null);
  fireEvent.click(screen.getByText("Nota de crédito"));
  assert.equal(screen.queryByLabelText("Descripción del ítem"), null, "anulación = copia completa, sin ítems");
  fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "07" } });
  assert.ok(screen.getByLabelText("Descripción del ítem"));
});
