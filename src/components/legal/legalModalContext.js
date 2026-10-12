// Contexto de la ventana emergente legal (abrir/cerrar y si ya estamos dentro de ella).
import { createContext, useContext } from "react";

export const LegalModalContext = createContext({ open: null, close: null, inModal: false });
export const useLegalModal = () => useContext(LegalModalContext);
