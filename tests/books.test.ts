import { describe, expect, it } from "vitest";
import { bookPL, doubtfulDebts, inventoryCheck, profitBridge, provisionChecks, vatBooks } from "@/lib/books";
import { defaultLine } from "@/lib/ledger";

const A = [
  { id: 1, code: "120101", name: "الخزينة" }, { id: 2, code: "1204", name: "العملاء" }, { id: 3, code: "4101", name: "مبيعات" },
  { id: 4, code: "2151", name: "ضريبة المخرجات" }, { id: 5, code: "5101", name: "تكلفة مبيعات" }, { id: 6, code: "1203", name: "المخزون" },
  { id: 7, code: "5214", name: "رواتب" }, { id: 8, code: "4121", name: "مردودات مبيعات" },
];
const e = (entry_id: number, date: string, account_id: number, debit: number, credit: number) => ({ entry_id, date, account_id, debit, credit });
const lines = [
  e(1, "2026-09-10", 2, 1150, 0), e(1, "2026-09-10", 3, 0, 1000), e(1, "2026-09-10", 4, 0, 150),   // sale
  e(2, "2026-09-10", 5, 400, 0), e(2, "2026-09-10", 6, 0, 400),                                     // its cost
  e(3, "2026-09-20", 7, 200, 0), e(3, "2026-09-20", 1, 0, 200),                                     // salaries
  e(4, "2026-09-25", 8, 100, 0), e(4, "2026-09-25", 4, 15, 0), e(4, "2026-09-25", 2, 0, 115),       // a return
  e(5, "2026-10-05", 4, 135, 0), e(5, "2026-10-05", 1, 0, 135),                                     // VAT paid to the authority
];

describe("books", () => {
  it("net profit from the journal", () => {
    expect(bookPL(A, lines, "2026-09-01", "2026-09-30")).toEqual({ revenue: 900, cogs: 400, gross: 500, opex: 200, other: 0, zakat: 0, net: 300 });
  });
  it("the bridge explains every riyal between the invoice view and the books", () => {
    const b = profitBridge({ sales: 1000, cogs: 300, opex: 200, other_income: 0, net: 500 }, bookPL(A, lines, "2026-09-01", "2026-09-30"));
    expect(b.diff).toBe(-200); expect(b.explained).toBe(-200);
    expect(b.rows.find(r => r.key === "revenue")?.effect).toBe(-100);
    expect(b.rows.find(r => r.key === "cogs")?.effect).toBe(-100);
    expect(b.rows.find(r => r.key === "opex")?.why).toBe("متطابق");
  });
  it("VAT per month sets settlements to the authority apart", () => {
    expect(vatBooks(A, lines, ["2026-09", "2026-10"], {}, defaultLine)).toEqual([{ m: "2026-09", net: 135, settled: 0 }, { m: "2026-10", net: 0, settled: 135 }]);
  });
  it("inventory against stock value", () => {
    expect(inventoryCheck(10000, 10100).level).toBe("ok");
    expect(inventoryCheck(10000, 12000)).toMatchObject({ diff: -2000, level: "danger" });
  });
  it("doubtful debts by age past due", () => {
    const d = doubtfulDebts([{ unpaid: 1000, days: 30 }, { unpaid: 1000, days: 100 }, { unpaid: 1000, days: 200 }, { unpaid: 1000, days: 400 }]);
    expect(d.total).toBe(250 + 500 + 1000);
  });
  it("flags missing depreciation, end-of-service and provisions", () => {
    const c = provisionChecks({ fixed_assets: 50000, depreciation: 0, staff_cost: 10000, eosb: 0, zakat: 0, months: 6, provision_needed: 5000, provision_booked: 0 });
    expect(c.length).toBe(3);
    expect(provisionChecks({ fixed_assets: 50000, depreciation: 400, staff_cost: 10000, eosb: 900, zakat: 0, months: 6, provision_needed: 0, provision_booked: 0 })).toEqual([]);
  });
});

describe("explicit lines for year-end entries", () => {
  it("recognises depreciation, accumulated depreciation, end-of-service and the doubtful-debt provision", () => {
    expect(defaultLine({ id: 1, code: "5301", name: "مصروف إهلاك السيارات" })).toBe("depreciation");
    expect(defaultLine({ id: 2, code: "1102", name: "مجمع إهلاك السيارات" })).toBe("accumulated_depreciation");
    expect(defaultLine({ id: 3, code: "2301", name: "مخصص مكافأة نهاية الخدمة" })).toBe("eosb");
    expect(defaultLine({ id: 4, code: "1205", name: "مخصص الديون المشكوك فيها" })).toBe("ar_provision");
  });
  it("depreciation is an operating expense in the books' profit", () => {
    const acc = [...A, { id: 10, code: "5301", name: "مصروف إهلاك" }, { id: 11, code: "1102", name: "مجمع الإهلاك" }];
    const l = [...lines, e(9, "2026-09-30", 10, 50, 0), e(9, "2026-09-30", 11, 0, 50)];
    expect(bookPL(acc, l, "2026-09-01", "2026-09-30")).toMatchObject({ opex: 250, net: 250 });
  });
});
