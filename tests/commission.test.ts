import { describe, expect, it } from "vitest";
import { cleanSettings, cleanTiers, commissions, effectiveRates, periodOf, repSales, tierAt } from "@/lib/commission";
import { buildActions, type ActionsIn } from "@/lib/today";

const TIERS = [{ from: 100, rate: 2 }, { from: 80, rate: 1 }];

describe("tiers", () => {
  it("sorts, drops bad rows and duplicates", () => {
    expect(cleanTiers([...TIERS, { from: -1, rate: 1 }, { from: 90, rate: 99 }, { from: 80, rate: 3 }, "x"])).toEqual([{ from: 80, rate: 1 }, { from: 100, rate: 2 }]);
    expect(cleanSettings({ tiers: TIERS, reps: { " أ ": [{ from: 50, rate: 1 }], ب: [] }, basis: "collected", period: "weird" }))
      .toEqual({ tiers: [{ from: 80, rate: 1 }, { from: 100, rate: 2 }], reps: { أ: [{ from: 50, rate: 1 }] }, basis: "collected", period: "month" });
  });
  it("finds the tier reached and the next", () => {
    const t = cleanTiers(TIERS);
    expect(tierAt(t, 79)).toEqual({ tier: null, next: t[0] });
    expect(tierAt(t, 95)).toEqual({ tier: t[0], next: t[1] });
    expect(tierAt(t, 130)).toEqual({ tier: t[1], next: null });
    expect(tierAt(t, null).tier).toBeNull();
  });
  it("groups months into fiscal quarters", () => {
    expect(periodOf("2027-02", "month", 1)).toEqual({ key: "2027-02", months: ["2027-02"] });
    expect(periodOf("2027-02", "quarter", 1).months).toEqual(["2027-01", "2027-02", "2027-03"]);
    expect(periodOf("2027-02", "quarter", 7).months).toEqual(["2027-01", "2027-02", "2027-03"]);
    expect(periodOf("2026-12", "quarter", 11).months).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
});

describe("rep sales", () => {
  const lines = [{ inv: 1, date: "2027-01-05", key: "p1", net: 1000 }, { inv: 1, date: "2027-01-05", key: "p2", net: 500 }, { inv: 1, date: "2027-01-20", key: "p1", net: -200 }, { inv: 2, date: "2027-01-07", key: "p9", net: 300 }];
  const owners = { p1: "أ", p2: "ب" };
  it("invoiced: by the product's owner, returns netted", () => {
    expect(repSales(lines, owners, "invoiced")).toEqual({ "2027-01": { أ: 800, ب: 500 } });
  });
  it("collected: each payment shared by the rep's part of the invoice", () => {
    // invoice 1 asks 1500 with VAT 1725; a payment of 862.5 is half of it
    expect(repSales(lines, owners, "collected", [{ invoice_id: 1, date: "2027-02-10", amount: 862.5 }], { 1: 1725 })).toEqual({ "2027-02": { أ: 400, ب: 250 } });
  });
});

describe("commissions", () => {
  const settings = cleanSettings({ tiers: TIERS, reps: { ب: [{ from: 50, rate: 5 }] } });
  const targets = { "2027-01": { أ: 10000, ب: 10000, ج: 5000 }, "2027-02": { أ: 10000 } };
  const sales = { "2027-01": { أ: 9000, ب: 6000, ج: 3000, د: 2000 }, "2027-02": { أ: 4000 } };
  const run = (period: "month" | "quarter") => commissions({ months: ["2027-01", "2027-02"], today: "2027-02-20", fy: 1, settings: { ...settings, period }, targets, sales });
  it("pays the reached tier on all the period's sales", () => {
    const [jan, feb] = run("month");
    expect(jan.state).toBe("closed"); expect(feb.state).toBe("current");
    const row = (rep: string) => jan.rows.find(r => r.rep === rep)!;
    expect(row("أ")).toMatchObject({ pct: 90, commission: 90, tier: { from: 80, rate: 1 }, next: { from: 100, need: 1000, commission: 200 } });
    expect(row("ب")).toMatchObject({ pct: 60, commission: 300 });            // his own tiers
    expect(row("ج")).toMatchObject({ pct: 60, commission: 0, next: { from: 80, need: 1000 } });
    expect(row("د")).toMatchObject({ target: 0, pct: null, commission: 0, next: null });
    expect(jan.commission).toBe(390);
  });
  it("adds the quarter's months before the tier", () => {
    const [q] = run("quarter");
    expect(q.months).toEqual(["2027-01", "2027-02", "2027-03"]);
    expect(q.state).toBe("current");
    expect(q.rows.find(r => r.rep === "أ")).toMatchObject({ target: 20000, sales: 13000, pct: 65, commission: 0 });
  });
  it("gives each product its rep's effective rate", () => {
    expect(effectiveRates(run("month").slice(0, 1), { p1: "أ", p2: "ب", p3: "ج", p4: "ه" })).toEqual({ reps: { أ: 1, ب: 5, ج: 0, د: 0 }, products: { p1: 1, p2: 5 } });
  });
});

describe("commission alerts", () => {
  const base: ActionsIn = { today: "2027-02-22", month_label: "فبراير", overdue: [], ap_week: [], order: null, cash_below: null, below_cost: { lines: 0, loss: 0 }, deals: [], samples: [], vat: null, sync_error: null, cost_coverage: 1 };
  it("names reps near the next tier and the commissions due", () => {
    const a = buildActions({ ...base, commission: { period: "2027-02", days_left: 7, near: [{ rep: "أ", need: 1000, rate: 2 }], due: { key: "2027-01", label: "يناير 2027", amount: 390, reps: 2 } } });
    expect(a.find(x => x.id === "comm:near:2027-02")?.title).toContain("أ قريب من شريحة 2%");
    expect(a.find(x => x.id === "comm:due:2027-01")).toMatchObject({ amount: 390, tab: "commissions" });
    expect(buildActions({ ...base, commission: { period: "2027-02", days_left: 7, near: [], due: null } }).some(x => x.id.startsWith("comm:"))).toBe(false);
  });
});
