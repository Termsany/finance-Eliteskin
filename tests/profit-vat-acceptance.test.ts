import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { computeFinance, type Credit, type Doc, type Input } from "@/lib/finance";

/** Acceptance cases for profit and VAT (item 6). Synthetic figures; not an accounting or tax approval. */
const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-09-10", due_days: 30, party_id: 1, party: "عميل", city: "", branch: "", payment_status: 2, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const credit = (o: Partial<Credit>): Credit => ({ id: 70, date: "2026-09-25", party_id: 1, party: "عميل", orig_id: 1, net: 0, tax: 0, total: 0, lines: [], ...o });
const item = (net: number, tax: number, quantity = 1) => ({ product_id: 9, item: "منتج", quantity, net, tax });
const base = (o: Partial<Input> = {}): Input => ({ sales: [], purchases: [], products: [{ id: 9, name: "منتج", code: "", list_price: 0, buy_price: 0, average_cost: 0, min_price: null, stock: 0, active: true }],
  payments: [], entries: [], accounts: [{ id: 1, code: "5201", name: "إيجار" }, { id: 4, code: "5101", name: "شحن مشتريات" }], overrides: {}, fixed: [],
  settings: { target_gross_margin: 40, target_net_margin: 10 }, today: "2026-10-31", ...o });
const purchase = doc({ id: 100, date: "2026-09-02", party_id: 50, party: "مورد", net: 400, tax: 60, total: 460, lines: [item(400, 60)] });
const sale = doc({ id: 1, date: "2026-09-10", net: 1000, tax: 150, total: 1150, lines: [item(1000, 150)] });
const rent = { id: 1, kind: "expense" as const, date: "2026-09-15", amount: 100, tax: 15, account_id: 1, vendor: "", note: "إيجار" };
const run = (o: Partial<Input>) => computeFinance(base({ purchases: [purchase], sales: [sale], entries: [rent], ...o }), "2026-09-01", "2026-09-30");

describe("profit and VAT acceptance (item 6)", () => {
  it("one item bought and sold in the period: gross 600, net 500, VAT due 75", () => {
    const f = run({});
    expect(f.kpi).toMatchObject({ sales: 1000, cogs: 400, gross: 600, opex: 100, net: 500, vat_out: 150, vat_in: 75, vat_payable: 75, cost_coverage: 100 });
    expect(f.vat_return).toMatchObject({ sales_standard: 1000, purchases_standard: 500, vat_out: 150, vat_in: 75, net: 75 });
  });
  it("a discount already in the line's net: sale 900 → gross 500", () => {
    const f = run({ sales: [doc({ ...sale, net: 900, tax: 135, total: 1035, lines: [item(900, 135)] })] });
    expect(f.kpi).toMatchObject({ sales: 900, gross: 500, net: 400, vat_payable: 135 - 75 });
  });
  it("a partial return in the period takes off half the sale, its cost and its VAT", () => {
    const s = doc({ ...sale, net: 2000, tax: 300, total: 2300, refund: 1150, lines: [item(2000, 300, 2)] });
    const p = doc({ ...purchase, net: 800, tax: 120, total: 920, lines: [item(800, 120, 2)] });
    const f = run({ purchases: [p], sales: [s], credits: { sale: [credit({ net: 1000, tax: 150, total: 1150, lines: [item(1000, 150, 1)] })], purchase: [] } });
    expect(f.kpi).toMatchObject({ sales: 1000, cogs: 400, gross: 600, vat_out: 150 });
  });
  it("a fully returned sale counts nothing", () => {
    const f = run({ sales: [doc({ ...sale, refund: 1150, payment_status: 3 })] });
    expect(f.kpi).toMatchObject({ sales: 0, cogs: 0, gross: 0, vat_out: 0 });
  });
  it("a credit note without lines brings back its share of the invoice's cost", () => {
    const detailed = credit({ id: 71, net: 0.01, tax: 0, total: 0.01, lines: [item(0.01, 0, 0)] });
    const f = run({ sales: [doc({ ...sale, refund: 115.01 })], credits: { sale: [credit({ net: 100, tax: 15, total: 115 }), detailed], purchase: [] } });
    expect(f.kpi.sales).toBe(899.99);
    expect(f.kpi.cogs).toBe(360);          // 400 × 100 / 1000 came back with the return
  });
  it("shipping on the purchase goes into the item's cost: cost 450, gross 550", () => {
    const f = run({ entries: [rent, { id: 2, kind: "expense", date: "2026-09-03", amount: 50, tax: 7.5, account_id: 4, vendor: "", note: "شحن" }] });
    expect(f.kpi).toMatchObject({ cogs: 450, gross: 550, net: 450 });
  });
  it("an unknown cost lowers the cost coverage instead of reading as full", () => {
    const f = run({ purchases: [] });
    expect(f.kpi.cost_coverage).toBe(0); expect(f.kpi.cogs).toBe(0);
  });
  it("a sale without lines does not show full cost coverage", () => {
    const f = run({ sales: [doc({ ...sale, lines: [] })] });
    expect(f.kpi.cost_coverage).toBeLessThan(100);
  });
  it("the months add up to the period, to the halala, and the statement lines add up (sales − cost = gross; gross − opex + other = net)", () => {
    // three invoices whose refund share leaves fractions of a halala in each month
    const s = [1, 2, 3].map(i => doc({ id: i, date: `2026-0${6 + i}-10`, net: 1000, tax: 150, total: 1150, refund: 0.03, lines: [item(1000, 150)] }));
    const f = computeFinance(base({ sales: s, purchases: [doc({ ...purchase, date: "2026-06-01", net: 1200, total: 1380, tax: 180, lines: [item(1200, 180, 3)] })] }), "2026-07-01", "2026-09-30");
    const sum = (k: string) => Math.round(f.monthly.reduce((t, m) => t + Math.round(Number((m as Record<string, unknown>)[k]) * 100), 0)) / 100;
    for (const k of ["sales", "cogs", "gross", "net"] as const) expect([k, sum(k)]).toEqual([k, f.kpi[k]]);
    expect(Math.round((f.kpi.sales - f.kpi.cogs) * 100) / 100).toBe(f.kpi.gross);
  });
});
