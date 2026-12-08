import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { computeFinance, type Doc, type Input, type Product } from "@/lib/finance";
import { ladder, maxDiscount, neededMargin, unitProfit } from "@/lib/pricing";
import { buildOrder, classify, DEFAULT_CFG, growthFactor, movement, planAdditions, planMonths, productPlan, received, seasonWeight, type SupplyRow } from "@/lib/supply";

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
    expect(by("قديم برصيد")).toMatchObject({ legacy: true, status: "legacy" });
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

const days = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };
const flat = { ...DEFAULT_CFG, cover: 1, lead: 10 };

describe("the purchase plan", () => {
  it("orders the lead time before the stock runs out, for the cover months after it arrives", () => {
    // one unit a day: 20 units last to 20 Jan; ordered 10 days earlier, it arrives as the stock ends and covers 30 days
    const p = productPlan(20, m => days(m), { today: "2027-01-01", lead: 10, cover: 1, pack: 1, unit: 5 });
    expect(p).toMatchObject({ run_out: "2027-01-21", order_by: "2027-01-11" });
    expect(p.orders[0]).toMatchObject({ day: "2027-01-11", arrive: "2027-01-21", qty: 30, total: 150, short_days: 0 });
    expect(p.orders[1]).toMatchObject({ day: "2027-02-10", arrive: "2027-02-20" });
    expect(p.orders.every(o => o.day < "2028-01-01")).toBe(true);
    // with nothing in stock the first order goes today and the days until it arrives are short
    expect(productPlan(0, m => days(m), { today: "2027-01-01", lead: 10, cover: 1, pack: 12, unit: 5 }).orders[0]).toMatchObject({ day: "2027-01-01", qty: 36, short_days: 10 });
  });
  it("buys more ahead of a season, by its own months", () => {
    const busy = (m: string) => m === "2027-02" ? 2 : 1;
    const o = buildOrder([row({ stock: 0, monthly_pace: 31 })], { cfg: flat, today: "2027-01-01", factor: busy, deals: {}, samples: {} });
    const [jan, feb] = planMonths(o.lines, ["2027-01", "2027-02"]);
    // the order that arrives on 11 Jan covers 30 days into February: 21 January days + 9 February ones at double pace
    expect(jan.items[0]).toMatchObject({ qty: Math.ceil(21 + 9 * 62 / 28) });
    expect(jan.total).toBeGreaterThan(feb.items[0].total / 2);
    expect(o.lines[0].demand).toBe(62);                // next month's demand: February, twice the pace
  });
  it("takes this month's order from the plan, with clinic commitments by month, samples and the supplier's lead time", () => {
    const cfg = { ...DEFAULT_CFG, cover: 2, lead: 30, supplier_lead: { "مورد أ": 45 }, prefs: { p1: { pack: 12 } } };
    const o = buildOrder([row({ stock: 5, monthly_pace: 2 })], { cfg, today: "2026-12-04", factor: () => 1, deals: { 1: { "2027-01": 20 } }, samples: { 1: 3 } });
    const l = o.lines[0];
    expect(l.demand).toBe(23);                         // January: the clinics' 20 above the pace of 2, + 3 samples
    expect(l.deal_qty).toBe(20);
    expect(l.qty).toBe(l.plan.filter(x => x.m === "2026-12").reduce((t, x) => t + x.qty, 0));
    expect(l.qty).toBeGreaterThan(0); expect(l.qty % 12).toBe(0);
    expect(l.plan[0]).toMatchObject({ day: "2026-12-04" });   // 45 days of lead: the stock runs out before an order could arrive
    expect(o.suppliers[0]).toMatchObject({ supplier: "مورد أ", total: l.qty * 60 });
  });
  it("never reorders old or dead products, and skips samples when they don't come from this stock", () => {
    const o = buildOrder([row({ legacy: true, stock: 3 }), row({ key: "p2", product_id: 2, stock: 9, monthly_pace: 0, first_move: "2026-08-01" })],
      { cfg: { ...DEFAULT_CFG, samples: false }, today: "2026-12-04", factor: () => 1, deals: {}, samples: { 1: 5 } });
    expect(o.lines.map(l => [l.move, l.qty, l.plan.length])).toEqual([["legacy", 0, 0], ["dead", 0, 0]]);
    expect(o.count).toBe(0);
  });
  it("weighs a month by its seasons and puts the plan in place of the forecast's goods", () => {
    expect(seasonWeight({ ramadan: 0.5, adha: 0, yearend: 0 }, { ramadan: 0.6, adha: 0.2, yearend: 0 })).toBe(1.3);
    expect(seasonWeight({ ramadan: 1 }, { ramadan: -2 })).toBe(0.1);
    expect(planAdditions(["2027-01", "2027-02"], { "2027-02": 50000 }, { "2027-01": 10000, "2027-02": 30000 })).toEqual({ "2027-01": 0, "2027-02": 20000 });
  });
  it("classifies products and their movement", () => {
    expect(classify([{ key: "a", gross_since: 800 }, { key: "b", gross_since: 150 }, { key: "c", gross_since: 50 }, { key: "d", gross_since: -5 }])).toEqual({ a: "A", b: "B", c: "C", d: "C" });
    expect(movement(row({ first_move: "2026-11-20" }), "2026-12-04")).toBe("new");
    expect(movement(row({ stock: 100 }), "2026-12-04")).toBe("slow");
    expect(movement(row({ stock: 4, last_sale: "2026-09-01" }), "2026-12-04")).toBe("dead");
  });
  it("takes a month's sales from the cash forecast, within limits", () => {
    expect(growthFactor(120000, 100000)).toBe(1.2);
    expect(growthFactor(500000, 100000)).toBe(2);
    expect(growthFactor(null, 100000)).toBe(1);
  });
  it("follows the approved order against the purchases", () => {
    expect(received([{ key: "p1", qty: 10 }], { p1: 4 })[0]).toMatchObject({ got: 4, left: 6, done: false });
  });
});
