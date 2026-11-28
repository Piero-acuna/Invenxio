// ¿El error significa que el servidor RECHAZÓ a este usuario o sesión (sesión vencida, sin permiso)?
// Solo entonces AuthContext cierra la sesión. Una red caída, un 5xx o un tiempo de espera agotado NO son motivo
// para echar al usuario: se conserva la sesión y se reintenta (auditoría M-06).
export function isAuthRejection(err) {
  const status = Number(err?.status ?? err?.statusCode);
  if (status === 401 || status === 403) return true;
  const code = String(err?.code ?? "");
  if (["42501", "PGRST301", "PGRST302"].includes(code)) return true;
  return /\bjwt\b|row-level security|permission denied|not authorized/i.test(String(err?.message ?? ""));
}
