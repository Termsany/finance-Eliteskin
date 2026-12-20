import { describe, expect, it } from "vitest";
import { ledgerEntries, type LedgerLine, type Voucher } from "@/lib/expenses-ledger";
import { mapCash } from "@/lib/daftra";

const codes: Record<number, string> = { 10: "5214", 11: "5213", 12: "514", 20: "333", 30: "2101" };
const codeOf = (id: number) => codes[id];
const line = (o: Partial<LedgerLine>): LedgerLine => ({ id: 1, entry_id: 1, date: "2026-03-10", account_id: 10, debit: 0, credit: 0, description: "", entity_type: "0", entity_id: null, ...o });
const v = (o: Partial<Voucher>): Voucher => ({ id: 1, date: "2026-03-10", amount: 100, tax: 0, account_id: 10, vendor: "", note: "", ...o });

describe("expenses from the ledger", () => {
  it("counts manual entries and reversals on expense accounts, as the income statement does", () => {
    const vouchers = [v({ id: 7, amount: 1000, account_id: 10, note: "رواتب" })];
    const out = ledgerEntries([
      line({ id: 1, entry_id: 1, debit: 1000, entity_type: "expense", entity_id: 7, description: "مصروف #000007\r\nرواتب" }),
      line({ id: 1, entry_id: 2, credit: 1000, description: "إلغاء رواتب الشهر السابق" }),
      line({ id: 1, entry_id: 3, debit: 1500, description: "رواتب الشهر مستحقة" }),
      line({ id: 2, entry_id: 3, account_id: 30, credit: 1500 }),
    ], vouchers, codeOf);
    expect(out.reduce((s, e) => s + e.amount, 0)).toBe(1500);
    expect(out.find(e => e.id === 7)).toMatchObject({ amount: 1000, note: "رواتب", from: "ledger" });
    expect(out.filter(e => e.id < 0).map(e => e.note)).toEqual(["إلغاء رواتب الشهر السابق", "رواتب الشهر مستحقة"]);
  });

  it("matches a voucher line by date, account and amount before its id is synced", () => {
    const out = ledgerEntries([line({ debit: 100, entity_type: "expense", description: "مصروف #000009\r\nرسوم" })], [v({ id: 9, amount: 100, note: "رسوم تحويل" })], codeOf);
    expect(out).toEqual([expect.objectContaining({ id: 9, note: "رسوم تحويل" })]);
  });

  it("keeps vouchers on non-expense accounts as they are, and leaves out closing entries", () => {
    const out = ledgerEntries([line({ debit: 0, credit: 500, entity_type: "financial_year_closing" })],
      [v({ id: 4, account_id: 20, amount: 900 }), v({ id: 5, account_id: 10, amount: 100 })], codeOf);
    expect(out).toEqual([expect.objectContaining({ id: 4, amount: 900, from: "voucher" })]);
  });

  it("takes the tax off a voucher's amount even when it is not marked included", () => {
    expect(mapCash({ id: "3", amount: "115", tax1_amount: "15", tax1_included: "0", date: "2026-01-01" }, "expense")).toMatchObject({ amount: 100, tax: 15 });
  });
});
