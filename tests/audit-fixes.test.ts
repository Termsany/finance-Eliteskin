import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { computeFinance, costBasis, type Input, type Doc } from "@/lib/finance";
import { defaultLine } from "@/lib/ledger";
import { statement } from "@/lib/fin-books";
import { runAudit } from "@/lib/fin-audit";
import { balanceRecon } from "@/lib/balance-recon";

const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-09-10", due_days: 30, party_id: 1, party: "عميل", city: "", branch: "", payment_status: 2, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const base = (o: Partial<Input> = {}): Input => ({
  sales: [], purchases: [], products: [{ id: 15, name: "صنف", code: "", list_price: 900, buy_price: 0, average_cost: 0, min_price: null, stock: 0, active: true }],
  payments: [], entries: [], accounts: [{ id: 1, code: "5214", name: "رواتب" }, { id: 2, code: "1101", name: "أجهزة" }],
  overrides: {}, fixed: [], settings: { target_gross_margin: 45, target_net_margin: 15 }, today: "2026-10-31", ...o });
const line = (q: number, net: number) => ({ product_id: 15, item: "صنف", quantity: q, net, tax: 0 });
const sd = (o: Partial<Parameters<typeof statement>[1][number]>) => ({ id: 1, no: "1", date: "2026-10-01", due_days: 30, status: 0, total: 0, paid: 0, unpaid: 0, refund: 0, ...o });

describe("moving average with stock held before the first purchase on record", () => {
  // 40 units in stock today; 10 bought at 100 then 10 at 300, 30 sold between them: 50 units were there before the books
  const purchases = [doc({ id: 1, date: "2026-02-01", lines: [line(10, 1000)] }), doc({ id: 2, date: "2026-06-01", lines: [line(10, 3000)] })];
  const sales = [doc({ id: 5, date: "2026-04-01", lines: [line(30, 9000)] })];
  const products = [{ ...base().products[0], stock: 40 }];
  it("keeps the opening units in the average instead of restarting at the newest price", () => {
    const cb = costBasis(purchases, products, "2026-12-31", undefined, { sales, RS: undefined as never });
    // opening 50 at 100 + 10 at 100 = 60 at 100; 30 sold; 30 at 100 + 10 at 300 = 40 at 150
    expect(cb.cost(line(1, 0))).toBe(150);
  });
  it("adds nothing when the recorded movements explain the stock", () => {
    const cb = costBasis(purchases, [{ ...products[0], stock: 0 }], "2026-12-31", undefined, { sales: [doc({ id: 5, date: "2026-04-01", lines: [line(10, 3000)] }), doc({ id: 6, date: "2026-07-01", lines: [line(10, 3000)] })], RS: undefined as never });
    expect(cb.cost(line(1, 0))).toBe(300);
  });
});

describe("VAT return and freight classification", () => {
  it("counts a taxed payment kept out of the P&L among the standard-rated purchases", () => {
    const inp = base({ entries: [{ id: 1, kind: "expense", date: "2026-09-05", amount: 1000, tax: 150, account_id: 2, vendor: "", note: "" }] });
    const f = computeFinance(inp, "2026-09-01", "2026-09-30");
    expect(f.vat_return.purchases_standard).toBe(1000);
    expect(f.kpi.vat_in).toBe(150);
  });
  it("puts freight and customs under 51 in cost of sales, and freight elsewhere in selling", () => {
    expect(defaultLine({ id: 1, code: "5103", name: "شحن وتخليص جمركي" })).toBe("cogs");
    expect(defaultLine({ id: 2, code: "5301", name: "شحن للعملاء" })).toBe("selling");
    expect(defaultLine({ id: 3, code: "5105", name: "عينات مجانية" })).toBe("selling");
  });
});

describe("supplier balances", () => {
  it("keeps the paid part of each purchase when the only other movement is an offset", () => {
    const s = statement("supplier", [sd({ total: 1000, unpaid: 400, status: 1 })], [{ id: 7, date: "2026-10-05", amount: 50, invoice_id: null, method: "offset" }], "2026-10-10");
    expect(s.totals).toMatchObject({ balance: 400, paid: 600, open: 400, unallocated: 0 });
  });
  it("takes a return not tied to a purchase off the oldest open purchase", () => {
    const s = statement("supplier", [sd({ id: 1, total: 1000, unpaid: 1000 }), sd({ id: 2, date: "2026-10-08", total: 500, unpaid: 500 })],
      [{ id: 0, date: "2026-10-09", amount: 300, invoice_id: null, method: "return" }], "2026-10-10");
    expect(s.totals).toMatchObject({ balance: 1200, open: 1200, unallocated: 0 });
    expect(s.open.find(o => o.id === 1)?.unpaid).toBe(700);
  });
  it("shows the same in what is owed to suppliers", () => {
    const inp = base({ purchases: [doc({ id: 1, party: "مورد", party_id: 8, total: 1000, unpaid: 1000, payment_status: 0 })], supplier_returns: [{ date: "2026-09-20", amount: 300, client_id: 8 }] });
    expect(computeFinance(inp, "2026-09-01", "2026-09-30").ap.total).toBe(700);
  });
});

describe("balances against Daftra", () => {
  it("reports a customer whose invoices read paid with no receipt", () => {
    const inp = base({ sales: [doc({ id: 1, party_id: 4, party: "عيادة", total: 1000, unpaid: 0 }), doc({ id: 2, party_id: 5, party: "مركز", total: 800, unpaid: 0 })],
      payments: [{ date: "2026-09-12", amount: 800, client_id: 5 }, { date: "2026-09-12", amount: 400, client_id: 4 }] });
    const c = runAudit(inp, computeFinance(inp, "2026-09-01", "2026-09-30"), [], "2026-09-01", "2026-09-30").find(x => x.id === "paid_no_receipt")!;
    expect(c.findings).toHaveLength(1);
    expect(c.findings[0]).toMatchObject({ title: "عيادة", amount: 600 });
  });
  it("compares the control accounts and each account's balance with Daftra's", () => {
    const acc = [{ id: 1, code: "120401", name: "العملاء", balance: 5000 }, { id: 2, code: "2211", name: "الموردون", balance: 3000 }, { id: 3, code: "120101", name: "الخزينة", balance: 900 }, { id: 4, code: "5214", name: "رواتب", balance: null }];
    const r = balanceRecon(acc, new Map([[1, 5000], [2, -3000], [3, 700]]), {}, 4600, 3000);
    expect(r.controls).toEqual([{ key: "receivables", label: "المستحق على العملاء", app: 4600, books: 5000, diff: -400 }, { key: "payables", label: "المستحق للموردين", app: 3000, books: 3000, diff: 0 }]);
    expect(r.accounts).toMatchObject({ compared: 3, gaps: [{ id: 3, journal: 700, daftra: 900, diff: -200 }] });
  });
});
