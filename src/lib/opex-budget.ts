/**
 * «الموازنة»: a budget per expense heading for every month of the fiscal year, proposed from the company's own months,
 * followed against what Daftra recorded, with the month's pace and the year-end forecast. Pure: the loader gathers the inputs.
 *
 * The proposal: salaries and rent at their usual month (median of the last six closed months); fees and other expenses at the
 * average of the last twelve; marketing, samples, shipping and travel as a share of sales, so they rise in the season months
 * (expected sales = the last twelve months' average × each month's season weight, the same weights as the profit goal).
 */
import { CATS, CAT_KEYS, type CatKey, type XEntry } from "@/lib/expenses";
import { parseAmount } from "@/lib/amount";
import { addMonths, r2 } from "@/lib/fmt";

export type MonthBudget = Partial<Record<CatKey, number>>;
/** As kept in app settings: each month's budget, when a year was approved (by its first month), and whether the plans use it. */
export type BudgetStore = { months: Record<string, MonthBudget>; approved: Record<string, string>; link: boolean };
export type Kind = "fixed" | "average" | "variable";
export const KIND: Record<CatKey, Kind> = {
  salaries: "fixed", rent: "fixed", fees: "average", other: "average", marketing: "variable", samples: "variable", shipping: "variable", travel: "variable",
};
export const KIND_LABEL: Record<Kind, string> = { fixed: "ثابت: المعتاد شهرياً", average: "متوسط آخر 12 شهراً", variable: "نسبة من المبيعات المتوقعة" };
/** A month's pace counts as ahead when it is this much over what is usually spent by the same day, and by at least `MIN_GAP` riyals. */
export const PACE_TOLERANCE = 0.1;
export const MIN_GAP = 1000;

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
const mon = (d: string) => d.slice(0, 7);
const round100 = (n: number) => Math.max(0, Math.round(n / 100) * 100);
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const daysIn = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };

/** «2027», or «2026/2027» for a fiscal year that does not start in January. */
export const yearLabel = (months: string[]) => months[0].slice(0, 4) === months[months.length - 1].slice(0, 4) ? months[0].slice(0, 4) : `${months[0].slice(0, 4)}/${months[months.length - 1].slice(0, 4)}`;

/** A clean month budget: known headings with a positive amount. */
export function cleanMonth(v: unknown): MonthBudget {
  const out: MonthBudget = {};
  if (v && typeof v === "object") for (const k of CAT_KEYS) { const n = Number((v as Record<string, unknown>)[k]); if (Number.isFinite(n) && n > 0 && n < 1e9) out[k] = r2(n); }
  return out;
}
/**
 * A whole fiscal year sent to be approved, checked before anything is saved: every one of its twelve months must be present (an
 * empty object clears a month), every heading known, and every amount readable, ≥ 0 and in halalas (0 or blank: no budget for that
 * heading). A missing month or a bad line is refused with an Arabic message instead of being dropped, so the saved year never loses
 * months it was not sent.
 */
export function checkYear(months: string[], data: unknown, monthName: (m: string) => string = m => m):
  { ok: true; months: Record<string, MonthBudget> } | { ok: false; error: string } {
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "موازنة غير صحيحة." };
  const d = data as Record<string, unknown>;
  const missing = months.filter(m => !(m in d));
  if (missing.length) return { ok: false, error: `الموازنة ناقصة: يلزم إرسال أشهر السنة الـ12 كلها (ينقص ${missing.length}: ${missing.map(monthName).join("، ")}). لم يُغيَّر شيء.` };
  const extra = Object.keys(d).filter(m => !months.includes(m));
  if (extra.length) return { ok: false, error: `أشهر خارج السنة المالية: ${extra.join("، ")}.` };
  const out: Record<string, MonthBudget> = {};
  for (const m of months) {
    const v = d[m];
    if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, error: `موازنة ${monthName(m)} غير صحيحة.` };
    const b: MonthBudget = {};
    for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
      if (!(CAT_KEYS as string[]).includes(k)) return { ok: false, error: `بند غير معروف في ${monthName(m)}: ${k}.` };
      if (raw === "") continue;
      const n = parseAmount(raw, { label: `${CATS[k as CatKey].label} في ${monthName(m)}`, max: 1e9 - 0.01 });
      if (!n.ok) return { ok: false, error: n.error };
      if (n.value! > 0) b[k as CatKey] = r2(n.value!);
    }
    out[m] = b;
  }
  return { ok: true, months: out };
}
export function parseStore(raw: string | null | undefined): BudgetStore {
  const out: BudgetStore = { months: {}, approved: {}, link: true };
  try {
    const j = raw ? JSON.parse(raw) : null;
    if (j && typeof j === "object") {
      for (const [m, b] of Object.entries(j.months || {})) if (MONTH.test(m)) out.months[m] = cleanMonth(b);
      for (const [m, d] of Object.entries(j.approved || {})) if (MONTH.test(m) && typeof d === "string") out.approved[m] = d;
      out.link = j.link !== false;
    }
  } catch { /* nothing saved */ }
  return out;
}
export const monthTotal = (b: MonthBudget | undefined) => r2(CAT_KEYS.reduce((s, k) => s + (b?.[k] || 0), 0));
/** The budget totals the plans use instead of the usual expenses (cash forecast, break-even, profit goal): none when unlinked. */
export function linkedTotals(store: BudgetStore): Record<string, number> {
  if (!store.link) return {};
  return Object.fromEntries(Object.entries(store.months).filter(([, b]) => Object.keys(b).length).map(([m, b]) => [m, monthTotal(b)]));
}
/** A month's budget: the approved plan's, else the old single monthly budget per heading, else none. */
export function budgetOf(store: BudgetStore, flat: MonthBudget, m: string): { b: MonthBudget; source: "plan" | "flat" | null } {
  if (store.months[m] && Object.keys(store.months[m]).length) return { b: store.months[m], source: "plan" };
  if (Object.keys(flat).length) return { b: flat, source: "flat" };
  return { b: {}, source: null };
}

