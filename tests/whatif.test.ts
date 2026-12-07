import { describe, expect, it } from "vitest";
import type { CashBasis, Opts } from "@/lib/forecast";
import { approval, cleanDecision, decisionMonths, simulate, template } from "@/lib/whatif";

const b: CashBasis = { today: "2027-01-10", opening: 100000, ar: [], ap: [], offsets: {}, collect: 1, lag_in: 0, lag_out: 0, gm: 0.4, usual_opex: 20000,
  spent_this_month: 0, sold_this_month: 0, additions: {}, vat_filing: "monthly", vat_open: {} };
const o: Opts = { collect: 1, gm: 0.4, usual_opex: 20000 };
const sales = { "2027-01": 50000 };

describe("what-if decisions", () => {
  it("ramps the sales and spreads an asset", () => {
    const d = { ...template("rep", "2027-02", 2), monthly: 8000, sales: 40000, ramp: 4 };
    const m = decisionMonths(d, ["2027-01", "2027-02", "2027-03", "2027-05", "2027-06"], 0.4);
    expect(m.map(x => x.sales)).toEqual([0, 10000, 20000, 40000, 40000]);
    expect(m[1].profit).toBe(10000 * 0.4 - 200 - 8000);
    const a = decisionMonths({ ...template("asset", "2027-01", 0), once: 60000, life: 60 }, ["2027-01", "2027-02"], 0.4);
    expect(a.map(x => x.profit)).toEqual([-1000, -1000]);
  });
  it("leaves the plan alone with an empty decision and shows a pure cost", () => {
    const empty = simulate(b, o, sales, [], 0, [template("fixed", "2027-02", 0)], "2027-12");
    expect(empty.sims[0].rows.every(r => r.diff === 0)).toBe(true);
    expect(empty.sims[0].payback).toBe("يناير 2027");
    const rent = simulate(b, o, sales, [], 0, [{ ...template("fixed", "2027-02", 0), monthly: 5000 }], "2027-06").sims[0];
    expect(rent.rows[1].diff).toBe(-5000);
    expect(rent.rows[11].diff).toBe(-55000);
    expect(rent.profit_year).toBe(-25000);
    expect(rent.payback).toBeNull();
    expect(rent.breakeven).toBe(12500);          // 5,000 ÷ 40% margin
  });
  it("pays back a campaign that sells, and needs an injection when it dips under the floor", () => {
    const camp = { ...template("campaign", "2027-02", 0), once: 30000, sales: 50000, sales_months: 3 };
    const s = simulate(b, o, sales, [], 0, [camp], "2027-12").sims[0];
    // a month of extra sales: 57,500 in, 34,500 for the goods; its VAT (3,000) is paid the month after
    expect(s.rows[1].diff).toBe(-30000 + 23000);
    expect(s.rows[2].diff).toBe(-7000 + 23000 - 3000);
    expect(s.payback).toBe("مارس 2027");
    expect(s.profit_12).toBe(3 * 20000 - 30000);
    // a floor just under the plan's February: the plan stays above it then, the campaign's outlay takes the balance under it
    const floor = s.rows[1].base - 3000;
    const tight = simulate(b, o, sales, [], floor, [camp], "2027-12");
    expect(tight.sims[0].below?.label).toBe("فبراير 2027");
    expect(tight.base.below?.label).not.toBe("فبراير 2027");
    expect(tight.sims[0].inject).toBeGreaterThanOrEqual(4000);
  });
  it("takes the goods of a new product from the stock bought upfront", () => {
    const p = { ...template("product", "2027-02", 0), once: 23000, sales: 10000, ramp: 1, gm: 50 };
    const s = simulate(b, o, sales, [], 0, [p], "2027-12").sims[0];
    // month 1: stock 23,000 paid and the goods (5,750) taken from it; sales in 11,500; its VAT is paid the month after
    expect(s.rows[1].diff).toBe(-11500);
    expect(s.breakeven).toBeNull();
    expect(decisionMonths(p, ["2027-02"], 0.4)[0].profit).toBe(5000);
  });
  it("approves into expected expenses and forecast sales", () => {
    const d = { ...template("rep", "2027-02", 2), monthly: 8000, months: 6, once: 3000, sales: 20000, ramp: 2 };
    const a = approval(d, "2027-01-10", ["2027-01", "2027-02", "2027-03"], 0.4);
    expect(a.exps).toEqual([{ name: "مندوب جديد", cat: "مرتبات", amount: 8000, type: "temp", start: "2027-02", end: "2027-07", note: "من «ماذا لو»" },
      { name: "مندوب جديد", cat: "مرتبات", amount: 3000, type: "once", date: "2027-02-01", note: "من «ماذا لو»" }]);
    expect(a.sales).toEqual({ "2027-02": 10000, "2027-03": 20000 });
  });
  it("cleans what the page sends", () => {
    expect(cleanDecision({ kind: "x", start: "2027-01" })).toBeNull();
    expect(cleanDecision({ kind: "rep", start: "2027-01", monthly: -5, gm: "", comm: 90, ramp: 0 })).toMatchObject({ monthly: 0, gm: null, comm: 50, ramp: 1, name: "مندوب جديد" });
  });
});
