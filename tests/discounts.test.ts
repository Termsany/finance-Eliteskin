import { describe, expect, it } from "vitest";
import { discounts, limitOf, limitsText, refList, type DiscIn, type PriceRow } from "@/lib/discounts";
import type { ProfitLine } from "@/lib/finance";
import { buildActions } from "@/lib/today";

const P: PriceRow[] = [
  { key: "p1", name: "صنف 1", list_price: 100, list_suggested: 110, floor_price: 80 },
  { key: "p2", name: "صنف 2", list_price: 0, list_suggested: 50, floor_price: 45 },
  { key: "p3", name: "صنف 3", list_price: 0, list_suggested: null, floor_price: null },
];
const line = (client_id: number, key: string, qty: number, net: number, date = "2026-05-10", inv = 1): ProfitLine =>
  ({ inv, date, client_id, client: `عميل ${client_id}`, key, product_id: Number(key.slice(1)), item: key, net, cogs: null, qty });
const base = (lines: ProfitLine[], over: Partial<DiscIn> = {}): DiscIn => ({ from: "2026-05-01", to: "2026-06-30", lines, pricing: P, prefs: { p1: { disc: 10 } }, owners: { p1: "مندوب أ" }, ...over });

describe("discounts", () => {
  it("measures against Daftra's list price, else the app's, and the typed limit else the floor", () => {
    expect(refList(P[0])).toEqual({ list: 100, source: "daftra" });
    expect(refList(P[1])).toEqual({ list: 50, source: "app" });
    expect(refList(P[2])).toBeNull();
    expect(limitOf(P[0], { disc: 10 }, 100)).toEqual({ pct: 10, typed: true });
    expect(limitOf(P[1], undefined, 50)).toEqual({ pct: 10, typed: false });
  });

  it("sums discounts by customer, rep and product, and flags lines past the limit", () => {
    // 10 units at 92 (8% off, within 10%), 5 units at 80 (20% off: a breach), and a line above list price (no discount)
    const d = discounts(base([line(1, "p1", 10, 920), line(2, "p1", 5, 400, "2026-06-02", 2), line(2, "p2", 4, 200), line(3, "p1", 1, 105), line(4, "p3", 2, 10)]));
    expect(d.total).toMatchObject({ discount: 180, list_value: 1800, pct: 10 });
    expect(d.total.monthly).toBe(90);
    expect(d.customers.map(c => [c.name, c.discount])).toEqual([["عميل 2", 100], ["عميل 1", 80]]);
    expect(d.reps).toEqual([{ rep: "مندوب أ", list_value: 1600, net: 1425, discount: 180, pct: 11.3 }]);
    expect(d.breaches).toHaveLength(1);
    expect(d.breaches[0]).toMatchObject({ client: "عميل 2", pct: 20, limit: 10, cost: 50, rep: "مندوب أ" });
    expect(d.sources).toEqual({ no_list: 1, app_list: 1 });
    expect(d.months.map(m => m.m)).toEqual(["2026-05", "2026-06"]);
  });

  it("gives back the discount of a returned discounted sale", () => {
    const d = discounts(base([line(1, "p1", 10, 900), line(1, "p1", -2, -180)]));
    expect(d.total.discount).toBe(80);
  });

  it("suggests a limit by how the customer pays, and none to a losing customer", () => {
    const lines = [line(1, "p1", 10, 900), line(2, "p1", 10, 900), line(3, "p1", 10, 900)];
    const d = discounts(base(lines, { ratings: { c1: "ممتاز", c2: "متأخر", c3: "ممتاز" }, levels: { c3: "loss" } }));
    const by = Object.fromEntries(d.customers.map(c => [c.key, c]));
    expect([by.c1.suggested, by.c2.suggested, by.c3.suggested]).toEqual([10, 5, 0]);
    expect([by.c1.excess, by.c2.excess, by.c3.excess]).toEqual([0, 50, 100]);
    expect(d.excess_total).toBe(150);
    const t = limitsText(d, lines, { p1: "مندوب أ" });
    expect(t).toContain("◆ مندوب أ");
    expect(t).toContain("عميل 2: حتى 5% (خصمه الحالي 10%)");
  });
});

describe("today: discounts past the limit", () => {
  it("adds one alert for the month", () => {
    const a = buildActions({
      today: "2026-06-15", month_label: "يونيو", overdue: [], ap_week: [], order: null, cash_below: null, below_cost: { lines: 0, loss: 0 }, deals: [], samples: [], vat: null,
      sync_error: null, cost_coverage: 100, goal: { missing: false, target: 0, expected: 0, actual: 0, day: 0 }, season: null, short: [],
      discounts: { count: 3, cost: 450, items: ["صنف 1", "صنف 2"] },
    } as Parameters<typeof buildActions>[0]).find(x => x.id.startsWith("disc:"));
    expect(a).toMatchObject({ title: "خصومات هذا الشهر تجاوزت حد الصنف: 450 ر.س", amount: 450, tab: "products" });
  });
});
