import { loadInput } from "@/lib/finance";
import { finSettings } from "@/lib/fin-settings";
import { addMonths, monthLabel, r2 } from "@/lib/fmt";
import { fiscalMonths } from "@/lib/goal";
import { loadGoal } from "@/lib/goal-data";
import { loadExpenses } from "@/lib/expenses-data";
import { CATS } from "@/lib/expenses";
import { getSetting } from "@/lib/settings";
import { withSettings, type SettingsTx } from "@/lib/json-setting";
import { riyadhToday } from "@/lib/riyadh-day";
import { budgetAlerts, budgetOf, checkYear, goalCheck, monthTotal, yearSales, parseStore, propose, track, yearLabel, type BudgetStore, type MonthBudget } from "@/lib/opex-budget";

/** Kept in app settings (no table): `opex_budget_plan`. The old single monthly budget per heading (`opex_budget`) stays the fallback. */
const KEY = "opex_budget_plan";
const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;

export const readStore = async () => parseStore(await getSetting(KEY).catch(() => null));
/** Read-modify-write of the store under a lock, after a strict read: a failed read or corrupt JSON throws and nothing is written. */
const change = (f: (s: BudgetStore) => void) => withSettings(async (tx: SettingsTx) => {
  const raw = await tx.read<Record<string, unknown> | null>(KEY, null);
  const s = parseStore(raw ? JSON.stringify(raw) : null);
  f(s); await tx.write(KEY, s);
});
const yearOf = async (today: string, from?: string | null) => {
  const fy = Number((await finSettings())?.fiscal_year_start) || 1;
  return { fy, cur: fiscalMonths(today, fy), months: from && MONTH.test(from) ? fiscalMonths(`${from}-01`, fy) : fiscalMonths(today, fy) };
};

/** The budget screen for the fiscal year starting `from` (default: this year). */
export async function loadOpexBudget(from?: string | null) {
  const today = riyadhToday();
  const [x, store, y, inp] = await Promise.all([loadExpenses(today), readStore(), yearOf(today, from), loadInput(today)]);
  const { months, cur } = y;
  const goal = await loadGoal(inp, today, months[0]).catch(() => null);
  const weights = Object.fromEntries((goal?.plan.split || []).map(p => [p.m, p.weight]));
  const proposal = propose({ entries: x.entries, sales: x.sales, today, months, weights });
  const saved = months.some(m => budgetOf(store, {}, m).source === "plan");
  const flat = saved ? {} : x.budget;
  const t = track({ entries: x.entries, months, today, budget: m => budgetOf(store, flat, m).b });
  // the year's budget as the goal check reads it: the saved one, else the old monthly one, else the proposal
  const yearBudget = saved || Object.keys(flat).length ? t.year : proposal ? months.reduce((s, m) => s + monthTotal(proposal.months[m]), 0) : 0;
  const extra = months.reduce((s, m) => s + inp.fixed.filter(f => `${m}-01` >= f.start_month.slice(0, 10) && (!f.end_month || `${m}-01` <= f.end_month.slice(0, 10))).reduce((a, f) => a + f.monthly_amount, 0), 0);
  const curM = today.slice(0, 7), last12 = yearSales(x.sales, Array.from({ length: 12 }, (_, i) => addMonths(curM, i - 12)));
  const check = goalCheck({ goal: goal?.saved ? goal.plan.total : null, gm: (goal?.gm ?? 0) / 100, budget: yearBudget, extra, last12 });
  return {
    today, months, label: yearLabel(months), years: [cur[0], addMonths(cur[11], 1)],
    saved, approved_at: store.approved[months[0]] ?? null, link: store.link, flat: saved ? null : Object.keys(x.budget).length ? x.budget : null,
    plan: Object.fromEntries(months.map(m => [m, store.months[m] ?? {}])) as Record<string, MonthBudget>,
    proposal, track: t, alerts: budgetAlerts(t), check,
    goal: goal ? { saved: goal.saved, total: goal.plan.total } : null,
  };
}
export type OpexBudgetData = Awaited<ReturnType<typeof loadOpexBudget>>;

export class BudgetInputError extends Error {}
/**
 * Approve (save) the fiscal year starting `from` with a budget per heading for each of its months. The whole year must be sent
 * (`checkYear`); anything else throws `BudgetInputError` and the saved budget stays as it was.
 */
export async function saveYear(from: string, data: unknown) {
  const today = riyadhToday(), { months } = await yearOf(today, from);
  const c = checkYear(months, data, m => monthLabel(m));
  if (!c.ok) throw new BudgetInputError(c.error);
  await change(store => {
    for (const m of months) { const b = c.months[m]; if (Object.keys(b).length) store.months[m] = b; else delete store.months[m]; }
    if (months.some(m => store.months[m])) store.approved[months[0]] = today; else delete store.approved[months[0]];
  });
}
/** Remove the fiscal year's budget. */
export async function removeYear(from: string) {
  const { months } = await yearOf(riyadhToday(), from);
  await change(store => { for (const m of months) delete store.months[m]; delete store.approved[months[0]]; });
}
/** Whether the cash forecast, break-even and the profit goal use the approved budget instead of the usual expenses. */
export async function setLink(on: boolean) { await change(s => { s.link = on; }); }

/** For «اليوم»: this fiscal year's budget alerts, and whether it has no approved budget. */
export async function budgetToday(today = riyadhToday()) {
  const [x, store, y] = await Promise.all([loadExpenses(today), readStore(), yearOf(today)]);
  const saved = y.months.some(m => budgetOf(store, {}, m).source === "plan");
  const flat = saved ? {} : x.budget;
  const label = (k: keyof typeof CATS) => CATS[k].label;
  if (!saved && !Object.keys(flat).length) return { year: y.months[0], label: yearLabel(y.months), missing: true, month: [], ytd: [], now: null };
  const t = track({ entries: x.entries, months: y.months, today, budget: m => budgetOf(store, flat, m).b }), a = budgetAlerts(t);
  const pace = t.rows.flatMap(r => r.pace ? [r.pace] : []), sum = (k: "budget" | "actual" | "expected") => r2(pace.reduce((s, p) => s + p[k], 0));
  return { year: y.months[0], label: yearLabel(y.months), missing: !saved,
    /** this month over all headings: its budget, what was spent, and what is usually spent by today */
    now: pace.length ? { budget: sum("budget"), actual: sum("actual"), expected: sum("expected") } : null,
    month: a.month.map(b => ({ ...b, state: b.state as "over" | "ahead", label: label(b.cat) })),
    ytd: a.ytd.map(b => ({ ...b, label: label(b.cat) })) };
}
