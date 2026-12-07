import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { computeFinance, treatment, costBasis, allocateLanded, planning, bucket, type Input, type Doc } from "@/lib/finance";
import { mapCash } from "@/lib/daftra";

const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-09-10", due_days: 30, party_id: 1, party: "عميل", city: "", branch: "", payment_status: 2, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const base = (o: Partial<Input> = {}): Input => ({
  sales: [], purchases: [], products: [{ id: 15, name: "AMI 200", code: "", list_price: 900, buy_price: 0, average_cost: 0, min_price: null, stock: 10, active: true }],
  payments: [], entries: [], accounts: [{ id: 1, code: "5214", name: "رواتب" }, { id: 2, code: "120101", name: "الخزينة" }, { id: 3, code: "33", name: "جارى الشريك" }, { id: 4, code: "5101", name: "شحن مشتريات" }, { id: 5, code: "42", name: "إيرادات أخرى" }],
  overrides: {}, fixed: [], settings: { target_gross_margin: 45, target_net_margin: 15 }, today: "2026-10-31", ...o });

describe("chart-of-accounts treatment", () => {
  it("treats 5xxx as operating expense, 51xx as cost of sales and everything else as non-P&L", () => {
    const acc = base().accounts;
    expect(treatment(acc[0], {})).toBe("opex"); expect(treatment(acc[3], {})).toBe("cogs");
    expect(treatment(acc[1], {})).toBe("exclude"); expect(treatment(acc[2], {})).toBe("exclude");
    expect(treatment(acc[1], { 2: "opex" })).toBe("opex"); expect(treatment(undefined, {})).toBe("opex");
  });
});

describe("cost basis", () => {
  it("uses the weighted average purchase cost net of returns, and falls back to the product card", () => {
    const purchases = [doc({ id: 1, date: "2026-01-01", total: 1000, lines: [{ product_id: 15, item: "AMI 200", quantity: 10, net: 1000, tax: 0 }] }),
      doc({ id: 2, date: "2026-02-01", total: 3000, lines: [{ product_id: 15, item: "AMI 200", quantity: 10, net: 3000, tax: 0 }] })];
    const cb = costBasis(purchases, base().products, "2026-12-31");
    expect(cb.cost({ product_id: 15, item: "", quantity: 1, net: 0, tax: 0 })).toBe(200);
    expect(cb.byKey.get("p15")?.last?.unit).toBe(300);
    // name match when the sales line has no product id
    expect(cb.cost({ product_id: null, item: "ami  200", quantity: 1, net: 0, tax: 0 })).toBe(200);
    // purchases after the period end are ignored
    expect(costBasis(purchases, base().products, "2026-01-15").cost({ product_id: 15, item: "", quantity: 1, net: 0, tax: 0 })).toBe(100);
    const p2 = [{ ...base().products[0], average_cost: 50 }];
    expect(costBasis([], p2, "2026-12-31").cost({ product_id: 15, item: "", quantity: 1, net: 0, tax: 0 })).toBe(50);
  });
});

