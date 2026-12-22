import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { allocateLanded, computeFinance, costBasis, toRiyals, type Credit, type Doc, type Input, type Product } from "@/lib/finance";
import { NO_DOC } from "@/lib/fin-books";

// A foreign-currency document with no exchange rate (not SAR, not USD, no rate from Daftra or the owner) is left out of every
// riyal figure — purchases, cost, stock value, receivables, payables and the advisor's baseline — until a rate is entered.
// Synthetic data only.
const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-09-10", due_days: 30, party_id: 1, party: "عميل", city: "", branch: "", payment_status: 2, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const product = (o: Partial<Product> = {}): Product => ({ id: 15, name: "صنف أ", code: "", list_price: 300, buy_price: 0, average_cost: 0, min_price: null, stock: 90, active: true, ...o });
const base = (o: Partial<Input> = {}): Input => ({ sales: [], purchases: [], products: [product()], payments: [], entries: [], accounts: [{ id: 4, code: "5101", name: "شحن مشتريات" }],
  overrides: {}, fixed: [], settings: { target_gross_margin: 45, target_net_margin: 15 }, today: "2026-09-30", ...o });
const L = (quantity: number, net: number) => ({ product_id: 15, item: "صنف أ", quantity, net, tax: 0 });
// buy 100 units for 1000 EUR (unpaid), sell 10 units for 2000 riyals
const eur = doc({ id: 9, date: "2026-09-02", party_id: 3, party: "مورد أوروبي", currency: "EUR", payment_status: 0, net: 1000, total: 1000, unpaid: 1000, lines: [L(100, 1000)] });
const sale = doc({ id: 20, date: "2026-09-10", net: 2000, total: 2000, lines: [L(10, 2000)] });
const run = (o: Partial<Input>) => computeFinance(base(o), "2026-09-01", "2026-09-30");
const line = { product_id: 15, item: "", quantity: 1, net: 0, tax: 0 };

describe("a foreign purchase with no exchange rate", () => {
  it("with a rate: cost of sales 420, payables 4200, stock value 3780", () => {
    const f = run({ purchases: toRiyals([eur], { EUR: 4.2 }), sales: [sale] });
    expect(f.kpi).toMatchObject({ purchases: 4200, cogs: 420, ap: 4200 });
    expect(f.pricing[0]).toMatchObject({ avg_cost: 42, stock_value: 3780 });
    expect(f.fx.missing).toEqual([]);
  });
  it("without a rate: its foreign figures are never read as riyals — cost unknown, not in payables or stock value, and flagged", () => {
    const f = run({ purchases: toRiyals([eur], {}), sales: [sale] });
    expect(f.kpi).toMatchObject({ purchases: 0, cogs: 0, cost_coverage: 0, ap: 0 });
    expect(f.salesByProduct[0]).toMatchObject({ cogs: 0, cost_known: false });
    expect(f.pricing[0]).toMatchObject({ avg_cost: null, stock_value: null, last_cost: null, stock: 90 });
    expect(f.ap.open).toEqual([]);
    expect(f.fx.missing).toEqual([{ currency: "EUR", n: 1 }]);   // what the «needs an exchange rate» alert is drawn from
  });
  it("without a rate the units stay on hand at the cost already known: the product card, or the earlier riyal purchases", () => {
    const card = run({ purchases: toRiyals([eur], {}), sales: [sale], products: [product({ average_cost: 40 })] });
    expect(card.kpi.cogs).toBe(400); expect(card.pricing[0]).toMatchObject({ avg_cost: 40, stock_value: 3600 });
    const sar = doc({ id: 8, date: "2026-09-01", party_id: 4, party: "مورد محلي", net: 1500, total: 1500, lines: [L(50, 1500)] });
    const mixed = run({ purchases: toRiyals([sar, eur], {}), sales: [sale], products: [product({ stock: 140 })] });
    expect(mixed.kpi).toMatchObject({ purchases: 1500, cogs: 300 });
    expect(mixed.pricing[0]).toMatchObject({ avg_cost: 30, last_cost: 30, stock_value: 4200 });
    expect(mixed.pricing[0].stock_value).toBeGreaterThan(0);
  });
  it("the moving average and the landed-cost spread skip it wherever they are used", () => {
    const [p] = toRiyals([eur], {});
    const cb = costBasis([p], [product()], "2026-12-31");
    expect(cb.cost(line)).toBeNull(); expect(cb.byKey.get("p15")).toBeUndefined();
    // freight paid that month has no riyal purchase to go to: it stays a cost of the month instead of vanishing into a document left out
    const freight = { id: 1, kind: "expense" as const, date: "2026-09-05", amount: 200, tax: 0, account_id: 4, vendor: "", note: "شحن" };
    expect(allocateLanded(base({ purchases: [p], entries: [freight] })).used.size).toBe(0);
    expect(run({ purchases: [p], sales: [sale], entries: [freight] }).kpi.cogs).toBe(200);
  });
  it("a supplier whose balance comes from its own account in Daftra keeps that balance", () => {
    const f = run({ purchases: toRiyals([eur], {}), sales: [sale], ledger: [{ kind: "supplier", entity_id: 3, name: "مورد أوروبي", net: -4200 }] });
    expect(f.kpi.ap).toBe(4200);
    expect(f.ap.open).toMatchObject([{ no: NO_DOC, unpaid: 4200 }]);
  });
});

