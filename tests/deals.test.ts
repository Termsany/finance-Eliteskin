import { describe, expect, it } from "vitest";
import { addMonthsDate, assessDeal, dealWindows, evenPlan, planOf, type Deal, type DealItem, type DealLine } from "@/lib/deals";

const deal = (p: Partial<Deal> = {}): Deal => ({
  id: 1, title: "أهالينا", client_ids: [7], client_name: "عيادات أهالينا", start_date: "2026-01-15", months: 3,
  incentive_kind: "device", incentive_desc: "GROW", incentive_cost: 10000, reward_kind: "credit_note", reward_desc: "", reward_value: 28000, reward_paid: false,
  sales_target: null, status: "active", notes: "", ...p,
});
const items: DealItem[] = [
  { product_id: 1, product_name: "ARCHE", total_qty: 200, plan: [] },
  { product_id: 2, product_name: "DERMOMINE", total_qty: 50, plan: [] },
];
const line = (date: string, product_id: number, qty: number, net: number): DealLine => ({ date, product_id, qty, net });
const costs = { 1: 100, 2: 200 };

describe("clinic agreements", () => {
  it("spreads the commitment like the agreement (remainder to the first months)", () => {
    expect(evenPlan(200, 3)).toEqual([67, 67, 66]);
    expect(evenPlan(50, 3)).toEqual([17, 17, 16]);
    expect(planOf({ total_qty: 50, plan: [10, 20, 20] }, 3)).toEqual([10, 20, 20]);
    expect(planOf({ total_qty: 50, plan: [10, 20] }, 3)).toEqual([17, 17, 16]);
  });

  it("counts months from the start date, keeping month ends valid", () => {
    expect(addMonthsDate("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsDate("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonthsDate("2026-03-15", -3)).toBe("2025-12-15");
    const w = dealWindows("2026-01-15", 3);
    expect(w.map(x => [x.from, x.last])).toEqual([["2026-01-15", "2026-02-14"], ["2026-02-15", "2026-03-14"], ["2026-03-15", "2026-04-14"]]);
  });

  it("puts each invoice in its month and compares with the plan", () => {
    const lines = [line("2026-01-20", 1, 70, 7000), line("2026-02-14", 1, 10, 1000), line("2026-02-20", 2, 17, 3400), line("2026-01-10", 1, 999, 1)];
    const a = assessDeal(deal(), items, lines, costs, "2026-02-25");
    expect(a.phase).toBe("running");
    expect(a.current).toBe(1);
    expect(a.products[0].actual).toEqual([80, 0, 0]);          // the 14 Feb invoice belongs to month 1; the 10 Jan one is before the agreement
    expect(a.products[1].actual).toEqual([0, 17, 0]);
    expect(a.products[0].done).toBe(80);
    expect(a.sales).toBe(11400);
    expect(a.state).toBe("behind");                             // DERMOMINE: 17 bought against ~17 + part of 17 expected
    expect(a.products[0].per_month_needed).toBe(60);            // 120 left over months 2 and 3
  });

  it("is achieved once every product reaches its total, and the reward becomes due", () => {
    const lines = [line("2026-01-20", 1, 200, 20000), line("2026-02-01", 2, 50, 10000)];
    const a = assessDeal(deal(), items, lines, costs, "2026-02-05");
    expect(a.achieved).toBe(true);
    expect(a.state).toBe("achieved");
    expect(a.reward_due).toBe(true);
    expect(a.cost_now).toBe(38000);
    expect(assessDeal(deal({ reward_paid: true }), items, lines, costs, "2026-02-05").reward_due).toBe(false);
  });

  it("is missed when the period ends short, and measures the gain against the months before", () => {
    const lines = [
      line("2025-11-01", 1, 10, 1000), line("2025-12-01", 1, 20, 2000),   // before: 3,000 over 3 months → 1,000 a month
      line("2026-01-20", 1, 60, 6000), line("2026-03-20", 2, 10, 4000),
    ];
    const a = assessDeal(deal(), items, lines, costs, "2026-05-01");
    expect(a.phase).toBe("ended");
    expect(a.state).toBe("missed");
    expect(a.baseline_monthly).toBe(1000);
    expect(a.uplift).toBe(7000);                                 // 10,000 sold against 3 × 1,000
    expect(a.gross_profit).toBe(10000 - 60 * 100 - 10 * 200);
    expect(a.products[0].baseline_monthly).toBe(10);
    expect(a.reward_due).toBe(false);
    expect(a.cost_max).toBe(38000);
  });

  it("follows a commitment in riyals and an agreement that has not started", () => {
    const a = assessDeal(deal({ sales_target: 30000 }), [], [line("2026-01-20", 1, 1, 30000)], costs, "2026-01-25");
    expect(a.achieved).toBe(true);
    expect(a.sales_pct).toBe(100);
    expect(assessDeal(deal(), items, [], costs, "2026-01-01").state).toBe("upcoming");
    expect(assessDeal(deal({ status: "cancelled" }), items, [], costs, "2026-02-01").state).toBe("cancelled");
  });
});
