// useAuth controlable para probar componentes sueltos (por defecto: empresa en soles).
const DEFAULT = { companyCurrency: { currencySymbol: "S/", currencyCode: "PEN" } };
export const useAuth = () => globalThis.__auth ?? DEFAULT;
export const AuthProvider = ({ children }) => children;