/** Operating expenses by heading and month. */
function byMonth(entries: XEntry[]) {
  const out = new Map<string, Record<CatKey, number>>();
  for (const e of entries) {
    if (e.treatment !== "opex") continue;
    const m = mon(e.date), row = out.get(m) || out.set(m, Object.fromEntries(CAT_KEYS.map(k => [k, 0])) as Record<CatKey, number>).get(m)!;
    row[e.cat] += e.amount;
  }
  return out;
}
/** The closed months the proposal and the pace learn from: up to `n` before today's month, from the first month with an expense. */
export function historyMonths(entries: XEntry[], today: string, n = 12) {
  const cur = mon(today), first = entries.filter(e => e.treatment === "opex").reduce((m, e) => mon(e.date) < m ? mon(e.date) : m, cur);
  return Array.from({ length: n }, (_, i) => addMonths(cur, i - n)).filter(m => m >= first);
}

/**
 * The proposed budget for `months`, or null with fewer than three closed months of history.
 * `sales`: net sales by month (the history); `weights`: each month's season weight (1 = an ordinary month).
 */
export function propose(x: { entries: XEntry[]; sales: Record<string, number>; today: string; months: string[]; weights: Record<string, number> }) {
  const hist = historyMonths(x.entries, x.today);
  if (hist.length < 3) return null;
  const by = byMonth(x.entries), at = (m: string, k: CatKey) => by.get(m)?.[k] || 0;
  const salesSum = hist.reduce((s, m) => s + (x.sales[m] || 0), 0), avgSales = salesSum / hist.length;
  const basis = {} as Record<CatKey, { kind: Kind; monthly: number; ratio: number | null }>;
  for (const k of CAT_KEYS) {
    const vals = hist.map(m => at(m, k)), sum = vals.reduce((s, v) => s + v, 0);
    if (KIND[k] === "fixed") basis[k] = { kind: "fixed", monthly: r2(median(vals.slice(-6))), ratio: null };
    else if (KIND[k] === "variable" && salesSum > 0) basis[k] = { kind: "variable", monthly: r2(sum / hist.length), ratio: sum / salesSum };
    else basis[k] = { kind: "average", monthly: r2(sum / hist.length), ratio: null };
  }
  const months: Record<string, MonthBudget> = {};
  for (const m of x.months) {
    const b: MonthBudget = {};
    for (const k of CAT_KEYS) {
      const v = basis[k].ratio !== null ? basis[k].ratio! * avgSales * (x.weights[m] ?? 1) : basis[k].monthly;
      const n = round100(v); if (n > 0) b[k] = n;
    }
    months[m] = b;
  }
  return { months, history: hist.length, avg_sales: r2(avgSales),
    basis: Object.fromEntries(CAT_KEYS.map(k => [k, { ...basis[k], ratio: basis[k].ratio === null ? null : r2(basis[k].ratio! * 100) }])) as Record<CatKey, { kind: Kind; monthly: number; ratio: number | null }> };
}
export type Proposal = NonNullable<ReturnType<typeof propose>>;

/**
 * The share of a heading's month usually spent by day `day`, from the last six closed months that had any of it
 * (null with fewer than two such months: the pace then follows the days of the month).
 */
export function usualShare(entries: XEntry[], cat: CatKey, day: number, hist: string[]) {
  const set = new Set(hist.slice(-6)), per = new Map<string, { all: number; by: number }>();
  for (const e of entries) {
    if (e.treatment !== "opex" || e.cat !== cat || !set.has(mon(e.date))) continue;
    const p = per.get(mon(e.date)) || per.set(mon(e.date), { all: 0, by: 0 }).get(mon(e.date))!;
    p.all += e.amount; if (Number(e.date.slice(8, 10)) <= day) p.by += e.amount;
  }
  const xs = [...per.values()].filter(p => p.all > 0).map(p => p.by / p.all);
  return xs.length >= 2 ? xs.reduce((s, v) => s + v, 0) / xs.length : null;
}

export type PaceState = "over" | "ahead" | "ok";
/**
 * Each heading's year against its budget: month by month, the year to date (closed months + what is usually spent of this month
 * by today), the year-end forecast (actual so far + the budget of the months left; this month at least its budget) and this
 * month's pace. `budget(m)` gives a month's budget.
 */
