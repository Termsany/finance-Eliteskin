import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { computeFinance, type Input, type Doc } from "@/lib/finance";
import { defaultOpts, forecast, offsetsApplied, type CashBasis } from "@/lib/forecast";
import { promiseRows, type PayPromise } from "@/lib/promises";
import { prevRange } from "@/lib/fin-ai";
import { spreadEntries } from "@/lib/period-tools";

const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-09-10", due_days: 30, party_id: 1, party: "عميل", city: "", branch: "", payment_status: 2, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const base = (o: Partial<Input> = {}): Input => ({
  sales: [], purchases: [], products: [{ id: 15, name: "صنف", code: "", list_price: 900, buy_price: 0, average_cost: 0, min_price: null, stock: 0, active: true }],
  payments: [], entries: [], accounts: [{ id: 1, code: "5214", name: "رواتب" }, { id: 3, code: "5301", name: "ضريبة استيراد جمارك" }, { id: 4, code: "4201", name: "إيرادات أخرى" }],
  overrides: {}, fixed: [], settings: { target_gross_margin: 45, target_net_margin: 15 }, today: "2026-10-31", ...o });
const basis = (p: Partial<CashBasis> = {}): CashBasis => ({ today: "2026-12-20", opening: 100000, ar: [], ap: [], offsets: {}, collect: 1, lag_in: 1, lag_out: 0,
  gm: 0.4, usual_opex: 0, spent_this_month: 0, sold_this_month: 0, additions: {}, vat_filing: "monthly", vat_open: {}, ...p });

describe("calculation audit", () => {
  it("matches a promise with payments whose customer number comes from the database as text", () => {
    const p: PayPromise = { id: "a", key: "id:7", party: "عميل 7", party_id: 7, amount: 10000, date: "2026-06-20", note: "", made: "2026-06-01" };
    const rows = promiseRows([p], [{ date: "2026-06-10", amount: 10000, client_id: "7" }], "2026-06-15");
    expect(rows[0]).toMatchObject({ state: "kept", paid: 10000 });
  });

  it("keeps the instalments of a loan taken in an earlier month", () => {
    const b = basis(), loan = { id: "x", amount: 120000, kind: "loan" as const, n: 12, rate: 0, grace: 0 };
    const now = forecast(b, defaultOpts(b), {}, [{ ...loan, month: "2026-12" }]).shown;
    expect(now[0]).toMatchObject({ inject: 120000, installment: 0 });
    expect(now[1].installment).toBe(10000);
    const earlier = forecast(b, defaultOpts(b), {}, [{ ...loan, month: "2026-11" }]).shown;
    expect(earlier[0]).toMatchObject({ inject: 0, installment: 10000 });   // the money is already in the balance; the first instalment is December's
    expect(earlier[6].balance).toBe(30000);
  });

  it("caps each supplier's offsets at what that supplier is owed", () => {
    const ap = [{ key: "id:1", unpaid: 100 }, { key: "id:2", unpaid: 10 }];
    expect(offsetsApplied(ap, { "id:2": 50 })).toBe(10);
    expect(offsetsApplied(ap, { "id:1": 30, "id:2": 5, "n:x": 40 })).toBe(35);
  });

  it("compares a whole month with the whole month before it", () => {
    expect(prevRange("2026-11-01", "2026-11-30")).toEqual(["2026-10-01", "2026-10-31"]);
    expect(prevRange("2026-02-01", "2026-02-28")).toEqual(["2026-01-01", "2026-01-31"]);
    expect(prevRange("2026-04-01", "2026-06-30")).toEqual(["2026-01-01", "2026-03-31"]);
    expect(prevRange("2026-01-15", "2026-02-14")).toEqual(["2025-12-15", "2026-01-14"]);
    expect(prevRange("2026-11-01", "2026-11-22")).toEqual(["2026-10-01", "2026-10-22"]);   // month to date: the same days
  });

  it("leaves reclaimable import VAT out of the usual month's costs, as the P&L does", () => {
    const inp = base({ today: "2026-10-31",
      sales: [doc({ id: 1, date: "2026-09-10", net: 1000, total: 1000 }), doc({ id: 2, date: "2026-08-10", net: 1000, total: 1000 }), doc({ id: 3, date: "2026-07-10", net: 1000, total: 1000 })],
      entries: [{ id: 1, kind: "expense", date: "2026-09-05", amount: 300, tax: 0, account_id: 3, vendor: "", note: "" }] });
    const f = computeFinance(inp, "2026-09-01", "2026-09-30");
    expect(f.kpi.opex).toBe(0);
    expect(f.baseline!.opex).toBe(0);
  });

  it("reports a spread payment's whole amount with its tax on the VAT return", () => {
    const entries = spreadEntries([{ id: 1, kind: "expense" as const, date: "2026-09-05", amount: 12000, tax: 1800, account_id: 1, vendor: "", note: "" }], { 1: 12 });
    const f = computeFinance(base({ entries }), "2026-09-01", "2026-09-30");
    expect(f.vat_return.purchases_standard).toBe(12000);
    expect(f.kpi.vat_in).toBe(1800);
    expect(f.kpi.opex).toBe(1000);
  });

  it("counts the VAT of a taxed income voucher as output VAT", () => {
    const f = computeFinance(base({ entries: [{ id: 1, kind: "income", date: "2026-09-05", amount: 1000, tax: 150, account_id: 4, vendor: "", note: "" }] }), "2026-09-01", "2026-09-30");
    expect(f.vat_return).toMatchObject({ vat_out: 150, sales_standard: 1000, net: 150 });
    expect(f.kpi.vat_payable).toBe(150);
  });

  it("scales an invoice row's tax by the refund share, like its net", () => {
    const f = computeFinance(base({ sales: [doc({ net: 1000, tax: 150, total: 1150, refund: 575 })] }), "2026-09-01", "2026-09-30");
    expect(f.sales[0]).toMatchObject({ net: 500, tax: 75, total: 1150, refund: 575 });
  });
});
