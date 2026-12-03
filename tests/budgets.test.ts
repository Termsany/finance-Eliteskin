import { describe, it, expect } from "vitest";
import { computeBudget, frozenBy, FREEZE_DAY } from "@/lib/budgets";

describe("budgets — computeBudget", () => {
  it("samples = units sold × sample %, promotion = net sales × promotion %", () => {
    expect(computeBudget(200, 60000, 3, 5)).toEqual({ sample_units: 6, promo_amount: 3000 });
    expect(computeBudget(0, 0, 3, 5)).toEqual({ sample_units: 0, promo_amount: 0 });
    expect(computeBudget(37, 1234.5, 2.5, 4)).toEqual({ sample_units: 0.925, promo_amount: 49.38 });
  });
});

describe("budgets — frozenBy", () => {
  it("follows late invoices until the freeze day, then stays fixed", () => {
    expect(FREEZE_DAY).toBe(7);
    expect(frozenBy("2026-12", "2026-12-01")).toBe(false);
    expect(frozenBy("2026-12", "2026-12-06")).toBe(false);
    expect(frozenBy("2026-12", "2026-12-07")).toBe(true);
    expect(frozenBy("2026-11", "2026-12-01")).toBe(true);   // a past month is fixed
    expect(frozenBy("2027-01", "2026-12-20")).toBe(false);  // a coming month is not
  });
});