export function track(x: { entries: XEntry[]; months: string[]; today: string; budget: (m: string) => MonthBudget }) {
  const cur = mon(x.today), day = Number(x.today.slice(8, 10)), by = byMonth(x.entries), hist = historyMonths(x.entries, x.today);
  const state = (m: string) => m < cur ? "closed" as const : m === cur ? "current" as const : "ahead" as const;
  const inYear = x.months.includes(cur);
  const rows = CAT_KEYS.map(cat => {
    const months = x.months.map(m => ({ m, budget: x.budget(m)[cat] || 0, actual: m <= cur ? r2(by.get(m)?.[cat] || 0) : null, state: state(m) }));
    const share = usualShare(x.entries, cat, day, hist), frac = share ?? day / daysIn(cur);
    const now = months.find(r => r.state === "current");
    const expected = now ? r2(now.budget * frac) : 0;
    const closed = months.filter(r => r.state === "closed");
    const ytd_budget = r2(closed.reduce((s, r) => s + r.budget, 0) + expected);
    const ytd_actual = r2(closed.reduce((s, r) => s + (r.actual || 0), 0) + (now?.actual || 0));
    const forecast = r2(months.reduce((s, r) => s + (r.state === "closed" ? r.actual || 0 : r.state === "current" ? Math.max(r.actual || 0, r.budget) : r.budget), 0));
    const year = r2(months.reduce((s, r) => s + r.budget, 0));
    let pace: { budget: number; actual: number; expected: number; share: number; learned: boolean; state: PaceState } | null = null;
    if (now && inYear) {
      const a = now.actual || 0;
      const st: PaceState = now.budget > 0 && a > now.budget + 0.5 ? "over" : a > expected * (1 + PACE_TOLERANCE) && a - expected >= MIN_GAP ? "ahead" : "ok";
      pace = { budget: now.budget, actual: a, expected, share: Math.round(frac * 100), learned: share !== null, state: st };
    }
    return { cat, months, year, ytd_budget, ytd_actual, ytd_gap: r2(ytd_actual - ytd_budget), forecast, over_year: r2(forecast - year), pace };
  });
  const totals = x.months.map((m, i) => ({ m, state: state(m), budget: r2(rows.reduce((s, r) => s + r.months[i].budget, 0)),
    actual: m <= cur ? r2(rows.reduce((s, r) => s + (r.months[i].actual || 0), 0)) : null }));
  const sum = (f: (r: typeof rows[number]) => number) => r2(rows.reduce((s, r) => s + f(r), 0));
  return { rows, totals, year: sum(r => r.year), ytd_budget: sum(r => r.ytd_budget), ytd_actual: sum(r => r.ytd_actual), forecast: sum(r => r.forecast), in_year: inYear, day };
}
export type Track = ReturnType<typeof track>;

/** What «اليوم» warns about: headings over this month's budget or well ahead of their usual pace, and headings over the year to date. */
export function budgetAlerts(t: Track) {
  const month = t.rows.filter(r => r.pace && r.pace.state !== "ok").map(r => ({ cat: r.cat, state: r.pace!.state, actual: r.pace!.actual, budget: r.pace!.budget,
    expected: r.pace!.expected, gap: r2(r.pace!.state === "over" ? r.pace!.actual - r.pace!.budget : r.pace!.actual - r.pace!.expected) }))
    .sort((a, b) => b.gap - a.gap);
  const ytd = t.rows.filter(r => r.ytd_budget > 0 && r.ytd_gap >= MIN_GAP && r.ytd_gap > r.ytd_budget * PACE_TOLERANCE / 2 && !month.some(x => x.cat === r.cat))
    .map(r => ({ cat: r.cat, actual: r.ytd_actual, budget: r.ytd_budget, gap: r.ytd_gap })).sort((a, b) => b.gap - a.gap);
  return { month, ytd };
}

/**
 * Whether the budget fits the year's profit goal: the sales the goal needs with these expenses (+ the app's expected expenses)
 * at the usual gross margin, against the last twelve months' sales.
 */
/** The last 12 months' sales; with a shorter history, the months there are scaled to a year (0 with none). */
export function yearSales(sales: Record<string, number>, months: string[]) {
  const first = Object.keys(sales).filter(m => sales[m] !== 0).sort()[0];
  const have = first ? months.filter(m => m >= first) : [];
  return have.length ? r2(have.reduce((s, m) => s + (sales[m] || 0), 0) * months.length / have.length) : 0;
}
export function goalCheck(x: { goal: number | null; gm: number; budget: number; extra: number; last12: number }) {
  if (x.goal === null || !(x.gm > 0)) return null;
  const needed = r2((x.goal + x.budget + x.extra) / x.gm);
  return { goal: r2(x.goal), budget: r2(x.budget), extra: r2(x.extra), gm: r2(x.gm * 100), needed, last12: r2(x.last12),
    growth: x.last12 > 0 ? Math.round((needed / x.last12 - 1) * 1000) / 10 : null,
    /** the most the year can spend for the goal at last year's sales */
    room: r2(x.last12 * x.gm - x.goal - x.extra) };
}