describe("profit and loss", () => {
  const inp = base({
    purchases: [doc({ id: 9, date: "2026-08-01", party: "مورد", total: 2000, net: 2000, unpaid: 500, payment_status: 1, due_days: 30, lines: [{ product_id: 15, item: "AMI 200", quantity: 20, net: 2000, tax: 0 }] })],
    sales: [
      doc({ id: 1, date: "2026-09-10", net: 900, tax: 135, total: 1035, unpaid: 1035, payment_status: 0, due_days: 30, lines: [{ product_id: 15, item: "AMI 200", quantity: 3, net: 900, tax: 135 }] }),
      doc({ id: 2, date: "2026-09-20", net: 600, tax: 90, total: 690, refund: 690, payment_status: 3, lines: [{ product_id: 15, item: "AMI 200", quantity: 2, net: 600, tax: 90 }] }),
    ],
    entries: [
      { id: 1, kind: "expense", date: "2026-09-05", amount: 200, tax: 0, account_id: 1, vendor: "", note: "رواتب" },
      { id: 2, kind: "expense", date: "2026-09-06", amount: 5000, tax: 0, account_id: 2, vendor: "", note: "سحب للخزينة" },
      { id: 3, kind: "expense", date: "2026-09-07", amount: 50, tax: 0, account_id: 4, vendor: "", note: "شحن" },
      { id: 4, kind: "income", date: "2026-09-08", amount: 30, tax: 0, account_id: 5, vendor: "", note: "استرداد" },
      { id: 5, kind: "income", date: "2026-09-08", amount: 200000, tax: 0, account_id: 3, vendor: "", note: "دعم من جاري الشريك" },
    ],
  });
  const f = computeFinance(inp, "2026-09-01", "2026-09-30");
  it("recognises net sales after refunds and costs only what was kept", () => {
    expect(f.kpi.sales).toBe(900); expect(f.kpi.sales_tax).toBe(135);
    expect(f.kpi.cogs).toBe(3 * 102.5);                // shipping (50) went into the 20 units bought → 102.5 each
    expect(f.kpi.gross).toBe(592.5); expect(f.kpi.opex).toBe(200); expect(f.kpi.other_income).toBe(30);
    expect(f.kpi.net).toBe(422.5);
  });
  it("profit lines: each sold line with its cost at the sale date, for «الربح الحقيقي»", () => {
    expect(f.salesByClient[0].net).toBe(900);
    const net = f.profit_lines.reduce((t, l) => t + l.net, 0), cogs = f.profit_lines.reduce((t, l) => t + (l.cogs ?? 0), 0);
    expect(net).toBeCloseTo(900, 2); expect(cogs).toBeCloseTo(f.kpi.cogs, 2);
  });
  it("never counts treasury transfers or partner money as expense or revenue", () => {
    expect(f.expensesByAccount.find(a => a.account_id === 2)?.treatment).toBe("exclude");
    expect(f.kpi.other_income).toBe(30);
  });
  it("ages receivables and payables from the due date", () => {
    expect(f.kpi.ar).toBe(1035); expect(f.ar.buckets["1-30"]).toBe(1035);   // due 10/10 → 21 days late on 31/10
    expect(f.kpi.ap).toBe(500); expect(f.ap.buckets["61-90"]).toBe(500);
  });
  it("prices from cost: break-even covers overheads, suggestion hits the target margin", () => {
    const p = f.pricing.find(x => x.product_id === 15)!;
    expect(p.avg_cost).toBe(102.5); expect(p.realized_price).toBe(300); expect(p.status).toBe("healthy");
    expect(p.suggested_price).toBeGreaterThanOrEqual(p.avg_cost! / (1 - 0.45) - 0.01);
  });
});

describe("planning", () => {
  it("computes break-even, target sales and the allowed spending", () => {
    const B = { months_count: 6, sales: 100000, sales_gross: 115000, cogs: 50000, gross: 50000, opex: 30000, other: 0, net: 20000, gm: 0.5 };
    const p = planning(B, 0, { target_gross_margin: 45, target_net_margin: 15 });
    expect(p.break_even_sales).toBe(60000); expect(p.target_sales).toBe(85714.29); expect(p.allowed_opex).toBe(35000);
    // expenses recorded in the app (not in Daftra) are added to Daftra's usual monthly expenses
    expect(planning(B, 10000, { target_gross_margin: 45, target_net_margin: 15 })).toMatchObject({ monthly_fixed: 40000, break_even_sales: 80000, usual_source: "daftra" });
    // the owner's own figure for the usual expenses replaces Daftra's average
    expect(planning(B, 10000, { target_gross_margin: 45, target_net_margin: 15, usual_opex: 20000 })).toMatchObject({ monthly_fixed: 30000, break_even_sales: 60000, usual_source: "owner" });
  });
  it("buckets days past due", () => { expect([bucket(0), bucket(5), bucket(45), bucket(75), bucket(200)]).toEqual(["current", "1-30", "31-60", "61-90", "90+"]); });
});

