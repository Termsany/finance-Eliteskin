import { computeFinance, loadInput, riyadhToday } from "@/lib/finance";
import { loadRealProfit } from "@/lib/profitability-data";
import { productOwners } from "@/lib/commission-data";
import { salesFocus } from "@/lib/sales-focus";

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** «أين نركّز البيع» over the last 12 months, whatever period the page shows. */
export async function loadSalesFocus(pre?: { inp: Awaited<ReturnType<typeof loadInput>> }) {
  const today = pre?.inp.today ?? riyadhToday();
  const inp = pre?.inp ?? await loadInput(today);
  const fin = computeFinance(inp, addDays(today, -364), today);
  const [real, owners] = await Promise.all([loadRealProfit(inp, fin), productOwners().catch(() => ({} as Record<string, string>))]);
  return salesFocus({
    today, lines: fin.profit_lines, clients: real.clients.rows, products: real.products.rows,
    sales: inp.sales.map(d => ({ id: d.id, date: d.date, total: d.total, refund: d.refund, party_id: d.party_id })),
    payments: inp.payments, open: fin.ar.open.map(o => ({ party_id: o.party_id ?? null, party: o.party, unpaid: o.unpaid, days: o.days })),
    cover: Object.fromEntries(fin.pricing.map(p => [p.key, p.months_cover])), owners,
  });
}
