import { describe, expect, it } from "vitest";
import { accuracy, compareTerms, defaultOpts, expensesOf, extraSalesNeeded, forecast, forecastMonths, suggestInjection, vatDue, type CashBasis, type Injection } from "@/lib/forecast";

// a quiet company: 100,000 in the bank, 50,000 usual expenses a month, 40% gross margin, sales collected a month later
const basis = (p: Partial<CashBasis> = {}): CashBasis => ({ today: "2026-12-04", opening: 100000, ar: [], ap: [], offsets: {}, collect: 1, lag_in: 1, lag_out: 0,
  gm: 0.4, usual_opex: 50000, spent_this_month: 0, sold_this_month: 0, additions: {}, vat_filing: "monthly", vat_open: {}, ...p });
const none = {};

describe("cash forecast", () => {
  it("covers this month and the next six", () => {
    expect(forecastMonths("2026-12-04")).toEqual(["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]);
  });

  it("uses one expected-expenses figure: the usual expenses + the app's, this month only what Daftra doesn't have yet", () => {
    const b = basis({ spent_this_month: 30000, additions: { "2027-01": 8000 } });
    const o = defaultOpts(b);
    expect(expensesOf(b, o, "2026-12")).toBe(20000);
    expect(expensesOf(b, o, "2027-01")).toBe(58000);
    expect(expensesOf(b, defaultOpts(b, { opex: 40000 }), "2027-02")).toBe(40000);   // the owner's own figure
  });

  it("pays for the goods behind the forecast sales, and collects them with VAT a month later", () => {
    const b = basis({ usual_opex: 0 });
    const r = forecast(b, defaultOpts(b), { "2027-01": 100000, "2027-02": 0 }, []).shown;
    expect(r[1]).toMatchObject({ sales: 100000, goods: 69000, collections: 0 });          // 100,000 × 60% cost × 1.15
    expect(r[2]).toMatchObject({ collections: 115000, vat: 6000 });                      // 15% VAT on the 40% margin, paid next month
  });

  it("takes off what was already sold this month, and pays supplier invoices in full: open offsets are for information only", () => {
    const b = basis({ usual_opex: 0, sold_this_month: 30000, ap: [{ key: "id:7", party: "مورد", unpaid: 20000, due: "2026-11-20" }], offsets: { "id:7": 5000 } });
    const r = forecast(b, defaultOpts(b), { "2026-12": 50000 }, []).shown;
    expect(r[0].sales).toBe(20000);
    expect(r[0].suppliers).toBe(20000);
  });

  it("pays quarterly VAT the month after the quarter", () => {
    expect(vatDue("2026-11", "quarterly")).toBe("2027-01");
    expect(vatDue("2027-01", "quarterly")).toBe("2027-04");
    expect(vatDue("2026-11", "monthly")).toBe("2026-12");
    const b = basis({ usual_opex: 0, vat_filing: "quarterly", vat_open: { "2026-10": 3000, "2026-11": 2000, "2026-12": 1000 } });
    const r = forecast(b, defaultOpts(b), none, []).shown;
    expect(r[1].vat).toBe(6000);
    expect(r[0].vat + r[2].vat).toBe(0);
  });

  it("collects the open customer invoices at the collection rate: overdue over this month and next", () => {
    const b = basis({ usual_opex: 0, collect: 0.9, ar: [{ unpaid: 10000, due: "2026-11-01" }, { unpaid: 10000, due: "2027-02-10" }] });
    const r = forecast(b, defaultOpts(b), none, []).shown;
    expect([r[0].collections, r[1].collections, r[2].collections]).toEqual([4500, 4500, 9000]);
  });

  it("adds partner capital once, and financing with its instalments", () => {
    const b = basis({ usual_opex: 0 });
    const cap: Injection = { id: "a", month: "2027-01", amount: 60000, kind: "capital", n: 0, rate: 0, grace: 0 };
    expect(forecast(b, defaultOpts(b), none, [cap]).shown[1].balance).toBe(160000);
    const loan: Injection = { id: "b", month: "2027-01", amount: 60000, kind: "loan", n: 6, rate: 0, grace: 1 };
    const r = forecast(b, defaultOpts(b), none, [loan]).shown;
    expect([r[1].inject, r[2].installment, r[3].installment]).toEqual([60000, 0, 10000]);
  });

  it("suggests the smallest injection that keeps every month above the floor, and compares financing terms", () => {
    const b = basis(), o = defaultOpts(b);
    const s = suggestInjection(b, o, none, [], 0, "capital")!;
    expect(s).toMatchObject({ month: "2027-02", amount: 250000 });                         // January ends at exactly 0; 100,000 − 7 × 50,000
    const after = forecast(b, o, none, [{ id: "x", month: s.month, amount: s.amount, kind: "capital", n: 0, rate: 0, grace: 0 }]).shown;
    expect(Math.min(...after.map(r => r.balance))).toBeGreaterThanOrEqual(0);
    expect(suggestInjection(b, o, none, [], -1e9, "capital")).toBeNull();
    // with no sales, no financing can be repaid
    expect(compareTerms(b, o, none, [], 0, 10).every(t => !t.feasible)).toBe(true);
    // with sales that leave cash every month, a loan works and longer terms need a smaller instalment
    const t = compareTerms(b, o, Object.fromEntries(forecastMonths(b.today).map(m => [m, 200000])), [], 50000, 10).filter(x => x.feasible);
    if (t.length > 1) expect(t[0].installment).toBeGreaterThan(t.at(-1)!.installment);
  });

  it("says how much more to sell instead, and which months no sale reaches in time", () => {
    const b = basis({ lag_out: 1 });
    const r = extraSalesNeeded(b, defaultOpts(b), none, [], 10000);
    expect(r.blocked).toEqual(["يناير 2027"]);                                            // December's balance is fine; January's sales are collected only in February
    expect(r.amount).toBeGreaterThan(0);
  });

  it("compares closed forecast months with the actual sales", () => {
    expect(accuracy({ "2026-10": 100000, "2026-11": 80000, "2026-12": 1 }, { "2026-10": 90000, "2026-11": 88000 }, "2026-12-04"))
      .toEqual([{ m: "2026-10", label: "أكتوبر 2026", forecast: 100000, actual: 90000, diff: -10000, pct: -10 },
        { m: "2026-11", label: "نوفمبر 2026", forecast: 80000, actual: 88000, diff: 8000, pct: 10 }]);
  });
});
