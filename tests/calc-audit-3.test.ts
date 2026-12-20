import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { computeFinance, type Credit, type Doc, type Input } from "@/lib/finance";
import { cleanSettings, commissions } from "@/lib/commission";
import { statement } from "@/lib/fin-books";
import { promiseRows, type PayPromise } from "@/lib/promises";
import { netSuppliers, supplierAlerts } from "@/lib/supplier-net";
import { realProfit, type ProfitInput } from "@/lib/profitability";
import { simulate, template } from "@/lib/whatif";
import type { CashBasis, Opts } from "@/lib/forecast";
import type { PartyLine } from "@/lib/collections";
import type { OffsetRow } from "@/lib/offsets";

const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-09-10", due_days: 30, party_id: 1, party: "عميل", city: "", branch: "", payment_status: 2, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const base = (o: Partial<Input> = {}): Input => ({
  sales: [], purchases: [], products: [{ id: 15, name: "صنف", code: "", list_price: 900, buy_price: 0, average_cost: 0, min_price: null, stock: 0, active: true }],
  payments: [], entries: [], accounts: [{ id: 1, code: "5214", name: "رواتب" }],
  overrides: {}, fixed: [], settings: { target_gross_margin: 45, target_net_margin: 15 }, today: "2026-10-31", ...o });
const L = (quantity: number, net: number) => ({ product_id: 15, item: "صنف", quantity, net, tax: 0 });
const buy = doc({ id: 9, date: "2026-08-01", net: 2000, total: 2000, lines: [L(20, 2000)] });   // cost 100 a unit

