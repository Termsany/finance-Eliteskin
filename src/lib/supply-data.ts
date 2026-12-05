import { getSetting, setSetting } from "@/lib/settings";
import { computeFinance, costBasis, loadInput, riyadhToday, type Input } from "@/lib/finance";
import { basisRange, loadCashBasis, type CashBasisData } from "@/lib/cash-basis";
import { savedRun } from "@/lib/forecast";
import { addMonths, monthLabel } from "@/lib/fmt";
import { loadDeals } from "@/lib/deals-data";
import { loadBudgets } from "@/lib/budgets";
import { buildOrder, cashEffect, DEFAULT_CFG, growthFactor, received, type SupplyCfg } from "@/lib/supply";

export type ApprovedLine = { key: string; name: string; supplier: string; qty: number; unit: number | null; total: number };
export type Approved = { month: string; at: string; lines: ApprovedLine[]; total: number };
export type SupplyStore = SupplyCfg & { orders: Record<string, Approved> };

/** The supply settings, product preferences and approved orders (one JSON setting). */
export async function readSupply(): Promise<SupplyStore> {
  const raw = await getSetting("supply");
  try {
    const j = raw ? JSON.parse(raw) : {};
    return { ...DEFAULT_CFG, ...j, supplier_lead: j.supplier_lead || {}, prefs: j.prefs || {}, orders: j.orders || {} };
  } catch { return { ...DEFAULT_CFG, orders: {} }; }
}
export async function writeSupply(s: SupplyStore) {
  for (const m of Object.keys(s.orders).sort().slice(0, -12)) delete s.orders[m];   // a year of approved orders
  await setSetting("supply", JSON.stringify(s));
}

/**
 * The month's order with everything it is built from, all read from the rest of the app: the product rows of the finance engine,
 * next month's sales in the owner's cash forecast (growth), the clinics' committed quantities (agreements), the planned samples
 * (sample budgets), and the forecast balance of the month the order is paid (cash effect).
 * `pre`: what the caller already loaded (the daily summary), so nothing is read twice.
 */
export async function loadSupply(pre?: { inp: Input; fin: ReturnType<typeof computeFinance>; cash: CashBasisData; deals: Awaited<ReturnType<typeof loadDeals>> }) {
  const today = pre?.inp.today ?? riyadhToday(), cur = today.slice(0, 7);
  const inp = pre?.inp ?? await loadInput(today);
  const fin = pre?.fin ?? computeFinance(inp, ...basisRange(today));
  const [cash, deals, budgets, store] = await Promise.all([
    pre?.cash ?? loadCashBasis({ inp, fin }),
    pre?.deals ?? loadDeals(today).catch(() => []),
    loadBudgets(cur).catch(() => []),
    readSupply(),
  ]);

  // clinics' committed quantities for the coming month: what is left per month of each running agreement, the first month of an upcoming one
  const dealQty: Record<number, number> = {}; let dealsUsed = 0;
  for (const d of deals) {
    if (!["on_track", "behind", "upcoming"].includes(d.state)) continue;
    let used = false;
    for (const p of d.products) { const q = d.phase === "upcoming" ? p.plan[0] || 0 : p.per_month_needed; if (q > 0) { dealQty[p.product_id] = (dealQty[p.product_id] || 0) + q; used = true; } }
    if (used) dealsUsed++;
  }
  const samples: Record<number, number> = {};
  for (const b of budgets) if (b.sample_budget > 0) samples[b.product_id] = (samples[b.product_id] || 0) + Math.ceil(b.sample_budget);

  const run = savedRun(cash.basis, cash.saved, cash.actual), next = addMonths(cur, 1);
  const growth = growthFactor(run.sales[next], run.avg);
  const pb = fin.pricing_basis;
  const order = buildOrder(fin.pricing.map(p => ({ key: p.key, product_id: p.product_id, name: p.name, stock: p.stock, legacy: p.legacy, monthly_pace: p.monthly_pace,
    pace_days: pb.pace_days, avg_cost: p.avg_cost, last_cost: p.last_cost, last_supplier: p.last_supplier, gross_since: p.gross_since, first_move: p.first_move, last_sale: p.last_sale })),
    { cfg: store, growth, deals: dealQty, samples, today });

  // the order is paid after the usual supplier terms; the forecast already expects some goods that month
  const payM = addMonths(cur, cash.basis.lag_out), row = run.run.shown.find(r => r.m === payM);
  const effect = cashEffect(order.total, row ? { label: monthLabel(payM), goods: row.goods, balance: row.balance } : null, run.floor);

  // this month's approved order against what was bought since it was approved
  const ap = store.orders[cur] || null;
  let approved = null;
  if (ap) {
    const cb = costBasis(inp.purchases, inp.products, today), bought: Record<string, number> = {};
    for (const d of inp.purchases) if (d.date >= ap.at.slice(0, 10)) for (const l of d.lines) if (l.quantity > 0) { const k = cb.keyOf(l); bought[k] = (bought[k] || 0) + l.quantity; }
    approved = { ...ap, lines: received(ap.lines, bought) };
  }
  const { orders: _o, ...cfg } = store; void _o;
  return {
    today, month: cur, label: monthLabel(cur), cfg, basis: pb,
    growth: { factor: growth, next: monthLabel(next), forecast: run.sales[next] ?? null, avg: run.avg },
    sources: { deals: dealsUsed, samples: Object.keys(samples).length },
    order, cash: effect, approved,
  };
}
export type SupplyData = Awaited<ReturnType<typeof loadSupply>>;
