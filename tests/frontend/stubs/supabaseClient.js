// supabase simulado: lo controla cada prueba mediante globalThis.__fakeSupabase
export const supabase = new Proxy({}, { get: (_t, k) => globalThis.__fakeSupabase[k] });
