import { daysBetween as days, r2, r3 } from "@/lib/fmt";

/**
 * Clinic agreements (pure logic, no database): an incentive given to a clinic (a device, cash …) in return for buying set
 * quantities over a number of months from the start date, then a reward (e.g. a credit note) once the commitment is met.
 * Month k of an agreement runs from start + k months up to (not including) start + k + 1 months.
 */

export const INCENTIVE_KINDS = { device: "جهاز", cash: "مبلغ مالي", free_goods: "بضاعة مجانية", discount: "خصم", other: "أخرى" } as const;
export const REWARD_KINDS = { none: "لا يوجد", credit_note: "إشعار دائن", cash: "مبلغ مالي", free_goods: "بضاعة مجانية", other: "أخرى" } as const;
export type IncentiveKind = keyof typeof INCENTIVE_KINDS;
/** The devices given as an incentive; the «الجرو» is given only for sales of at least JARW_MIN_SALES over the agreement. */
export const DEVICES = { jarw: "الجرو", other: "جهاز آخر" } as const;
export const JARW_MIN_SALES = 150000;
/** A cash incentive is this share of the committed sales. */
export const CASH_PCTS = [10, 15, 20] as const;
export const cashAmount = (pct: number, target: number | null) => target && target > 0 ? Math.round(target * pct) / 100 : 0;

/**
 * What the committed quantities are worth at Daftra's selling price (before VAT). A product with no price counts as
 * nothing and is listed in `unpriced`, so the form can say so.
 */
export function itemsValue(items: Array<{ product_id: number; total_qty: number }>, prices: Record<number, number>) {
  let value = 0; const unpriced: number[] = [];
  for (const it of items) { const p = Number(prices[it.product_id]) || 0; if (p > 0) value += p * (Number(it.total_qty) || 0); else if (it.product_id) unpriced.push(it.product_id); }
  return { value: r2(value), unpriced };
}

type RuleIn = { incentive_kind: string; incentive_device?: string | null; cash_pct?: number | null; incentive_cost?: number | null; sales_target?: number | null; items_value?: number | null };
/** The value the rules are measured on: the committed products at Daftra's prices when there are any, else the sales commitment. */
export function ruleBase(d: Pick<RuleIn, "sales_target" | "items_value">): { value: number | null; from: "items" | "target" | null } {
  if (Number(d.items_value) > 0) return { value: Number(d.items_value), from: "items" };
  if (Number(d.sales_target) > 0) return { value: Number(d.sales_target), from: "target" };
  return { value: null, from: null };
}
/** The rules an agreement breaks (each needs the owner's approval); empty when it keeps them all. */
export function dealRuleBreaks(d: RuleIn): string[] {
  const out: string[] = [], { value: base, from } = ruleBase(d), what = from === "items" ? "قيمة الأصناف بأسعار دفترة" : "التزام المبيعات";
  const f = (x: number) => x.toLocaleString("en-US");
  if (d.incentive_kind === "device" && d.incentive_device === "jarw" && !(base !== null && base >= JARW_MIN_SALES))
    out.push(`جهاز الجرو يتطلب ألا تقل قيمة الاتفاقية عن ${f(JARW_MIN_SALES)} ر.س قبل الضريبة${base ? ` (${what} ${f(base)} ر.س)` : " (لم تُحدَّد أصناف ولا التزام بقيمة المبيعات)"}.`);
  if (d.incentive_kind === "cash" && d.cash_pct && base) {
    const due = cashAmount(d.cash_pct, base), got = Number(d.incentive_cost) || 0;
    if (Math.abs(got - due) > 0.5) out.push(`مبلغ الطبيب ${f(got)} ر.س يخالف المحسوب بنسبة ${d.cash_pct}% من ${what} (${f(due)} ر.س).`);
  }
  return out;
}
export type RewardKind = keyof typeof REWARD_KINDS;

export type Deal = {
  id: number; title: string; client_ids: number[]; client_name: string; start_date: string; months: number;
  incentive_kind: IncentiveKind; incentive_desc: string; incentive_cost: number;
  reward_kind: RewardKind; reward_desc: string; reward_value: number; reward_paid: boolean;
  sales_target: number | null; status: "active" | "closed" | "cancelled"; notes: string;
  incentive_device?: string | null; cash_pct?: number | null; exception_at?: string | null;
};
export type DealItem = { product_id: number; product_name: string; total_qty: number; plan: number[] };
/** One invoice line of the clinic (quantities and amounts already net of returns). */
export type DealLine = { date: string; product_id: number | null; qty: number; net: number };

