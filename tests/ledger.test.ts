import { describe, expect, it } from "vitest";
import { balanceSheet, cashFlow, defaultLine, fyStartOf, incomeStatement, priorPeriod, statements, trialBalance, type LAccount, type LLine } from "@/lib/ledger";

// a small chart shaped like the company's Daftra chart of accounts
const A: LAccount[] = [
  { id: 1, code: "120101", name: "الخزينة الأساسية" }, { id: 2, code: "1202001", name: "بنك الراجحى" },
  { id: 3, code: "1203001", name: "Primary Warehouse" }, { id: 4, code: "12041001", name: "عميل" },
  { id: 5, code: "112001", name: "اجهزه طبية" }, { id: 6, code: "2211001", name: "مورد" },
  { id: 7, code: "215001", name: "القيمة المضافة المدفوعة" }, { id: 8, code: "215002", name: "القيمة المضافة المحصلة" },
  { id: 9, code: "31", name: "رأس المال" }, { id: 10, code: "411", name: "المبيعات" }, { id: 11, code: "511", name: "تكلفة المبيعات" },
  { id: 12, code: "5201", name: "إيجار" }, { id: 13, code: "5208", name: "مصاريف تسويقية" }, { id: 14, code: "5221", name: "مصروف الزكاة" },
  { id: 15, code: "412", name: "مردودات المبيعات" }, { id: 16, code: "32", name: "أرباح وخسائر مرحلة" },
];
const je = (date: string, ...legs: Array<[number, number, number]>): LLine[] => legs.map(([account_id, debit, credit]) => ({ date, account_id, debit, credit }));
const L: LLine[] = [
  ...je("2025-12-01", [2, 100000, 0], [9, 0, 100000]),                          // capital into the bank
  ...je("2025-12-10", [12, 3000, 0], [2, 0, 3000]),                             // last year's rent
  ...je("2026-01-05", [3, 20000, 0], [7, 3000, 0], [6, 0, 23000]),              // stock bought on credit
  ...je("2026-01-10", [4, 34500, 0], [10, 0, 30000], [8, 0, 4500]),             // sale on credit
  ...je("2026-01-10", [11, 15000, 0], [3, 0, 15000]),                           // its cost
  ...je("2026-01-20", [2, 20000, 0], [4, 0, 20000]),                            // part collected
  ...je("2026-01-25", [6, 10000, 0], [2, 0, 10000]),                            // part paid to the supplier
  ...je("2026-01-26", [5, 8000, 0], [2, 0, 8000]),                              // equipment
  ...je("2026-01-27", [13, 1000, 0], [12, 2000, 0], [2, 0, 3000]),              // marketing + rent
  ...je("2026-01-28", [15, 1000, 0], [8, 150, 0], [4, 0, 1150]),                // a return
  ...je("2026-01-31", [14, 200, 0], [2, 0, 200]),                               // zakat
];

describe("default statement lines", () => {
  it("follows the chart of accounts", () => {
    const m = Object.fromEntries(A.map(a => [a.code, defaultLine(a)]));
    expect(m).toMatchObject({ "120101": "cash", "1202001": "cash", "1203001": "inventory", "12041001": "receivables", "112001": "fixed_assets", "2211001": "payables",
      "215001": "vat", "31": "capital", "32": "retained", "411": "revenue", "412": "sales_returns", "511": "cogs", "5201": "admin", "5208": "selling", "5221": "zakat" });
    expect(defaultLine({ id: 0, code: "514", name: "مصاريف عينات" })).toBe("selling");
    expect(defaultLine({ id: 0, code: "513", name: "خصم مسموح به" })).toBe("sales_returns");
    expect(defaultLine({ id: 0, code: "9", name: "?" })).toBeNull();
  });
});

