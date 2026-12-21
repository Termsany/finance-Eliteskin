import { describe, expect, it } from "vitest";
import type { XEntry } from "@/lib/expenses";
import { budgetAlerts, budgetOf, goalCheck, linkedTotals, parseStore, propose, track, usualShare, yearLabel } from "@/lib/opex-budget";
import { expensesOf, type CashBasis } from "@/lib/forecast";
import { goalProgress, splitGoal } from "@/lib/goal";
import { buildActions, type ActionsIn } from "@/lib/today";

let id = 0;
const e = (date: string, amount: number, cat: XEntry["cat"]): XEntry => ({ id: ++id, date, amount, tax: 0, account_id: 1, account: "x", code: "5", vendor: "", note: "", treatment: "opex", cat });
const year = Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}`);
// six closed months (Jun–Nov 2026): salaries 10,000 on the 25th, rent 4,000 on the 1st, marketing 5% of sales on the 10th
const sales: Record<string, number> = { "2026-06": 100000, "2026-07": 100000, "2026-08": 100000, "2026-09": 100000, "2026-10": 100000, "2026-11": 100000 };
const hist: XEntry[] = Object.keys(sales).flatMap(m => [e(`${m}-25`, 10000, "salaries"), e(`${m}-01`, 4000, "rent"), e(`${m}-10`, 5000, "marketing")]);

describe("the proposed budget", () => {
  it("keeps the fixed headings at their usual month and the selling ones as a share of the expected sales", () => {
    const p = propose({ entries: hist, sales, today: "2026-12-08", months: year, weights: { "2027-03": 1.5 } })!;
    expect(p.history).toBe(6);
    expect(p.months["2027-01"]).toEqual({ salaries: 10000, rent: 4000, marketing: 5000 });
    expect(p.months["2027-03"].marketing).toBe(7500);           // a season month (weight 1.5): +50%
    expect(p.months["2027-03"].salaries).toBe(10000);           // salaries do not follow the season
    expect(p.basis.marketing).toMatchObject({ kind: "variable", ratio: 5 });
  });
  it("needs three closed months", () => {
    expect(propose({ entries: hist.filter(x => x.date >= "2026-10"), sales, today: "2026-12-08", months: year, weights: {} })).toBeNull();
  });
});

describe("following the budget", () => {
  const store = parseStore(JSON.stringify({ months: Object.fromEntries(["2026-12", ...year].map(m => [m, { salaries: 10000, rent: 4000, marketing: 5000 }])), link: true }));
  const decYear = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];

  it("reads the usual share of a heading spent by a day of the month", () => {
    expect(usualShare(hist, "salaries", 20, ["2026-10", "2026-11"])).toBe(0);    // salaries are paid on the 25th
    expect(usualShare(hist, "rent", 20, ["2026-10", "2026-11"])).toBe(1);
    expect(usualShare(hist, "rent", 20, ["2026-11"])).toBeNull();                // one month is not enough
  });

  it("does not count salaries as late before payday, and flags a heading ahead of its usual pace", () => {
    const now = [...hist, e("2026-12-01", 4000, "rent"), e("2026-12-05", 9000, "marketing")];
    const t = track({ entries: now, months: decYear, today: "2026-12-08", budget: m => budgetOf(store, {}, m).b });
    const sal = t.rows.find(r => r.cat === "salaries")!.pace!, mk = t.rows.find(r => r.cat === "marketing")!.pace!;
    expect(sal).toMatchObject({ expected: 0, actual: 0, state: "ok" });
    expect(mk.state).toBe("over");                                  // 9,000 against a month of 5,000
    expect(t.rows.find(r => r.cat === "rent")!.pace!.state).toBe("ok");
    const a = budgetAlerts(t);
    expect(a.month.map(x => [x.cat, x.gap])).toEqual([["marketing", 4000]]);
    // year to date and the year-end forecast: the months before June had no budget, so only June–December count
    expect(t.rows.find(r => r.cat === "marketing")!.forecast).toBe(6 * 5000 + 9000);
  });

  it("forecasts the year as the actual so far plus the budget of the months left", () => {
    const t = track({ entries: hist, months: year, today: "2026-12-08", budget: m => budgetOf(store, {}, m).b });
    expect(t.in_year).toBe(false);
    expect(t.year).toBe(12 * 19000);
    expect(t.forecast).toBe(12 * 19000);
    expect(t.rows[0].pace).toBeNull();
  });

  it("falls back to the old single monthly budget, and links only the approved months", () => {
    expect(budgetOf(parseStore(null), { rent: 3000 }, "2027-05")).toEqual({ b: { rent: 3000 }, source: "flat" });
    expect(linkedTotals(store)["2027-01"]).toBe(19000);
    expect(linkedTotals({ ...store, link: false })).toEqual({});
    expect(yearLabel(year)).toBe("2027");
    expect(yearLabel(["2026-07", "2027-06"])).toBe("2026/2027");
  });
});

describe("the budget in the plans", () => {
  it("replaces the usual expenses in the cash forecast for its months", () => {
    const b = { today: "2026-12-08", spent_this_month: 2000, additions: { "2027-01": 500 }, budget: { "2027-01": 19000 } } as unknown as CashBasis;
    const o = { collect: 1, gm: 0.4, usual_opex: 25000 };
    expect(expensesOf(b, o, "2027-01")).toBe(19500);
    expect(expensesOf(b, o, "2027-02")).toBe(25000);
    expect(expensesOf(b, o, "2026-12")).toBe(23000);               // no budget this month: usual less what Daftra has
  });

  it("splits the profit goal with each month's own expenses", () => {
    const lift = { ramadan: 0, adha: 0, yearend: 0 };
    const by = Object.fromEntries(year.map((m, i) => [m, i === 0 ? 40000 : 20000]));
    const g = splitGoal(120000, year, 0.4, 20000, lift, by);
    expect(g.sales).toBe((120000 + 40000 + 11 * 20000) / 0.4);
    expect(g.split[0].opex).toBe(40000);
    expect(g.split[0].profit).toBeLessThan(g.split[1].profit);
    expect(g.split.reduce((t, m) => t + m.profit, 0)).toBeCloseTo(120000, 0);
    expect(goalProgress(g, [], "2027-01-15").month!.expected).toBeCloseTo(g.split[0].sales! * 15 / 31 * 0.4 - 40000 * 15 / 31, 1);
    expect(splitGoal(120000, year, 0.4, 20000, lift).split[0].opex).toBeUndefined();
  });

  it("tells how much the goal needs from sales with the budget", () => {
    expect(goalCheck({ goal: 100000, gm: 0.4, budget: 200000, extra: 0, last12: 600000 })).toMatchObject({ needed: 750000, growth: 25, room: 140000 });
    expect(goalCheck({ goal: null, gm: 0.4, budget: 1, extra: 0, last12: 1 })).toBeNull();
  });
});

describe("«اليوم» budget alerts", () => {
  const base: ActionsIn = { today: "2027-02-10", month_label: "فبراير 2027", overdue: [], ap_week: [], order: null, cash_below: null,
    below_cost: { lines: 0, loss: 0 }, deals: [], samples: [], vat: null, sync_error: null, cost_coverage: 100 };
  it("warns about headings over budget and about a year with none", () => {
    const a = buildActions({ ...base, opex_budget: { year: "2027-01", label: "2027", missing: false,
      month: [{ label: "التسويق والفعاليات", state: "over", actual: 9000, budget: 5000, expected: 2000, gap: 4000 }],
      ytd: [{ label: "الشحن والتوصيل", actual: 9000, budget: 6000, gap: 3000 }] } });
    expect(a.find(x => x.id === "budget:month:2027-02")).toMatchObject({ level: "warn", title: "التسويق والفعاليات: تجاوز موازنة الشهر بـ4,000 ر.س", tab: "expenses" });
    expect(a.find(x => x.id === "budget:ytd:2027-02")?.amount).toBe(3000);
    const none = buildActions({ ...base, opex_budget: { year: "2027-01", label: "2027", missing: true, month: [], ytd: [] } });
    expect(none.find(x => x.id === "budget:none:2027-01")?.title).toBe("لا توجد موازنة مصروفات معتمدة لسنة 2027");
  });
});
