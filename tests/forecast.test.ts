import { describe, expect, it } from "vitest";
import { accuracy, extraSalesNeeded, forecast, nextMonths, salesArray, suggestInjection, type Injection } from "@/lib/forecast";
import type { PlanInputs, PlanOpts } from "@/lib/cash-plan";

const p: PlanInputs = { today: "2026-12-01", opening: 100000, opening_as_of: null, ar: [], ap: [], offsets: {}, vat_due: 0,
  base: { sales: 0, cogs_ratio: 0.5, opex: 50000, months: 6 }, lag_in: 1, lag_out: 0, dso: 30, plan_cogs_ratio: 0.5, products: [] };
const o: PlanOpts = { sales: 0, collect: 1, cut: 0, deferAp: 0, lagIn: 1, buffer: 0, rate: 10, grace: 0, cogsRatio: 0.5, financing: null };

describe("six-month forecast", () => {
  it("takes one sales figure per month, the next month first", () => {
    expect(nextMonths("2026-12-04")).toEqual(["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]);
    expect(salesArray("2026-12-04", { "2027-02": 90000 }, 60000)).toEqual([0, 60000, 90000, 60000, 60000, 60000, 60000]);
  });

  it("runs the balance month by month and finds the first month under the floor", () => {
    const r = forecast(p, o, [0, 0, 0, 0, 0, 0, 0], []);
    expect(r.rows.map(x => x.balance)).toEqual([50000, 0, -50000, -100000, -150000, -200000, -250000]);
    expect(r.below(20000)?.m).toBe("2027-01");
  });

  it("adds partner capital once, and financing with its instalments", () => {
    const cap: Injection = { id: "a", month: "2027-01", amount: 60000, kind: "capital", n: 0, rate: 0, grace: 0 };
    expect(forecast(p, o, [0], [cap]).rows[1].balance).toBe(60000);
    const loan: Injection = { id: "b", month: "2027-01", amount: 60000, kind: "loan", n: 6, rate: 0, grace: 1 };
    const rows = forecast(p, o, [0], [loan]).rows;
    expect(rows[1].inject).toBe(60000);
    expect(rows[2].installment).toBe(0);              // grace month
    expect(rows[3].installment).toBe(10000);
  });

  it("suggests the smallest capital that keeps every month above the floor", () => {
    const s = suggestInjection(p, o, [0], [], 0, "capital")!;
    expect(s.month).toBe("2027-02");
    expect(s.amount).toBe(250000);
    const after = forecast(p, o, [0], [{ id: "x", month: s.month, amount: s.amount, kind: "capital", n: 0, rate: 0, grace: 0 }]).rows;
    expect(Math.min(...after.map(r => r.balance))).toBeGreaterThanOrEqual(0);
    expect(suggestInjection(p, o, [0], [], -1e9, "capital")).toBeNull();
  });

  it("says how much more to sell instead, and which months no sale can reach in time", () => {
    // a riyal sold keeps 1.15 − 0.575 − 0.075 = 0.5 once collected a month later
    const r = extraSalesNeeded(p, o, [0], [], 0);
    expect(r.blocked).toEqual(["فبراير 2027"]);       // next month's sales are collected only after it
    expect(r.amount).toBeGreaterThan(0);
  });

  it("compares closed forecast months with the actual sales", () => {
    expect(accuracy({ "2026-10": 100000, "2026-11": 80000, "2026-12": 1 }, { "2026-10": 90000, "2026-11": 88000 }, "2026-12-04"))
      .toEqual([{ m: "2026-10", label: "أكتوبر 2026", forecast: 100000, actual: 90000, diff: -10000, pct: -10 },
        { m: "2026-11", label: "نوفمبر 2026", forecast: 80000, actual: 88000, diff: 8000, pct: 10 }]);
  });
});
