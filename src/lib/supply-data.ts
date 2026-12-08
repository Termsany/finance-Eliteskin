import { getSetting, setSetting } from "@/lib/settings";
import { computeFinance, costBasis, loadInput, riyadhToday, type Input } from "@/lib/finance";
import { basisRange, loadCashBasis, type CashBasisData } from "@/lib/cash-basis";
import { forecast, forecastMonths, MONTHS_AHEAD, savedRun } from "@/lib/forecast";
import { addMonths, monthLabel, r2, VAT_RATE } from "@/lib/fmt";
import { loadDeals } from "@/lib/deals-data";
import { loadBudgets } from "@/lib/budgets";
import { nextSeasons, seasonFrac } from "@/lib/goal";
import { seasonLift } from "@/lib/goal-data";
import { buildOrder, DEFAULT_CFG, growthFactor, planAdditions, planMonths, received, seasonWeight, type SupplyCfg } from "@/lib/supply";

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
 * The purchase plan and the month's order with everything they are built from, all read from the rest of the app: the product
 * rows of the finance engine, the seasons («هدف السنة») and the sales the owner typed in the cash forecast, the clinics'
 * committed quantities (agreements), the planned samples (sample budgets), and the cash forecast the purchases are paid in.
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
  const months = forecastMonths(today, 11);

  // the clinics' committed quantities month by month: what is left a month of each running agreement until it ends, the plan of an upcoming one
  const dealQty: Record<number, Record<string, number>> = {}; let dealsUsed = 0;
  for (const d of deals) {
    if (!["on_track", "behind", "upcoming"].includes(d.state)) continue;
    let used = false;
    for (const p of d.products) {
      const put = (m: string, q: number) => { if (q > 0) { const r = dealQty[p.product_id] ??= {}; r[m] = (r[m] || 0) + q; used = true; } };
      if (d.phase === "upcoming") p.plan.forEach((q, k) => put(addMonths(d.deal.start_date.slice(0, 7), k), q));
      else for (let m = cur; m <= d.end_date.slice(0, 7); m = addMonths(m, 1)) put(m, p.per_month_needed);
    }
    if (used) dealsUsed++;
  }
  const samples: Record<number, number> = {};
  for (const b of budgets) if (b.sample_budget > 0) samples[b.product_id] = (samples[b.product_id] || 0) + Math.ceil(b.sample_budget);

  // each month's sales over the pace's: the owner's own figure for the month in the cash forecast, else its season against
  // the seasons of the months the pace was measured over
  const pb = fin.pricing_basis, run = savedRun(cash.basis, cash.saved, cash.actual);
  const lift = await seasonLift(today, Object.entries(cash.actual).map(([m, sales]) => ({ m, sales })));
  const w = (m: string) => seasonWeight(seasonFrac(m), lift);
  const paceMonths: string[] = []; for (let m = (pb.pace_from || today).slice(0, 7); m <= cur && paceMonths.length < 24; m = addMonths(m, 1)) paceMonths.push(m);
  const wBase = paceMonths.reduce((t, m) => t + w(m), 0) / Math.max(1, paceMonths.length);
  const factor = (m: string) => cash.saved.sales[m] ? growthFactor(cash.saved.sales[m], run.avg) : Math.min(2, Math.max(0.5, Math.round(w(m) / wBase * 100) / 100));

  const order = buildOrder(fin.pricing.map(p => ({ key: p.key, product_id: p.product_id, name: p.name, stock: p.stock, legacy: p.legacy, monthly_pace: p.monthly_pace,
    pace_days: pb.pace_days, avg_cost: p.avg_cost, last_cost: p.last_cost, last_supplier: p.last_supplier, gross_since: p.gross_since, first_move: p.first_move, last_sale: p.last_sale })),
    { cfg: store, factor, deals: dealQty, samples, today });
  const plan = planMonths(order.lines, months);

  // the plan in the cash forecast: its purchases (with VAT) paid after the usual supplier terms, in place of the goods the
  // forecast assumes from the sales (the saved forecast itself is not changed)
  const b = cash.basis, lag = b.lag_out;
  const full = Object.fromEntries(months.map((m, t) => [m, run.sales[m] ?? run.sales[months[Math.min(t, MONTHS_AHEAD)]] ?? 0]));
  const base = forecast(b, run.o, full, cash.saved.injections, months.length).rows;
  const paid: Record<string, number> = {};
  for (const p of plan) { const m = addMonths(p.m, lag); paid[m] = (paid[m] || 0) + p.total * (1 + VAT_RATE); }
  const add = planAdditions(months, paid, Object.fromEntries(base.map(r => [r.m, r.goods])));
  const additions = { ...b.additions }; for (const [m, v] of Object.entries(add)) additions[m] = (additions[m] || 0) + v;
  const withPlan = forecast({ ...b, additions }, run.o, full, cash.saved.injections, months.length).rows;
  const cashRows = withPlan.map((r, t) => ({ m: r.m, label: r.label, purchases: plan[t].total, paid: r2(paid[r.m] || 0), assumed: r2(base[t].goods), balance: r2(r.balance), base: r2(base[t].balance) }));
  const firstBelow = cashRows.findIndex(r => r.balance < run.floor);
  const lowest = cashRows.reduce((a, r) => r.balance < a.balance ? r : a, cashRows[0]);
  // what could wait: the class C purchases paid up to the first month under the floor
  const deferrable = firstBelow < 0 ? [] : plan.filter(p => addMonths(p.m, lag) <= cashRows[firstBelow].m).flatMap(p => p.items.filter(i => i.cls === "C").map(i => ({ ...i, m: p.m })));
  const cashPlan = { floor: run.floor, lag, rows: cashRows, lowest: { label: lowest.label, balance: lowest.balance },
    below: firstBelow < 0 ? null : { label: cashRows[firstBelow].label, balance: cashRows[firstBelow].balance, short: r2(run.floor - cashRows[firstBelow].balance) },
    deferrable: { count: deferrable.length, total: r2(deferrable.reduce((t, i) => t + i.total, 0)) } };
  // this month's order, paid in its month: does the forecast with the plan stay above the floor then
  const payM = addMonths(cur, lag), payRow = cashRows.find(r => r.m === payM);
  const effect = payRow ? { month: payRow.label, balance: payRow.balance, floor: run.floor, ok: payRow.balance >= run.floor } : null;

  // the next season within four months: what the plan orders before it starts, and the first order
  const ss = nextSeasons(today, 120).find(x => x.start > today) || null;
  const season = ss ? (() => {
    const items = order.lines.flatMap(l => l.plan.filter(x => x.day < ss.start).map(x => ({ ...x, name: l.name })));
    return { label: ss.label, start: ss.start, days_away: Math.round((Date.parse(ss.start) - Date.parse(today)) / 864e5),
      total: r2(items.reduce((t, x) => t + x.total, 0)), count: items.length, first: items.map(x => x.day).sort()[0] ?? null };
  })() : null;
  // products that run out before an order placed today could arrive
  const short = order.lines.filter(l => l.plan[0]?.short_days > 0 && l.plan[0].day === today).map(l => ({ key: l.key, name: l.name, run_out: l.run_out!, days: l.plan[0].short_days, cls: l.cls }));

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
    seasons: { lift, typed: months.filter(m => cash.saved.sales[m]).length, factors: months.map(m => ({ m, label: monthLabel(m), factor: factor(m) })) },
    sources: { deals: dealsUsed, samples: Object.keys(samples).length },
    order, plan, cash: effect, cash_plan: cashPlan, season, short, approved,
  };
}
export type SupplyData = Awaited<ReturnType<typeof loadSupply>>;
