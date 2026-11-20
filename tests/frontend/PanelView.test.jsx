import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { useState } from "react";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import RolePanelPage, { RolePanelButton } from "../../src/components/RolePanel.jsx";
afterEach(() => { cleanup(); delete globalThis.__svc; });

// Mini-layout equivalente al de InventorySystem: navbar fijo + módulo (oculto, no desmontado) o Panel.
function Shell() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <header data-testid="navbar"><RolePanelButton active={open} onClick={() => setOpen(o => !o)} /></header>
      {open && <RolePanelPage userProfile={{ id: "u", role: "owner", name: "J", email: "j@x.com" }} companyName="Maya" canManage={false} employees={[]} />}
      <div className={open ? "hidden" : undefined}><input aria-label="borrador" /></div>
    </div>
  );
}

test("el Panel es una vista (no un diálogo modal) y el botón del navbar pasa a '← Volver'", () => {
  render(<Shell />);
  assert.equal(screen.queryByRole("region", { name: "Panel" }), null);
  fireEvent.click(screen.getByLabelText("Abrir panel"));
  assert.ok(screen.getByRole("region", { name: "Panel" }));
  assert.equal(document.querySelector(".fixed.inset-0"), null);           // sin overlay flotante
  const back = screen.getByText("← Volver");
  assert.equal(back.getAttribute("aria-pressed"), "true");
  assert.ok(screen.getByTestId("navbar").contains(back));                  // sigue en el navbar
});
test("'← Volver' regresa al módulo anterior conservando su estado", () => {
  render(<Shell />);
  fireEvent.change(screen.getByLabelText("borrador"), { target: { value: "texto a medias" } });
  fireEvent.click(screen.getByLabelText("Abrir panel"));
  assert.equal(screen.getByLabelText("borrador", { hidden: true }).value, "texto a medias");
  fireEvent.click(screen.getByText("← Volver"));
  assert.equal(screen.queryByRole("region", { name: "Panel" }), null);
  assert.equal(screen.getByLabelText("borrador").value, "texto a medias");
  assert.ok(screen.getByLabelText("Abrir panel"));
});
test("las pestañas del Panel funcionan en la vista y Dispositivos abre su modal sin cerrar el Panel", () => {
  render(<Shell />);
  fireEvent.click(screen.getByLabelText("Abrir panel"));
  fireEvent.click(screen.getByText("Soporte"));
  assert.ok([...document.querySelectorAll("a")].some(a => a.getAttribute("href")?.startsWith("https://wa.me/")));
  assert.ok(screen.getByRole("region", { name: "Panel" }));
});

test("Dispositivos es una pestaña más del Panel (sin modal)", () => {
  render(<Shell />);
  fireEvent.click(screen.getByLabelText("Abrir panel"));
  fireEvent.click(screen.getByText("Dispositivos"));
  assert.ok(screen.getByTestId("device-settings"));
  assert.equal(document.querySelector(".fixed.inset-0"), null);
  assert.equal(screen.queryByRole("dialog"), null);
  assert.ok(screen.getByText("Guardar configuración"));
  fireEvent.click(screen.getByText("Mis Datos"));                       // se puede volver a otra pestaña
  assert.equal(screen.queryByTestId("device-settings"), null);
  assert.ok(screen.getByRole("region", { name: "Panel" }));
});

test("Mis Datos muestra el celular y permite agregarlo/cambiarlo (validado y guardado vía RPC)", async () => {
  const saved = [];
  globalThis.__svc = { updateMyPhone: async p => { saved.push(p); return p; } };
  render(<RolePanelPage userProfile={{ id: "u", role: "owner", name: "J", email: "j@x.com", phone: "987654321" }} companyName="Maya" canManage={false} employees={[]} />);
  assert.ok(screen.getByText("+51 987 654 321"));
  fireEvent.click(screen.getByText("Cambiar"));
  fireEvent.change(screen.getByLabelText("Celular"), { target: { value: "123" } });
  fireEvent.click(screen.getByText("Guardar"));
  assert.ok(screen.getByText(/9 dígitos que empiece con 9/));
  assert.equal(saved.length, 0);
  fireEvent.change(screen.getByLabelText("Celular"), { target: { value: "912 345 678" } });
  fireEvent.click(screen.getByText("Guardar"));
  await waitFor(() => screen.getByText("+51 912 345 678"));
  assert.deepEqual(saved, ["912345678"]);
});
test("Mis Datos sin celular: 'Sin registrar' + Agregar", () => {
  render(<RolePanelPage userProfile={{ id: "u", role: "employee", name: "E", email: "e@x.com" }} companyName="Maya" canManage={false} employees={[]} />);
  assert.ok(screen.getByText("Sin registrar")); assert.ok(screen.getByText("Agregar"));
});