describe("a foreign sales invoice with no exchange rate", () => {
  const local = doc({ id: 21, date: "2026-09-12", payment_status: 0, net: 500, total: 500, unpaid: 500, lines: [L(2, 500)] });
  const gbp = doc({ id: 22, date: "2026-09-15", party_id: 2, party: "عميل خارجي", currency: "GBP", payment_status: 0, net: 1000, total: 1000, unpaid: 1000, lines: [L(5, 1000)] });
  it("is left out of receivables like it is left out of sales, and comes back once a rate is entered", () => {
    const f = run({ sales: toRiyals([local, gbp], {}) });
    expect(f.kpi).toMatchObject({ sales: 500, ar: 500 });
    expect(f.ar.parties.map(p => p.name)).toEqual(["عميل"]);
    expect(f.fx.missing).toEqual([{ currency: "GBP", n: 1 }]);
    expect(f.pricing[0].gross_since).toBe(500);   // its foreign net is not added to the product's riyal profit either
    const g = run({ sales: toRiyals([local, gbp], { GBP: 5 }) });
    expect(g.kpi).toMatchObject({ sales: 5500, ar: 5500 });
  });
  it("a customer whose balance comes from its own account in Daftra keeps that balance", () => {
    const f = run({ sales: toRiyals([gbp], {}), ledger: [{ kind: "client", entity_id: 2, name: "عميل خارجي", net: 5000 }] });
    expect(f.kpi.ar).toBe(5000);
  });
});

describe("the advisor's baseline (monthly averages)", () => {
  const s = { target_gross_margin: 45, target_net_margin: 15, books_start: "2026-09-01" };
  const gbp = doc({ id: 22, date: "2026-09-15", party_id: 2, party: "عميل خارجي", currency: "GBP", net: 1000, total: 1000, lines: [L(5, 1000)] });
  const badCredit: Credit = { id: 50, date: "2026-09-20", party_id: 1, party: "عميل", orig_id: null, net: 300, tax: 0, total: 300, lines: [L(1, 300)], currency: "EUR", fx: null };
  it("leaves out the same documents as the period's figures", () => {
    const inp = base({ purchases: toRiyals([eur], {}), sales: toRiyals([sale, gbp], {}), credits: { sale: [badCredit], purchase: [] }, settings: s, today: "2026-10-15" });
    const f = computeFinance(inp, "2026-09-01", "2026-09-30");
    expect(f.kpi).toMatchObject({ sales: 2000, cogs: 0 });
    expect(f.baseline).toMatchObject({ months: ["2026-09"], sales: 2000, cogs: 0 });
  });
  it("matches the period's figures once the rates are entered", () => {
    const rates = { EUR: 4.2, GBP: 5 };
    const inp = base({ purchases: toRiyals([eur], rates), sales: toRiyals([sale, gbp], rates), settings: s, today: "2026-10-15" });
    const f = computeFinance(inp, "2026-09-01", "2026-09-30");
    expect(f.kpi).toMatchObject({ sales: 7000, cogs: 630 });
    expect(f.baseline).toMatchObject({ sales: 7000, cogs: 630 });
  });
});
