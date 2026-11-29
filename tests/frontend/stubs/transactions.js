// Consultas del dashboard simuladas (el ranking lee globalThis.__rows).
const calls = (globalThis.__calls ||= { mov: [], loc: [], locAdd: [], update: [], productUpdates: [], ranking: [] });
export const getProductSalesRanking = async (_cid, from = null, to = null) => { calls.ranking.push({ from, to }); return globalThis.__rows ?? []; };
export const getDashboardTransactionsSummary = async () => globalThis.__summary ?? {};
