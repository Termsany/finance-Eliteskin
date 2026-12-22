import { describe, expect, it } from "vitest";
import { matchBank, parseStatement } from "@/lib/bank-rec";

describe("bank reconciliation", () => {
  it("reads a statement with debit/credit columns in Arabic", () => {
    const p = parseStatement("التاريخ,البيان,مدين,دائن\n05/09/2026,تحويل من عميل,,\"1,150.00\"\n2026-09-07,رسوم بنكية,25,\n,سطر بلا تاريخ,1,\n");
    expect(p.rows).toEqual([{ date: "2026-09-05", description: "تحويل من عميل", amount: 1150 }, { date: "2026-09-07", description: "رسوم بنكية", amount: -25 }]);
    expect(p.skipped).toBe(1);
  });
  it("reads a single amount column with semicolons and brackets for negatives", () => {
    expect(parseStatement("Date;Description;Amount\n2026-09-01;Rent;(5,000)\n").rows[0].amount).toBe(-5000);
    expect(parseStatement("x,y\n1,2").error).toBeTruthy();
  });
  it("matches by amount within days and lists what is left on each side", () => {
    const m = matchBank(
      [{ date: "2026-09-05", description: "a", amount: 1150 }, { date: "2026-09-07", description: "fees", amount: -25 }],
      [{ date: "2026-09-03", entry_id: 1, description: "سند قبض", amount: 1150 }, { date: "2026-09-28", entry_id: 2, description: "شيك", amount: -800 }]);
    expect(m.matched.length).toBe(1); expect(m.matched[0].gap).toBe(2);
    expect(m.only_bank.map(x => x.amount)).toEqual([-25]);
    expect(m.only_books.map(x => x.amount)).toEqual([-800]);
  });
});

describe("statement with «المبلغ المدين» / «المبلغ الدائن» columns", () => {
  it("reads them as debit and credit, like «مدين» / «دائن»: a withdrawal is negative and a deposit is kept", () => {
    const want = parseStatement("التاريخ,البيان,مدين,دائن\n2026-09-07,سحب,500,\n2026-09-08,إيداع,,900\n").rows.map(r => r.amount);
    expect(want).toEqual([-500, 900]);
    const p = parseStatement("التاريخ,البيان,المبلغ المدين,المبلغ الدائن\n2026-09-07,سحب,500,\n2026-09-08,إيداع,,900\n");
    expect(p.rows.map(r => r.amount)).toEqual([-500, 900]); expect(p.skipped).toBe(0);
    expect(parseStatement("التاريخ;مبلغ مدين;مبلغ دائن\n2026-09-07;500;\n2026-09-08;;900\n").rows.map(r => r.amount)).toEqual([-500, 900]);
  });
  it("does the same for English Debit Amount / Credit Amount, in either order", () => {
    expect(parseStatement("Date,Description,Debit Amount,Credit Amount\n2026-09-07,ATM,500,\n2026-09-08,Transfer in,,900\n").rows.map(r => r.amount)).toEqual([-500, 900]);
    expect(parseStatement("Date,Credit Amount,Debit Amount\n2026-09-07,,500\n2026-09-08,900,\n").rows.map(r => r.amount)).toEqual([-500, 900]);
  });
  it("still reads one signed «المبلغ» column, also beside a balance column", () => {
    expect(parseStatement("التاريخ,البيان,المبلغ\n2026-09-07,سحب,-500\n2026-09-08,إيداع,900\n").rows.map(r => r.amount)).toEqual([-500, 900]);
    expect(parseStatement("Date,Amount,Balance\n2026-09-07,-500,1000\n").rows.map(r => r.amount)).toEqual([-500]);
  });
});