describe("calculation audit: third round", () => {
  it("takes the cost back with a return that came without lines, by the share of its invoice", () => {
    const sale = doc({ id: 1, net: 1800, total: 1800, refund: 600, payment_status: 1, lines: [L(6, 1800)] });
    const cr = (o: Partial<Credit>): Credit => ({ id: 50, date: "2026-10-05", party_id: 1, party: "عميل", orig_id: 1, net: 600, tax: 0, total: 600, lines: [L(2, 600)], ...o });
    const inp = base({ purchases: [buy], sales: [sale], credits: { sale: [cr({}), cr({ id: 51, net: 300, total: 300, lines: [] })], purchase: [] } });
    const oct = computeFinance(inp, "2026-10-01", "2026-10-31");
    expect(oct.kpi.sales).toBe(-900);
    expect(oct.kpi.cogs).toBe(-300);   // 2 units with lines + 300 of 1,800 of the invoice's 600 cost
  });

  it("guards prices at the product table's floor: shipping and commission included", () => {
    const sale = doc({ id: 1, net: 200, total: 200, lines: [L(1, 200)] });
    const inp = (prefs?: Input["settings"]["prefs"]) => base({ purchases: [buy], sales: [sale], settings: { target_gross_margin: 45, target_net_margin: 15, prefs } });
    expect(computeFinance(inp(), "2026-09-01", "2026-09-30").price_guard.lines).toHaveLength(0);   // floor 100 ÷ 0.55 = 181.82
    const g = computeFinance(inp({ p15: { extra: 10, comm: 5 } }), "2026-09-01", "2026-09-30").price_guard.lines;
    expect(g[0]).toMatchObject({ price: 200, breakeven: 220, gap: 20 });                            // 110 ÷ (1 − 0.45 − 0.05)
  });

  it("counts a window that starts mid-month by its share of that month", () => {
    const inp = base({ today: "2026-12-20", settings: { target_gross_margin: 45, target_net_margin: 15, books_start: "2026-11-16" },
      sales: [doc({ id: 1, date: "2026-11-20", net: 1000, total: 1000 }), doc({ id: 2, date: "2026-11-25", net: 1000, total: 1000 })] });
    expect(computeFinance(inp, "2026-12-01", "2026-12-20").baseline!.sales).toBe(4000);   // 2,000 in half of November
  });

  it("reaches a tier on the exact percentage, not the rounded one", () => {
    const settings = cleanSettings({ tiers: [{ from: 100, rate: 2 }, { from: 80, rate: 1 }] });
    const [p] = commissions({ months: ["2027-01"], today: "2027-02-20", fy: 1, settings, targets: { "2027-01": { أ: 100000 } }, sales: { "2027-01": { أ: 99996 } } });
    expect(p.rows[0]).toMatchObject({ pct: 100, commission: 999.96 });
  });

  it("keeps a customer's balance and open invoices together when a paid invoice was fully returned", () => {
    const d = (o: Partial<Parameters<typeof statement>[1][number]>) => ({ id: 1, no: "1", date: "2026-10-01", due_days: 30, status: 0, total: 0, paid: 0, unpaid: 0, refund: 0, ...o });
    const s = statement("client", [d({ id: 1, total: 1000, status: 3 }), d({ id: 2, no: "2", date: "2026-10-05", total: 500, unpaid: 500 })],
      [{ id: 7, date: "2026-10-02", amount: 1000, invoice_id: 1, method: "" }], "2026-10-20");
    expect(s.lines.at(-1)!.balance).toBe(500);
    expect(s.open.reduce((t, o) => t + o.unpaid, 0)).toBe(500);
  });

  it("does not count one payment for two promises", () => {
    const pr = (o: Partial<PayPromise>): PayPromise => ({ id: "a", key: "id:7", party: "عميل 7", party_id: 7, amount: 5000, date: "2026-06-20", note: "", made: "2026-06-01", ...o });
    const rows = promiseRows([pr({}), pr({ id: "b", date: "2026-06-22" })], [{ date: "2026-06-10", amount: 5000, client_id: 7 }], "2026-06-30");
    expect(rows.map(r => r.state)).toEqual(["kept", "broken"]);
  });

  it("asks for a deduction of the collected offsets only, without changing what is owed", () => {
    const party: PartyLine = { key: "id:1", party: "مورد أ", party_id: 1, dup: false, age: { d30: 0, d60: 0, d90: 0, over: 0 }, total: 10000, overdue: 0, selected: 0, after: 0, oldest: 0, next_due: null, rows: [] };
    const row = (id: number, open: number, status: OffsetRow["status"]): OffsetRow => ({ id, supplier: "مورد أ", supplier_id: 1, client: "عيادة", order_date: "2026-11-01", ref: "", status,
      collected_at: null, settled_at: null, settled_amount: null, short_closed: false, note: "", items: [], amount: open, open, short: 0, age: 5, late: false });
    const r = netSuppliers([party], [row(1, 2000, "collected"), row(2, 3000, "printed")]);
    const ask = supplierAlerts(Object.values(r.lines), []).find(a => a.kind === "ask")!;
    expect(ask.amount).toBe(2000);
    expect(ask.text).not.toContain("8,000");
    expect(r.lines["id:1"]).toMatchObject({ daftra: 10000, offset: 5000, collected: 2000 });
  });

  it("gives the products view the same total as the others when a rep spent on promo and sold nothing", () => {
    const x: ProfitInput = { from: "2026-01-01", to: "2026-01-31", today: "2026-04-10",
      lines: [{ inv: 1, date: "2026-01-10", client_id: 10, client: "عميل 10", key: "p1", product_id: 1, item: "صنف", net: 1000, cogs: 600 }],
      invoices: [{ id: 1, date: "2026-01-10", due_days: 60, owed: 1000, unpaid: 0 }], payments: [{ invoice_id: 1, date: "2026-01-10", amount: 1000 }],
      samples: [], sample_shares: [], promo: [{ rep: "مندوب ب", amount: 300 }], owners: { p1: "مندوب أ" }, names: {}, comm: {}, money_pct: 0, opex_pct: 0,
      deals: [{ client_ids: [10], start: "2026-01-31", months: 1, cost: 280 }] };
    const r = realProfit(x);
    expect(r.products.total.profit).toBe(r.clients.total.profit);
    expect(r.products.total.profit).toBe(r.reps.total.profit);
    // a one-month deal from 31 January ends on 27 February (28 days): one day of it is in January
    expect(r.clients.total.deals).toBe(10);
  });

  it("books the VAT of a decision's sales at the decision's margin", () => {
    const b: CashBasis = { today: "2027-01-10", opening: 100000, ar: [], ap: [], offsets: {}, collect: 1, lag_in: 0, lag_out: 0, gm: 0.5, usual_opex: 0,
      spent_this_month: 0, sold_this_month: 0, additions: {}, vat_filing: "monthly", vat_open: {} };
    const o: Opts = { collect: 1, gm: 0.5, usual_opex: 0 };
    const d = { ...template("fixed", "2027-02", 0), sales: 100000, ramp: 1, gm: 30 };
    const rows = simulate(b, o, {}, [], 0, [d], "2027-12").sims[0].rows;
    // each month: collected 115,000 − goods 80,500; from March the VAT of the month before: 100,000 × 15% × 30% = 4,500
    expect(rows[1].diff).toBe(34500);
    expect(rows[2].diff - rows[1].diff).toBe(30000);
  });
});