describe("Daftra cash entries", () => {
  it("strips included VAT from expenses", () => {
    expect(mapCash({ id: "1", amount: "115", tax1_amount: "15", tax1_included: "1", date: "2026-01-01", journal_account_id: "398" }, "expense")).toMatchObject({ amount: 100, tax: 15, account_id: 398, entry_date: "2026-01-01" });
    expect(mapCash({ id: "2", amount: "41", date: "01/04/2025" }, "expense")).toMatchObject({ amount: 41, tax: 0, account_id: null, entry_date: "2025-04-01" });
  });
});

import { unallocatedCredit } from "@/lib/finance";
describe("customer unapplied credit", () => {
  const sales = [
    { id: 1, no: "A", date: "2026-01-01", due_days: 30, party_id: 7, party: "عميل", city: "", branch: "", payment_status: 0, net: 1000, tax: 150, total: 1150, paid: 0, unpaid: 1150, refund: 0, lines: [] },
    { id: 2, no: "B", date: "2026-02-01", due_days: 30, party_id: 7, party: "عميل", city: "", branch: "", payment_status: 1, net: 1000, tax: 150, total: 1150, paid: 1150, unpaid: 0, refund: 0, lines: [] },
  ];
  it("counts payments beyond what Daftra applied to invoices", () => {
    // Daftra applied 1150 (invoice B). The customer actually paid 2300, so 1150 is unapplied credit.
    const c = unallocatedCredit(sales as never, [{ amount: 1150, client_id: 7 }, { amount: 1150, client_id: 7 }]);
    expect(c.get("id:7")).toBe(1150);
  });
  it("no credit when payments match the applied amount", () => {
    const c = unallocatedCredit(sales as never, [{ amount: 1150, client_id: 7 }]);
    expect(c.size).toBe(0);
  });
  it("ignores payments with no customer id", () => {
    const c = unallocatedCredit(sales as never, [{ amount: 5000, client_id: null }]);
    expect(c.size).toBe(0);
  });
});

describe("receivables net unapplied customer credit", () => {
  const inp = base({
    sales: [
      doc({ id: 1, no: "A", date: "2026-09-01", due_days: 30, party_id: 7, party: "عميل", payment_status: 0, net: 1000, tax: 0, total: 1000, unpaid: 1000 }),
      doc({ id: 2, no: "B", date: "2026-09-02", due_days: 30, party_id: 7, party: "عميل", payment_status: 0, net: 1000, tax: 0, total: 1000, unpaid: 1000 }),
    ],
  });
  it("a recorded-but-unapplied payment drops the balance and clears the oldest invoice", () => {
    const f = computeFinance({ ...inp, payments: [{ date: "2026-10-01", amount: 1000, client_id: 7 }] }, "2026-09-01", "2026-09-30");
    expect(f.ar.total).toBe(1000);                       // 2000 invoiced − 1000 paid
    expect(f.ar.open.length).toBe(1);                    // oldest invoice fully covered
    expect(f.ar.parties[0]).toMatchObject({ name: "عميل", unpaid: 1000 });
  });
  it("without the payment the full balance stands", () => {
    const f = computeFinance(inp, "2026-09-01", "2026-09-30");
    expect(f.ar.total).toBe(2000);
  });
});

describe("unapplied credit clears the oldest invoice by date (not by due date)", () => {
  const inp = base({
    sales: [
      // A is the older invoice by date, but B falls due sooner (shorter terms)
      doc({ id: 1, no: "A", date: "2026-09-01", due_days: 90, party_id: 7, party: "عميل", payment_status: 0, net: 1000, tax: 0, total: 1000, unpaid: 1000 }),
      doc({ id: 2, no: "B", date: "2026-09-15", due_days: 10, party_id: 7, party: "عميل", payment_status: 0, net: 1000, tax: 0, total: 1000, unpaid: 1000 }),
    ],
  });
  it("applies to invoice A first", () => {
    const f = computeFinance({ ...inp, payments: [{ date: "2026-10-01", amount: 1000, client_id: 7 }] }, "2026-09-01", "2026-09-30");
    expect(f.ar.open.map(o => o.no)).toEqual(["B"]);   // A cleared, B remains
  });
});

