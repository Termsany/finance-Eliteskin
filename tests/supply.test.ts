import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { computeFinance, type Doc, type Input, type Product } from "@/lib/finance";
import { ladder, maxDiscount, neededMargin, unitProfit } from "@/lib/pricing";
import { buildOrder, cashEffect, classify, DEFAULT_CFG, growthFactor, movement, received, type SupplyRow } from "@/lib/supply";

describe("one pricing formula", () => {
  it("builds the price ladder from the cost", () => {
    // 20% expenses share, targets 45% gross / 15% net → needed = max(45%, 35%) = 45%
    const L = ladder(100, 0.2, { gross: 45, net: 15 });
    expect(L).toMatchObject({ landed: 100, breakeven: 125, floor: 181.82, target: 181.82, list: 185 });
    // shipping 10%, commission 5%, 10% discount buffer
    const M = ladder(100, 0.2, { gross: 45, net: 15 }, { extra: 10, comm: 5, disc: 10 });
    expect(M.landed).toBe(110);
    expect(M.breakeven).toBe(146.67);              // 110 ÷ (1 − 0.25)
    expect(M.target).toBe(220);                    // 110 ÷ (1 − 0.5)
    expect(M.list).toBe(245);                      // 220 ÷ 0.9 = 244.4 → 245
  });
  it("caps the needed margin when the expenses share is huge", () => {
    expect(neededMargin(0.6, { gross: 45, net: 15 })).toMatchObject({ needed: 0.7, capped: true });
    expect(maxDiscount(200, 150)).toBe(25);
    expect(unitProfit(200, 100, 0.2)).toBe(60);
  });
});

const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-11-10", due_days: 30, party_id: 1, party: "عميل", city: "", branch: "", payment_status: 2, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const prod = (id: number, name: string, stock: number): Product => ({ id, name, code: "", list_price: 0, buy_price: 0, average_cost: 50, min_price: null, stock, active: true });
const inp = (o: Partial<Input> = {}): Input => ({
  sales: [], purchases: [], payments: [], entries: [], accounts: [], overrides: {}, fixed: [], today: "2026-12-04",
  products: [prod(1, "جديد", 4), prod(2, "قديم برصيد", 7), prod(3, "قديم نفد", 0)],
  settings: { target_gross_margin: 45, target_net_margin: 15, products_start: "2026-11-01" }, ...o,
});

describe("products start date", () => {
  const sales = [
    doc({ id: 1, date: "2026-11-05", net: 1000, total: 1000, lines: [{ product_id: 1, item: "جديد", quantity: 10, net: 1000, tax: 0 }] }),
    doc({ id: 2, date: "2026-11-25", net: 1000, total: 1000, lines: [{ product_id: 1, item: "جديد", quantity: 10, net: 1000, tax: 0 }] }),
    doc({ id: 3, date: "2026-09-15", net: 500, total: 500, lines: [{ product_id: 2, item: "قديم برصيد", quantity: 5, net: 500, tax: 0 }, { product_id: 3, item: "قديم نفد", quantity: 5, net: 500, tax: 0 }] }),
  ];
  const f = computeFinance(inp({ sales }), "2026-09-01", "2026-12-04");
  const by = (n: string) => f.pricing.find(p => p.name === n);

  it("keeps an old product only while it has stock, marked old and never reordered", () => {
    expect(by("قديم نفد")).toBeUndefined();
    expect(by("قديم برصيد")).toMatchObject({ legacy: true, status: "legacy", reorder_qty: 0 });
    expect(f.stock_alerts.some(s => s.name === "قديم برصيد")).toBe(false);
  });
  it("measures the selling pace from the products start date only", () => {
    // 20 units over 1 Nov – 4 Dec (34 days) → 17.6 a month
    expect(f.pricing_basis).toMatchObject({ pace_from: "2026-11-01", pace_days: 34 });
    expect(by("جديد")!.monthly_pace).toBe(17.6);
    expect(by("جديد")).toMatchObject({ legacy: false, first_move: "2026-11-05", qty_since: 20 });
  });
});

const row = (o: Partial<SupplyRow>): SupplyRow => ({ key: "p1", product_id: 1, name: "صنف", stock: 0, legacy: false, monthly_pace: 10, pace_days: 34,
  avg_cost: 50, last_cost: 60, last_supplier: "مورد أ", gross_since: 1000, first_move: "2026-09-01", last_sale: "2026-12-01", ...o });

describe("the month's order", () => {
  it("orders demand × (cover + lead) − stock, with growth, clinic commitments, samples and the pack size", () => {
    const cfg = { ...DEFAULT_CFG, cover: 2, lead: 30, prefs: { p1: { pack: 12 } } };
    const o = buildOrder([row({ stock: 5 })], { cfg, growth: 1.2, deals: { 1: 8 }, samples: { 1: 3 }, today: "2026-12-04" });
    const l = o.lines[0];
    expect(l.demand).toBe(15);                         // max(10 × 1.2, 8) + 3 samples
    expect(l.need).toBe(45);                           // 15 × (2 + 1)
    expect(l.qty).toBe(48);                            // 45 − 5 = 40 → packs of 12
    expect(l.total).toBe(2880);                        // at the last purchase price
    expect(o.suppliers[0]).toMatchObject({ supplier: "مورد أ", total: 2880 });
    // clinic commitments above the pace take over; the supplier's own lead time wins over the default
    const p = buildOrder([row({ monthly_pace: 2 })], { cfg: { ...DEFAULT_CFG, supplier_lead: { "مورد أ": 0 } }, growth: 1, deals: { 1: 6 }, samples: {}, today: "2026-12-04" });
    expect(p.lines[0]).toMatchObject({ demand: 6, qty: 12 });
  });
  it("never reorders old or dead products, and skips samples when they don't come from this stock", () => {
    const o = buildOrder([row({ legacy: true, stock: 3 }), row({ key: "p2", product_id: 2, stock: 9, monthly_pace: 0, first_move: "2026-08-01" })],
      { cfg: { ...DEFAULT_CFG, samples: false }, growth: 1, deals: {}, samples: { 1: 5 }, today: "2026-12-04" });
    expect(o.lines.map(l => [l.move, l.qty])).toEqual([["legacy", 0], ["dead", 0]]);
    expect(o.count).toBe(0);
  });
  it("classifies products and their movement", () => {
    expect(classify([{ key: "a", gross_since: 800 }, { key: "b", gross_since: 150 }, { key: "c", gross_since: 50 }, { key: "d", gross_since: -5 }])).toEqual({ a: "A", b: "B", c: "C", d: "C" });
    expect(movement(row({ first_move: "2026-11-20" }), "2026-12-04")).toBe("new");
    expect(movement(row({ stock: 100 }), "2026-12-04")).toBe("slow");
    expect(movement(row({ stock: 4, last_sale: "2026-09-01" }), "2026-12-04")).toBe("dead");
  });
  it("takes growth from the cash forecast, within limits", () => {
    expect(growthFactor(120000, 100000)).toBe(1.2);
    expect(growthFactor(500000, 100000)).toBe(2);
    expect(growthFactor(null, 100000)).toBe(1);
  });
  it("counts only the order beyond the goods the cash forecast already expects", () => {
    expect(cashEffect(50000, { label: "يناير 2027", goods: 30000, balance: 70000 }, 60000)).toMatchObject({ extra: 20000, after: 50000, ok: false });
    expect(received([{ key: "p1", qty: 10 }], { p1: 4 })[0]).toMatchObject({ got: 4, left: 6, done: false });
  });
});