const pad = (n: number) => String(n).padStart(2, "0");
/** `d` (YYYY-MM-DD) moved by `n` months, keeping the day where the month allows it (Jan 31 + 1 → Feb 28/29). */
export function addMonthsDate(d: string, n: number) {
  const [y, m, day] = d.split("-").map(Number);
  const t = (y * 12 + (m - 1)) + n, ny = Math.floor(t / 12), nm = t % 12 + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${pad(nm)}-${pad(Math.min(day, last))}`;
}
const dayBefore = (d: string) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };

/** The agreement's months: [from, to) with `last` = the final day included. */
export function dealWindows(start: string, months: number) {
  return Array.from({ length: months }, (_, i) => {
    const from = addMonthsDate(start, i), to = addMonthsDate(start, i + 1);
    return { i, from, to, last: dayBefore(to) };
  });
}

/** Spread a total over the months, the remainder going to the first months (200 over 3 → 67, 67, 66). */
export function evenPlan(total: number, months: number) {
  if (months < 1) return [];
  const whole = Number.isInteger(total);
  if (!whole) return Array.from({ length: months }, () => r3(total / months));
  const base = Math.floor(total / months), rest = total - base * months;
  return Array.from({ length: months }, (_, i) => base + (i < rest ? 1 : 0));
}
/** The plan to use: the stored one when it has a figure for every month, otherwise an even spread. */
export const planOf = (it: Pick<DealItem, "total_qty" | "plan">, months: number) =>
  it.plan.length === months ? it.plan.map(Number) : evenPlan(it.total_qty, months);

export type DealState = "upcoming" | "on_track" | "behind" | "achieved" | "missed" | "cancelled" | "closed";
export const STATE_LABEL: Record<DealState, string> = {
  upcoming: "لم تبدأ بعد", on_track: "على المسار", behind: "متأخرة عن الخطة", achieved: "تحقق الالتزام", missed: "انتهت دون تحقيق الالتزام", cancelled: "ملغاة", closed: "مغلقة",
};

/** Follow-up of one agreement as of `today`: plan against actual per product and month, sales, and what the agreement costs and returns. */
export function assessDeal(deal: Deal, items: DealItem[], lines: DealLine[], costs: Record<number, number>, today: string) {
  const W = dealWindows(deal.start_date, deal.months), end = W[W.length - 1].to;
  const phase = today < deal.start_date ? "upcoming" : today >= end ? "ended" : "running";
  const idx = (d: string) => W.findIndex(w => d >= w.from && d < w.to);
  /** Share of month k that has passed by today (1 for past months, 0 for months not started). */
  const elapsed = W.map(w => today >= w.last ? 1 : today < w.from ? 0 : (days(w.from, today) + 1) / Math.max(1, days(w.from, w.to)));
  const current = phase === "running" ? idx(today) : -1;
  const monthsElapsed = elapsed.reduce((s, x) => s + x, 0);

  const inDeal = lines.filter(l => idx(l.date) >= 0);
  const baseFrom = addMonthsDate(deal.start_date, -deal.months);
  const before = lines.filter(l => l.date >= baseFrom && l.date < deal.start_date);

  const products = items.map(it => {
    const plan = planOf(it, deal.months);
    const actual = W.map(w => r3(inDeal.filter(l => l.product_id === it.product_id && idx(l.date) === w.i).reduce((s, l) => s + l.qty, 0)));
    const done = r3(actual.reduce((s, x) => s + x, 0));
    const expected = r3(plan.reduce((s, p, k) => s + p * elapsed[k], 0));
    const remaining = r3(Math.max(0, it.total_qty - done));
    const monthsLeft = phase === "ended" ? 0 : W.filter(w => w.i >= Math.max(0, current)).length;
    const baseline = r3(before.filter(l => l.product_id === it.product_id).reduce((s, l) => s + l.qty, 0) / deal.months);
    return {
      product_id: it.product_id, product_name: it.product_name, total_qty: it.total_qty, plan, actual, done, expected, remaining,
      pct: it.total_qty > 0 ? r2(done / it.total_qty * 100) : 0,
      per_month_needed: monthsLeft > 0 && remaining > 0 ? Math.ceil(remaining / monthsLeft) : 0,
      baseline_monthly: baseline,
    };
  });

  const salesByMonth = W.map(w => r2(inDeal.filter(l => idx(l.date) === w.i).reduce((s, l) => s + l.net, 0)));
  const sales = r2(salesByMonth.reduce((s, x) => s + x, 0));
  const gross = r2(inDeal.reduce((s, l) => s + l.net - l.qty * (l.product_id != null ? costs[l.product_id] || 0 : 0), 0));
  const baselineMonthly = r2(before.reduce((s, l) => s + l.net, 0) / deal.months);
  const uplift = r2(sales - baselineMonthly * monthsElapsed);
  const margin = sales > 0 ? gross / sales : 0;

  const unitsMet = products.every(p => p.done >= p.total_qty);
  const salesMet = deal.sales_target == null || sales >= deal.sales_target;
  const hasCommitment = products.length > 0 || deal.sales_target != null;
  const achieved = hasCommitment && unitsMet && salesMet;
  const progress = (() => {
    const ratios = products.filter(p => p.expected > 0).map(p => p.done / p.expected);
    if (deal.sales_target != null && monthsElapsed > 0) ratios.push(sales / (deal.sales_target * monthsElapsed / deal.months));
    return ratios.length ? Math.min(...ratios) : 1;
  })();
  const state: DealState = deal.status === "cancelled" ? "cancelled" : achieved ? "achieved" : phase === "ended" ? (deal.status === "closed" ? "closed" : "missed")
    : deal.status === "closed" ? "closed" : phase === "upcoming" ? "upcoming" : progress >= 0.95 ? "on_track" : "behind";

  const rewardDue = deal.reward_kind !== "none" && deal.reward_value > 0;
  const costNow = r2(deal.incentive_cost + (rewardDue && achieved ? deal.reward_value : 0));
  const costMax = r2(deal.incentive_cost + (rewardDue ? deal.reward_value : 0));
  return {
    windows: W, phase, current, state, achieved, progress: r2(progress * 100), products,
    sales, sales_by_month: salesByMonth, sales_target: deal.sales_target,
    sales_pct: deal.sales_target ? r2(sales / deal.sales_target * 100) : null,
    gross_profit: gross, margin_pct: r2(margin * 100),
    baseline_monthly: baselineMonthly, uplift, uplift_profit: r2(uplift * margin),
    cost_now: costNow, cost_max: costMax,
    net_return: r2(uplift * margin - costMax),
    reward_due: rewardDue && achieved && !deal.reward_paid,
    end_date: dayBefore(end),
  };
}
export type DealAssessment = ReturnType<typeof assessDeal>;

/**
 * Totals over every agreement not cancelled: the clinics' sales during their agreements, what the incentives and the rewards
 * earned cost, and the profit left: the gross profit on those sales less that cost.
 */
export function dealTotals(rows: Array<{ deal: Pick<Deal, "status">; sales: number; gross_profit: number; cost_now: number }>) {
  const live = rows.filter(r => r.deal.status !== "cancelled");
  const sales = r2(live.reduce((s, r) => s + r.sales, 0)), gross = r2(live.reduce((s, r) => s + r.gross_profit, 0)), cost = r2(live.reduce((s, r) => s + r.cost_now, 0));
  return { count: live.length, sales, gross, cost, profit: r2(gross - cost) };
}

/** What one agreement leaves: the gross profit on the clinic's sales during it, less the incentive and the reward earned. */
export const dealProfit = (r: { gross_profit: number; cost_now: number }) => r2(r.gross_profit - r.cost_now);

type CompareRow = { deal: Pick<Deal, "status" | "exception_at">; sales: number; gross_profit: number; cost_now: number; achieved: boolean; phase: string };
/** The agreements approved as exceptions against the others: how many, their sales, cost and profit, and how many met their commitment. */
export function exceptionCompare(rows: CompareRow[]) {
  const live = rows.filter(r => r.deal.status !== "cancelled");
  const side = (xs: CompareRow[]) => {
    const t = dealTotals(xs), ended = xs.filter(r => r.phase === "ended" || r.achieved);
    return { ...t, achieved: xs.filter(r => r.achieved).length, ended: ended.length,
      achieved_pct: ended.length ? Math.round(ended.filter(r => r.achieved).length / ended.length * 100) : null,
      profit_per_deal: xs.length ? r2(t.profit / xs.length) : null };
  };
  return { exception: side(live.filter(r => !!r.deal.exception_at)), normal: side(live.filter(r => !r.deal.exception_at)) };
}

export const DEAL_ALERT_DAYS = 15;
/** The daily summary shows the agreements' alerts once every DEAL_ALERT_DAYS days (all of that day), not every day. */
export const dealAlertDue = (last: string | null, today: string) => !last || last === today || days(last, today) >= DEAL_ALERT_DAYS;

type AlertRow = { deal: Pick<Deal, "id" | "title" | "client_name">; state: DealState; phase: string; achieved: boolean; progress: number; cost_max: number; end_date: string;
  products: Array<{ pct: number }>; sales_pct: number | null };
/** Agreements to follow up: behind their plan, or ending within 30 days without the commitment met. */
export function dealAlerts(rows: AlertRow[], today: string) {
  return rows.flatMap(r => {
    if (r.phase !== "running" || r.achieved || r.state === "cancelled" || r.state === "closed") return [];
    const left = days(today, r.end_date), done = Math.min(...[...r.products.map(p => p.pct), ...(r.sales_pct === null ? [] : [r.sales_pct])], 100);
    const base = { id: r.deal.id, title: r.deal.title || r.deal.client_name, progress: r.progress, at_stake: r.cost_max };
    if (left <= 30) return [{ ...base, ending: Math.max(0, left), done: r2(done) }];
    return r.state === "behind" ? [base] : [];
  }).sort((a, b) => ("ending" in a ? 0 : 1) - ("ending" in b ? 0 : 1) || b.at_stake - a.at_stake);
}