describe("dated cost and returns by document", () => {
  const P = (id: number, date: string, qty: number, net: number) => doc({ id, date, total: net, net, lines: [{ product_id: 15, item: "AMI 200", quantity: qty, net, tax: 0 }] });
  const L = { product_id: 15, item: "", quantity: 1, net: 0, tax: 0 };
  it("costs a sale at the moving average on its own date; later purchases do not change it", () => {
    const cb = costBasis([P(1, "2026-01-01", 10, 1000), P(2, "2026-03-01", 10, 3000)], base().products, "2026-12-31");
    expect(cb.costOn(L, "2026-02-01")).toBe(100);
    expect(cb.costOn(L, "2026-03-15")).toBe(200);
    // before any purchase: first known cost
    expect(cb.costOn(L, "2025-12-01")).toBe(100);
  });
  const credit = (o: Partial<import("@/lib/finance").Credit>) => ({ id: 50, date: "2026-10-05", party_id: 1, party: "عميل", orig_id: 1, net: 300, tax: 45, total: 345, lines: [{ product_id: 15, item: "AMI 200", quantity: 1, net: 300, tax: 45 }], ...o });
  const sale = doc({ id: 1, date: "2026-09-10", net: 900, tax: 135, total: 1035, refund: 345, payment_status: 1, lines: [{ product_id: 15, item: "AMI 200", quantity: 3, net: 900, tax: 135 }] });
  const inp = base({ purchases: [P(9, "2026-08-01", 20, 2000)], sales: [sale], credits: { sale: [credit({})], purchase: [] } });
  it("a return reduces the month and product it happened in", () => {
    const sep = computeFinance(inp, "2026-09-01", "2026-09-30");
    expect(sep.kpi.sales).toBe(900); expect(sep.kpi.vat_out).toBe(135); expect(sep.kpi.cogs).toBe(300);
    const oct = computeFinance(inp, "2026-10-01", "2026-10-31");
    expect(oct.kpi.sales).toBe(-300); expect(oct.kpi.vat_out).toBe(-45); expect(oct.kpi.cogs).toBe(-100);
  });
  it("falls back to the refund share when the return documents do not cover the refunds", () => {
    const f = computeFinance({ ...inp, credits: { sale: [], purchase: [] } }, "2026-09-01", "2026-09-30");
    expect(f.kpi.sales).toBe(600);   // 900 × (1 − 345/1035)
  });
  it("a purchase return lowers purchases and the average cost", () => {
    const pr = { ...credit({ id: 60, orig_id: 9, date: "2026-08-15", party: "مورد", net: 1000, tax: 0, total: 1000, lines: [{ product_id: 15, item: "AMI 200", quantity: 5, net: 1000, tax: 0 }] }) };
    const purchases = [{ ...P(9, "2026-08-01", 20, 2000), party: "مورد", refund: 1000 }];
    const f = computeFinance(base({ purchases, sales: [sale], credits: { sale: [], purchase: [pr] } }), "2026-08-01", "2026-09-30");
    expect(f.kpi.purchases).toBe(1000);
    // 15 units left for 1000 → 66.67 each; sale of 3 kept 2 (refund share) → cogs 133.33
    expect(f.kpi.cogs).toBeCloseTo(133.33, 1);
  });
});