describe("statements from the ledger", () => {
  const tb = trialBalance(A, L, "2026-01-01", "2026-01-31");
  it("trial balance balances", () => {
    expect(tb.reduce((s, r) => s + r.debit - r.credit, 0)).toBeCloseTo(0, 2);
    expect(tb.reduce((s, r) => s + r.closing, 0)).toBeCloseTo(0, 2);
    expect(tb.find(r => r.id === 2)).toMatchObject({ opening: 97000, debit: 20000, credit: 21200, closing: 95800 });
  });
  it("income statement", () => {
    const is = incomeStatement(tb);
    expect(is.net_revenue).toBe(29000);
    expect(is.gross).toBe(14000);
    expect(is.lines.selling.amount).toBe(1000);
    expect(is.lines.admin.amount).toBe(2000);
    expect(is.operating).toBe(11000);
    expect(is.net).toBe(10800);
  });
  it("balance sheet balances and splits last year's loss into retained earnings", () => {
    const bs = balanceSheet(A, L, "2026-01-31", "2026-01-01");
    expect(bs.difference).toBe(0);
    expect(bs.current_profit).toBe(10800);
    expect(bs.lines.retained.amount).toBe(-3000);
    expect(bs.lines.cash.amount).toBe(95800);
    expect(bs.lines.vat.amount).toBe(4500 - 3000 - 150);
    expect(bs.assets).toBe(bs.liabilities + bs.equity);
  });
  it("cash flow explains the change in cash", () => {
    const cf = cashFlow(tb);
    expect(cf.opening).toBe(97000);
    expect(cf.closing).toBe(95800);
    expect(cf.net).toBe(-1200);
    expect(cf.difference).toBe(0);
    expect(cf.investing).toBe(-8000);
    expect(cf.financing).toBe(0);
    expect(cf.operating).toBe(6800);
  });
  it("puts a VAT refund among the assets", () => {
    const bs = balanceSheet(A, je("2026-01-05", [7, 3000, 0], [1, 0, 3000]).concat(je("2025-12-01", [1, 5000, 0], [9, 0, 5000])), "2026-01-31", "2026-01-01");
    expect(bs.vat_asset).toBe(3000); expect(bs.difference).toBe(0); expect(bs.liabilities).toBe(0);
  });
  it("flags what breaks the statements", () => {
    const s = statements(A, [...L, ...je("2026-01-15", [99, 500, 0])], "2026-01-01", "2026-01-31");
    expect(s.checks.some(c => c.text.includes("غير متزن"))).toBe(true);
    expect(s.checks.some(c => c.text.includes("غير مصنّف"))).toBe(true);
    expect(statements(A, L, "2026-01-01", "2026-01-31").checks.filter(c => c.level === "danger")).toEqual([]);
  });
  it("owner's choice wins over the code", () => {
    const tb2 = trialBalance(A, L, "2026-01-01", "2026-01-31", { 13: "admin" });
    expect(incomeStatement(tb2).lines.admin.amount).toBe(3000);
  });
});

describe("periods", () => {
  it("financial year start", () => { expect(fyStartOf("2026-03-15", 1)).toBe("2026-01-01"); expect(fyStartOf("2026-03-15", 7)).toBe("2025-07-01"); });
  it("prior period of the same length", () => { expect(priorPeriod("2026-02-01", "2026-02-28")).toEqual(["2026-01-04", "2026-01-31"]); });
});

describe("defaultLine — purchase freight", () => {
  it("keeps the cost of bringing goods in with the cost of sales, and delivery to customers with selling", () => {
    expect(defaultLine({ id: 1, code: "512", name: "شحن مشتريات" })).toBe("cogs");
    expect(defaultLine({ id: 2, code: "5205", name: "مصاريف شحن وتوصيل" })).toBe("selling");
  });
});

describe("other debtors and creditors", () => {
  it("keeps them out of customers and suppliers", () => {
    expect(defaultLine({ id: 1, code: "120499", name: "أطراف مدينة أخرى" })).toBe("other_current_assets");
    expect(defaultLine({ id: 2, code: "221099", name: "أطراف دائنة أخرى" })).toBe("other_current_liabilities");
    expect(defaultLine({ id: 3, code: "221005", name: "tamara - تمارا" })).toBe("other_current_liabilities");
    expect(defaultLine({ id: 4, code: "120401", name: "عيادة النور" })).toBe("receivables");
    expect(defaultLine({ id: 5, code: "221001", name: "مورد" })).toBe("payables");
  });
});
