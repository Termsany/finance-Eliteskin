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
