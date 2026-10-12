// Rutas públicas legales: se resuelven por pathname ANTES de la autenticación,
// así Culqi (y cualquier visitante) las ve sin iniciar sesión.
import { createElement } from "react";
import TermsPage from "./TermsPage";
import RefundPolicyPage from "./RefundPolicyPage";
import PrivacyPage from "./PrivacyPage";
import ComplaintsBookPage from "./ComplaintsBookPage";

const ROUTES = {
  "/terminos": TermsPage,
  "/cambios-y-devoluciones": RefundPolicyPage,
  "/privacidad": PrivacyPage,
  "/libro-de-reclamaciones": ComplaintsBookPage,
};

export function getLegalElement(pathname) {
  const p = (pathname || "/").replace(/\/+$/, "") || "/";
  const Page = ROUTES[p];
  return Page ? createElement(Page) : null;
}
