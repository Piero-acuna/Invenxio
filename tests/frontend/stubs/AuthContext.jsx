// useAuth controlable para probar componentes sueltos
export const useAuth = () => globalThis.__auth;
export const AuthProvider = ({ children }) => children;