describe("perpetual average and landed costs", () => {
  const P = (id: number, date: string, qty: number, net: number) => doc({ id, date, net, total: net, lines: [{ product_id: 15, item: "AMI 200", quantity: qty, net, tax: 0 }] });
  const S = (id: number, date: string, qty: number) => doc({ id, date, net: qty * 500, total: qty * 500, lines: [{ product_id: 15, item: "AMI 200", quantity: qty, net: qty * 500, tax: 0 }] });
  const L = { product_id: 15, item: "", quantity: 1, net: 0, tax: 0 };
  it("stock sold before a purchase does not dilute the new price", () => {
    // 10 @100, sell 8, buy 10 @300 → (2×100 + 3000) / 12
    const cb = costBasis([P(1, "2026-01-01", 10, 1000), P(2, "2026-03-01", 10, 3000)], base().products, "2026-12-31", undefined, { sales: [S(5, "2026-02-01", 8)] });
    expect(cb.costOn(L, "2026-02-15")).toBe(100);
    expect(cb.costOn(L, "2026-03-15")).toBeCloseTo(266.67, 2);
    expect(cb.onHand(L)).toBe(12);
  });
  it("freight paid in a purchase's month goes into that purchase's units", () => {
    const inp = base({ purchases: [P(1, "2026-01-05", 10, 1000)], entries: [{ id: 9, kind: "expense", date: "2026-01-20", amount: 200, tax: 0, account_id: 4, vendor: "", note: "شحن" }] });
    const a = allocateLanded(inp);
    expect(a.byDoc.get(1)).toBe(200); expect(a.used.has(9)).toBe(true);
    expect(costBasis(inp.purchases, inp.products, "2026-12-31", undefined, { landed: a.byDoc }).cost(L)).toBe(120);
  });
});

import { toRiyals, parseFx } from "@/lib/finance";
describe("foreign currency and the VAT return", () => {
  it("converts with Daftra's rate, else the owner's, else leaves it flagged", () => {
    const d = (o: Partial<Doc>) => doc({ net: 100, tax: 0, total: 100, unpaid: 100, lines: [{ product_id: 15, item: "x", quantity: 1, net: 100, tax: 0 }], ...o });
    const [a, b, c, e] = toRiyals([d({ currency: "EUR", fx: 4 }), d({ currency: "USD" }), d({ currency: "CNY" }), d({ currency: "SAR" })], parseFx(null));
    expect(a.net).toBe(400); expect(a.lines[0].net).toBe(400);
    expect(b.total).toBe(375);
    expect(c.fx).toBe(null); expect(c.net).toBe(100);
    expect(e.currency).toBeUndefined();
    expect(parseFx('{"EUR":4.1,"bad":2,"CNY":-1}')).toEqual({ USD: 3.75, EUR: 4.1 });
  });
  it("splits the return: standard vs zero-rated sales, local vs imported purchases, customs VAT as input tax", () => {
    const inp = base({
      sales: [doc({ id: 1, date: "2026-09-02", net: 1100, tax: 150, total: 1250, lines: [{ product_id: 15, item: "a", quantity: 1, net: 1000, tax: 150 }, { product_id: 15, item: "b", quantity: 1, net: 100, tax: 0 }] })],
      purchases: [doc({ id: 7, date: "2026-09-01", net: 500, tax: 75, total: 575, lines: [] }), doc({ id: 8, date: "2026-09-01", net: 3750, tax: 0, total: 3750, currency: "USD", fx: 3.75, lines: [] })],
      accounts: [...base().accounts, { id: 6, code: "5105", name: "ضريبة استيراد جمركية" }],
      entries: [{ id: 1, kind: "expense", date: "2026-09-03", amount: 562.5, tax: 0, account_id: 6, vendor: "", note: "" },
        { id: 2, kind: "expense", date: "2026-09-04", amount: 200, tax: 30, account_id: 1, vendor: "", note: "" }],
    });
    const f = computeFinance(inp, "2026-09-01", "2026-09-30");
    expect(f.vat_return).toMatchObject({ sales_standard: 1000, sales_zero: 100, vat_out: 150, purchases_standard: 700, imports: 3750, import_vat: 562.5, vat_in: 75 + 30 + 562.5 });
    expect(f.kpi.opex).toBe(200);            // customs VAT is not an expense
    expect(f.kpi.vat_payable).toBe(150 - 667.5);
  });
});
