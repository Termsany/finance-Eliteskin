import { describe, expect, it } from "vitest";
import { analyze, type XEntry } from "@/lib/expenses";

const e = (o: Partial<XEntry>): XEntry => ({ id: 1, date: "2026-03-10", amount: 100, tax: 0, account_id: 1, account: "حساب", code: "5201", vendor: "", note: "", treatment: "opex", cat: "other", ...o });

describe("where the money goes: every expense account", () => {
  it("lists operating and cost-of-sales accounts with their share of the whole, and keeps excluded ones apart", () => {
    const rows = [
      e({ id: 1, account_id: 1, account: "رواتب", code: "5214", amount: 6000, cat: "salaries" }),
      e({ id: 2, account_id: 2, account: "عينات", code: "514", amount: 3000, treatment: "cogs" }),
      e({ id: 3, account_id: 3, account: "تسويق", code: "5208", amount: 1000, cat: "marketing" }),
      e({ id: 4, account_id: 1, account: "رواتب", code: "5214", amount: -1000, cat: "salaries" }),
      e({ id: 5, account_id: 9, account: "مسحوبات", code: "333", amount: 5000, treatment: "exclude" }),
    ];
    const a = analyze(rows, "2026-03-01", "2026-03-31", "2026-04-02", {});
    expect(a.spent).toBe(9000);
    expect(a.accounts.map(x => [x.account, x.amount, x.share])).toEqual([["رواتب", 5000, 55.56], ["عينات", 3000, 33.33], ["تسويق", 1000, 11.11]]);
    expect(a.excluded_accounts).toEqual([expect.objectContaining({ account: "مسحوبات", amount: 5000 })]);
  });
});
