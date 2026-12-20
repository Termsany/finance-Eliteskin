import { describe, expect, it } from "vitest";
import { analyze, type XEntry } from "@/lib/expenses";

let id = 0;
const e = (date: string, amount: number, account: string, account_id: number, cat: XEntry["cat"], treatment: XEntry["treatment"] = "opex"): XEntry =>
  ({ id: ++id, date, amount, tax: 0, account_id, account, code: "5", vendor: "", note: "", treatment, cat });

describe("expenses page follows operating expenses only", () => {
  const all = [
    e("2026-03-05", 1000, "رواتب", 1, "salaries"), e("2026-04-05", 1000, "رواتب", 1, "salaries"), e("2026-05-05", 1000, "رواتب", 1, "salaries"),
    e("2026-06-05", 2600, "رواتب", 1, "salaries"),
    e("2026-06-10", 500, "إيجار", 2, "rent"), e("2026-05-10", 500, "إيجار", 2, "rent"),
    e("2026-06-12", 7000, "تكلفة البضاعة", 3, "other", "cogs"),
    e("2026-06-15", 300, "تحويل", 4, "other", "exclude"),
  ];
  const a = analyze(all, "2026-06-01", "2026-06-30", "2026-07-02", {});

  it("keeps cost of sales out of the entries list unless its account is opened", () => {
    expect(a.list.map(x => x.account)).toEqual(["إيجار", "رواتب"]);
    expect(a.cogs).toBe(7000);
    expect(analyze(all, "2026-06-01", "2026-06-30", "2026-07-02", {}, { account: 3 }).list.map(x => x.account)).toEqual(["تكلفة البضاعة"]);
    expect(analyze(all, "2026-06-01", "2026-06-30", "2026-07-02", {}, { account: 4 }).list.map(x => x.account)).toEqual(["تحويل"]);
  });

  it("lists the cost-of-sales accounts apart from the operating ones", () => {
    expect(a.cogs_accounts.map(x => [x.account, x.amount])).toEqual([["تكلفة البضاعة", 7000]]);
    expect(a.byCat.flatMap(c => c.accounts.map(x => x.account))).toEqual(["رواتب", "إيجار"]);
  });

  it("gives a heading-by-month table whose totals match the operating total, and marks an unusual month", () => {
    const sal = a.table.rows.find(r => r.cat === "salaries")!;
    expect(sal.cells.map(c => c.amount)).toEqual([1000, 1000, 1000, 2600]);
    expect(sal.cells.map(c => c.high)).toEqual([false, false, false, true]);
    expect(sal.total).toBe(5600);
    expect(a.table.months).toEqual(["2026-03", "2026-04", "2026-05", "2026-06"]);
    expect(a.table.totals).toEqual([1000, 1000, 1500, 3100]);
    expect(a.table.totals[3]).toBe(a.total);
    expect(a.table.rows.some(r => r.cells.some(c => c.amount === 7000))).toBe(false);
  });
});
