import { describe, expect, it } from "vitest";
import { assessDeal, cashAmount, dealAlertDue, dealAlerts, dealProfit, dealRuleBreaks, dealTotals, exceptionCompare, type Deal } from "@/lib/deals";
import { dealError } from "@/lib/deals-data";
import { buildActions, type ActionsIn } from "@/lib/today";

const deal = (o: Partial<Deal> = {}): Deal => ({ id: 1, title: "عيادة تجريبية", client_ids: [7], client_name: "عيادة تجريبية", start_date: "2026-10-01", months: 3,
  incentive_kind: "device", incentive_desc: "", incentive_cost: 20000, reward_kind: "none", reward_desc: "", reward_value: 0, reward_paid: false,
  sales_target: 150000, status: "active", notes: "", ...o });
const form = { title: "عيادة تجريبية", client_ids: [7], start_date: "2026-10-01", months: 3, items: [] };

describe("clinic agreement rules", () => {
  it("asks for approval when the الجرو is given for less than 150,000 of sales", () => {
    expect(dealRuleBreaks({ incentive_kind: "device", incentive_device: "jarw", sales_target: 150000 })).toEqual([]);
    expect(dealRuleBreaks({ incentive_kind: "device", incentive_device: "jarw", sales_target: 120000 })).toHaveLength(1);
    expect(dealRuleBreaks({ incentive_kind: "device", incentive_device: "jarw", sales_target: null })).toHaveLength(1);   // units only
    expect(dealRuleBreaks({ incentive_kind: "device", incentive_device: "other", sales_target: 50000 })).toEqual([]);
  });

  it("works a cash incentive out from the share of sales, and asks for approval when the amount is changed", () => {
    expect(cashAmount(15, 200000)).toBe(30000);
    expect(dealRuleBreaks({ incentive_kind: "cash", cash_pct: 15, incentive_cost: 30000, sales_target: 200000 })).toEqual([]);
    expect(dealRuleBreaks({ incentive_kind: "cash", cash_pct: 15, incentive_cost: 35000, sales_target: 200000 })[0]).toContain("30,000");
    expect(dealRuleBreaks({ incentive_kind: "cash", cash_pct: 15, incentive_cost: 25000, sales_target: 200000 })).toHaveLength(1);
  });

  it("refuses to save a rule break without the owner's approval", () => {
    expect(dealError({ ...form, incentive_kind: "device", incentive_device: "jarw", sales_target: 100000 })).toContain("موافقتك الاستثنائية");
    expect(dealError({ ...form, incentive_kind: "device", incentive_device: "jarw", sales_target: 100000, exception_ok: true })).toBeNull();
    expect(dealError({ ...form, incentive_kind: "cash", cash_pct: 12, sales_target: 100000, incentive_cost: 12000 })).toContain("10% أو 15% أو 20%");
    expect(dealError({ ...form, incentive_kind: "cash", cash_pct: 10, sales_target: null, incentive_cost: 0, items: [{ product_id: 1, total_qty: 5 }] })).toContain("التزام قيمة المبيعات");
    expect(dealError({ ...form, incentive_kind: "cash", cash_pct: 10, sales_target: 100000, incentive_cost: 10000 })).toBeNull();
  });

  it("totals the agreements not cancelled: sales, the cost earned and the profit after it", () => {
    const rows = [
      { deal: { status: "active" as const, exception_at: null }, sales: 100000, gross_profit: 40000, cost_now: 20000, achieved: true, phase: "ended" },
      { deal: { status: "closed" as const, exception_at: "2026-10-01" }, sales: 60000, gross_profit: 24000, cost_now: 30000, achieved: false, phase: "ended" },
      { deal: { status: "cancelled" as const, exception_at: null }, sales: 99999, gross_profit: 9999, cost_now: 1, achieved: false, phase: "ended" },
    ];
    expect(dealTotals(rows)).toEqual({ count: 2, sales: 160000, gross: 64000, cost: 50000, profit: 14000 });
    expect(dealProfit(rows[1])).toBe(-6000);
    const c = exceptionCompare(rows);
    expect(c.exception).toMatchObject({ count: 1, profit: -6000, achieved_pct: 0 });
    expect(c.normal).toMatchObject({ count: 1, profit: 20000, achieved_pct: 100, profit_per_deal: 20000 });
  });

  it("shows the agreements' alerts once every 15 days", () => {
    expect(dealAlertDue(null, "2026-12-20")).toBe(true);
    expect(dealAlertDue("2026-12-20", "2026-12-20")).toBe(true);    // all of that day
    expect(dealAlertDue("2026-12-10", "2026-12-20")).toBe(false);
    expect(dealAlertDue("2026-12-05", "2026-12-20")).toBe(true);
  });

  it("warns of an agreement ending within 30 days with its commitment not met", () => {
    const d = deal({ start_date: "2026-10-05" });
    const a = assessDeal(d, [], [{ date: "2026-10-20", product_id: 1, qty: 10, net: 60000 }], {}, "2026-12-20");
    const [alert] = dealAlerts([{ ...a, deal: d }], "2026-12-20");
    expect(alert).toMatchObject({ id: 1, ending: 15, done: 40 });
    const base: ActionsIn = { today: "2026-12-20", month_label: "ديسمبر", overdue: [], ap_week: [], order: null, cash_below: null, below_cost: { lines: 0, loss: 0 },
      deals: [alert], samples: [], vat: null, sync_error: null, cost_coverage: 100 } as unknown as ActionsIn;
    expect(buildActions(base).find(x => x.id === "deal:1")!.title).toContain("تنتهي بعد 15 يوماً");
  });
});

describe("agreement value from the committed products", () => {
  it("prices the quantities at Daftra's selling price and lists the unpriced", async () => {
    const { itemsValue } = await import("@/lib/deals");
    expect(itemsValue([{ product_id: 1, total_qty: 100 }, { product_id: 2, total_qty: 50 }, { product_id: 3, total_qty: 5 }], { 1: 1000, 2: 1000 }))
      .toEqual({ value: 150000, unpriced: [3] });
  });
  it("accepts the jarw without approval once the products reach the floor, and computes the cash share on them", async () => {
    const { ruleBase } = await import("@/lib/deals");
    expect(dealRuleBreaks({ incentive_kind: "device", incentive_device: "jarw", items_value: 150000, sales_target: null })).toEqual([]);
    expect(dealRuleBreaks({ incentive_kind: "device", incentive_device: "jarw", items_value: 149999, sales_target: 200000 })[0]).toContain("قيمة الأصناف بأسعار دفترة");
    expect(dealRuleBreaks({ incentive_kind: "cash", cash_pct: 20, incentive_cost: 30000, items_value: 150000 })).toEqual([]);
    expect(dealRuleBreaks({ incentive_kind: "cash", cash_pct: 20, incentive_cost: 25000, items_value: 150000 })).toHaveLength(1);
    expect(ruleBase({ items_value: null, sales_target: 90000 })).toEqual({ value: 90000, from: "target" });
    const form = { title: "ت", client_ids: [1], start_date: "2026-01-01", months: 6, items: [{ product_id: 1, total_qty: 10 }] };
    expect(dealError({ ...form, incentive_kind: "cash", cash_pct: 10, incentive_cost: 15000, items_value: 150000 })).toBeNull();
  });
});
