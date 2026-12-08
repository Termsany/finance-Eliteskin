import { describe, expect, it } from "vitest";
import { bestAndWorst, change, goalFor, overdueAges } from "@/lib/partners-report";

const row = (name: string, net: number, profit: number) => ({ name, net, profit, margin: net ? Math.round(profit / net * 100) : null, why: "" }) as never;

describe("partners' report", () => {
  it("compares with the month before and the year before", () => {
    expect(change(120, 100)).toBe(20);
    expect(change(-50, 100)).toBe(-150);
    expect(change(100, 0)).toBeNull();
    expect(change(null, 100)).toBeNull();
  });
  it("picks the most profitable lines and the losing ones, worst first", () => {
    const v = bestAndWorst({ rows: [row("أ", 1000, 400), row("ب", 800, 300), row("ج", 500, 100), row("د", 400, 50), row("هـ", 300, -20), row("و", 200, -90), row("ز", 0, 0)] });
    expect(v.best.map(r => r.name)).toEqual(["أ", "ب", "ج"]);
    expect(v.loss.map(r => r.name)).toEqual(["و", "هـ"]);
  });
  it("ages the overdue money", () => {
    expect(overdueAges([{ unpaid: 100, days: -5 }, { unpaid: 200, days: 10 }, { unpaid: 300, days: 45 }, { unpaid: 400, days: 120 }]))
      .toEqual({ d30: 200, d60: 300, d90: 0, over: 400, total: 900 });
  });
  it("reads the month's goal and the year so far", () => {
    const rows = [
      { m: "2027-01", profit: 10000, sales: 50000, actual_profit: 12000, actual_sales: 55000 },
      { m: "2027-02", profit: 20000, sales: 80000, actual_profit: 15000, actual_sales: 70000 },
      { m: "2027-03", profit: 10000, sales: 50000, actual_profit: null, actual_sales: null },
    ];
    expect(goalFor("2027-02", rows, 40000)).toEqual({ month: { target: 20000, sales_target: 80000, actual: 15000 },
      ytd: { actual: 27000, target: 30000, pct: 68 }, total: 40000, left: 13000 });
    expect(goalFor("2026-12", rows, 40000)).toBeNull();
  });
});
