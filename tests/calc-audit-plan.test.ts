import { describe, expect, it } from "vitest";
import { addMonth, fiscalMonths, learnLift, seasonFrac, splitGoal } from "@/lib/goal";
import { yearSales } from "@/lib/opex-budget";
import { analyze, type XEntry } from "@/lib/expenses";
import { rateCustomer } from "@/lib/fin-rating";

describe("calculation audit: planning", () => {
  it("keeps the goal's margin to four decimals, so a re-split gives the same sales", () => {
    const months = fiscalMonths("2027-01-15", 1), none = { ramadan: 0, adha: 0, yearend: 0 };
    const a = splitGoal(600000, months, 0.437, 100000, none);
    expect(a.gm).toBe(0.437);
    expect(splitGoal(a.total, a.months, a.gm, a.opex, a.lift).sales).toBe(a.sales);
  });

  it("measures a season against ordinary months: a season with no effect learns no lift", () => {
    // 24 months: 100,000 ordinary, 150,000 in the year-end months
    const hist = Array.from({ length: 24 }, (_, i) => { const m = addMonth("2025-01", i); return { m, sales: 100000 * (1 + 0.5 * seasonFrac(m).yearend) }; });
    const l = learnLift(hist);
    expect(l.yearend).toBeCloseTo(0.5, 1);
    expect(Math.abs(l.ramadan ?? 0)).toBeLessThan(0.03);
    expect(Math.abs(l.adha ?? 0)).toBeLessThan(0.03);
  });

  it("scales a short history to a year for the goal check", () => {
    const months = Array.from({ length: 12 }, (_, i) => addMonth("2026-12", i - 12));
    const six = Object.fromEntries(months.slice(6).map(m => [m, 100000]));
    expect(yearSales(six, months)).toBe(1200000);
    expect(yearSales(Object.fromEntries(months.map(m => [m, 100000])), months)).toBe(1200000);
    expect(yearSales({}, months)).toBe(0);
  });

  it("sets a part-month's expenses against that part of the month's sales", () => {
    const e = (date: string, amount: number): XEntry => ({ id: 1, date, amount, tax: 0, account_id: 1, account: "رواتب", code: "5201", vendor: "", note: "", treatment: "opex", cat: "salaries" });
    const half = analyze([e("2026-11-20", 20000)], "2026-11-16", "2026-11-30", "2026-12-02", { "2026-11": 200000 });
    expect(half).toMatchObject({ sales: 100000, of_sales: 20, monthly_avg: 20000 });
    // thirty days across two months are one month, not two
    const across = analyze([e("2026-11-20", 20000)], "2026-11-16", "2026-12-15", "2026-12-20", { "2026-11": 200000, "2026-12": 310000 });
    expect(across).toMatchObject({ sales: 250000, monthly_avg: 20000 });
    expect(analyze([e("2026-11-20", 20000)], "2026-11-01", "2026-11-30", "2026-12-02", { "2026-11": 200000 })).toMatchObject({ sales: 200000, of_sales: 10 });
  });

  it("does not settle an invoice twice when one payment is linked and the next is not", () => {
    const docs = [{ id: 1, date: "2026-01-01", total: 1000 }, { id: 2, date: "2026-03-01", total: 1000 }];
    const r = rateCustomer(docs, [{ date: "2026-01-11", amount: 1000, invoice_id: 1 }, { date: "2026-03-11", amount: 1000, invoice_id: null }]);
    expect(r).toMatchObject({ avg_days: 10, paid_invoices: 2 });   // the second payment goes to the March invoice, not January's again
  });
});
