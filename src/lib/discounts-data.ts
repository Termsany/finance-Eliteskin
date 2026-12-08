import { computeFinance, loadInput, riyadhToday, type Input } from "@/lib/finance";
import { loadRealProfit } from "@/lib/profitability-data";
import { productOwners } from "@/lib/commission-data";
import { rateCustomer } from "@/lib/fin-rating";
import { addMonths } from "@/lib/fmt";
import { discounts, limitsText } from "@/lib/discounts";

type Fin = ReturnType<typeof computeFinance>;
const prices = (fin: Fin) => fin.pricing.map(p => ({ key: p.key, name: p.name, list_price: p.list_price, list_suggested: p.list_suggested, floor_price: p.floor_price }));

/** «أين تذهب الخصومات» for a period, with the last six months' trend and a suggested limit per customer. */
export async function loadDiscounts(from: string, to: string) {
  const today = riyadhToday(), inp = await loadInput(today);
  const fin = computeFinance(inp, from, to);
  const [owners, real] = await Promise.all([productOwners().catch(() => ({} as Record<string, string>)), loadRealProfit(inp, fin).catch(() => null)]);
  const ids = new Set(fin.profit_lines.map(l => l.client_id).filter((x): x is number => x !== null));
  const ratings: Record<string, string> = {};
  for (const id of ids) ratings[`c${id}`] = rateCustomer(
    inp.sales.filter(d => d.party_id === id).map(d => ({ id: d.id, date: d.date, total: Math.max(0, d.total - d.refund) })),
    inp.payments.filter(p => p.client_id === id).map(p => ({ date: p.date, amount: p.amount, invoice_id: null }))).label;
  const levels = Object.fromEntries((real?.clients.rows || []).map(r => [r.key, r.level]));
  const d = discounts({ from: fin.period.from, to, lines: fin.profit_lines, pricing: prices(fin), prefs: inp.settings.prefs || {}, owners, ratings, levels });
  // the trend: the last six months whatever the period
  const t0 = `${addMonths(today.slice(0, 7), -5)}-01`, fin6 = computeFinance(inp, t0, today);
  const trend = discounts({ from: t0, to: today, lines: fin6.profit_lines, pricing: prices(fin6), prefs: inp.settings.prefs || {}, owners }).months;
  return { ...d, trend, text: limitsText(d, fin.profit_lines, owners) };
}
export type DiscountsData = Awaited<ReturnType<typeof loadDiscounts>>;

/** This month's sales beyond their product's discount limit (for «اليوم»). */
export function monthBreaches(inp: Input, mon: Fin, owners: Record<string, string>) {
  const d = discounts({ from: mon.period.from, to: inp.today, lines: mon.profit_lines, pricing: prices(mon), prefs: inp.settings.prefs || {}, owners });
  return { ...d.breach_total, items: [...new Set(d.breaches.map(b => b.item))] };
}
