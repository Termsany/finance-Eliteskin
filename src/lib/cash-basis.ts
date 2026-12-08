import { whatIfBasis } from "@/lib/whatif-data";
import { query } from "@/lib/db";
import { finSettings } from "@/lib/fin-settings";
import { getSetting } from "@/lib/settings";
import { goalOpexBy, goalSales, monthTargets } from "@/lib/goal-data";
import { computeFinance, loadInput, riyadhToday, type Input } from "@/lib/finance";
import { activeIn, type AppExpense } from "@/lib/app-expenses";
import { openAmount } from "@/lib/offsets";
import { loadOrders } from "@/lib/offsets-data";
import { cashBalance, type CashBalance } from "@/lib/cash-balance";
import { addMonths } from "@/lib/fmt";
import { forecastMonths, vatDue, type CashBasis, type Saved } from "@/lib/forecast";
import { openPromises, promiseRows } from "@/lib/promises";
import { readPromises } from "@/lib/promises-data";

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

export async function readSaved(): Promise<Saved> {
  const raw = await getSetting("cash_forecast").catch(() => null);
  try {
    const j = raw ? JSON.parse(raw) : null;
    return { sales: j?.sales || {}, floor: j?.floor ?? null, injections: Array.isArray(j?.injections) ? j.injections : [], opex: typeof j?.opex === "number" ? j.opex : null };
  } catch { return { sales: {}, floor: null, injections: [], opex: null }; }
}

/**
 * Everything the cash forecast runs on, read from the same sources as the rest of the app:
 * the cash balance (`cashBalance`), the open invoices (the collections and suppliers pages' aging), the open offsets keyed like the
 * suppliers page, the usual gross margin and monthly expenses (finance `planning`, as break-even), the app's expected expenses, VAT from Daftra.
 */
export const basisRange = (today: string) => [`${addMonths(today.slice(0, 7), -12)}-01`, today] as const;
/** `pre`: the input and the finance of `basisRange` when the caller already has them (so nothing is loaded twice). */
export async function loadCashBasis(pre?: { inp: Input; fin: ReturnType<typeof computeFinance> }) {
  const today = pre?.inp.today ?? riyadhToday(), cur = today.slice(0, 7);
  const inp = pre?.inp ?? await loadInput(today);
  const fin = pre?.fin ?? computeFinance(inp, ...basisRange(today));
  const [balance, orders, app, st, saved, promises] = await Promise.all([
    cashBalance(),
    loadOrders().catch(() => []),
    query<AppExpense>(`SELECT id, name, cat, amount::float8, type, start, "end", stop, date::text, note FROM app_expenses`).then(r => r.rows).catch(() => [] as AppExpense[]),
    finSettings(),
    readSaved(),
    readPromises().catch(() => []),
  ]);
  const months = fin.monthly as Array<{ m: string; sales: number; opex: number; vat_out: number; vat_in: number }>;
  const mo = (m: string) => months.find(x => String(x.m) === m);

  // payment terms in months, from the invoices' own due dates over the last year
  const yearAgo = `${addMonths(cur, -12)}-01`;
  const avgDue = (docs: Array<{ date: string; due_days: number; total: number }>) => {
    const r = docs.filter(d => d.date >= yearAgo && d.total > 0); const w = r.reduce((a, d) => a + d.total, 0);
    return w > 0 ? r.reduce((a, d) => a + d.due_days * d.total, 0) / w : 30;
  };
  // open offsets keyed like the suppliers page: the Daftra supplier number, else the typed name
  const offsets: Record<string, number> = {};
  for (const o of orders) { const v = openAmount(o); if (v > 0) { const k = o.supplier_id ? `id:${o.supplier_id}` : `n:${o.supplier}`; offsets[k] = (offsets[k] || 0) + v; } }
  const vat_filing = st?.vat_filing === "monthly" ? "monthly" as const : "quarterly" as const;
  // net VAT of the months whose return is still to be paid (paid this month or later)
  const vat_open: Record<string, number> = {};
  for (let k = -3; k <= 0; k++) { const m = addMonths(cur, k); if (vatDue(m, vat_filing) >= cur) { const x = mo(m); if (x) vat_open[m] = x.vat_out - x.vat_in; } }
  const additions: Record<string, number> = {};
  // twelve months: «ماذا لو» follows a decision for a year (the forecast page shows the first seven)
  for (const m of forecastMonths(today, 11)) additions[m] = app.filter(e => activeIn({ ...e, amount: Number(e.amount) }, m)).reduce((s, e) => s + Number(e.amount), 0);

  const plan = fin.plan;
  const basis: CashBasis = {
    today, opening: balance.total ?? 0,
    ar: fin.ar.open.map(o => ({ unpaid: o.unpaid, due: o.due, key: o.party_id != null ? `id:${Number(o.party_id)}` : `n:${o.party}` })),
    promised: openPromises(promiseRows(promises, inp.payments, today), today),
    ap: fin.ap.open.map(o => ({ key: o.party_id ? `id:${o.party_id}` : `n:${o.party}`, party: o.party, unpaid: o.unpaid, due: o.due })),
    offsets, collect: clamp((st?.cash_collect_pct ?? 90) / 100, 0.1, 1),
    lag_in: clamp(Math.round(avgDue(inp.sales) / 30), 0, 3), lag_out: clamp(Math.round(avgDue(inp.purchases) / 30), 0, 3),
    gm: clamp((plan.gm || inp.settings.target_gross_margin) / 100, 0.02, 0.95),
    usual_opex: plan.usual_opex, spent_this_month: Math.max(0, mo(cur)?.opex ?? 0), sold_this_month: Math.max(0, mo(cur)?.sales ?? 0),
    additions, vat_filing, vat_open, budget: inp.settings.budget_opex || {},
  };
  const actual = Object.fromEntries(months.map(m => [String(m.m), Math.round(m.sales)]));
  return {
    basis, balance: balance as CashBalance, saved, actual,
    usual: { daftra: fin.baseline?.opex ?? 0, months: fin.baseline?.months_count ?? 0, source: plan.usual_source, gm_daftra: plan.gm },
    // this month's targets and every month's sales come from the year's profit goal («هدف السنة» in the summary)
    targets: await monthTargets(today, goalOpexBy(inp)), goal_sales: await goalSales(goalOpexBy(inp)),
    whatif: await whatIfBasis(today, Number(st?.fiscal_year_start) || 1),
  };
}
export type CashBasisData = Awaited<ReturnType<typeof loadCashBasis>>;
