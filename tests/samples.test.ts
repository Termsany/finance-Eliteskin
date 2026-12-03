import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  query: vi.fn(),
  pool: { connect: vi.fn() },
}));

vi.mock("@/lib/budgets", () => ({ productBudget: vi.fn() }));

import { query } from "@/lib/db";
import { productBudget } from "@/lib/budgets";
import { productUnitsSold, ensureBudget, repMonthSummary, PROMO_LABELS } from "@/lib/samples";

const mockQuery = vi.mocked(query);

describe("samples — productUnitsSold", () => {
  it("sums units from invoice items net of refund ratio", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ units: "150.000", sales: "45000.00" }], command: "", rowCount: 1, oid: 0, fields: [] });
    const r = await productUnitsSold(1, "2026-10");
    expect(r.units).toBe(150);
    expect(r.sales).toBe(45000);
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("daftra_invoice_items"), [1, "2026-10"]);
  });
});

describe("samples — ensureBudget", () => {
  it("is the monthly budget of the rep's product", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1, product_id: "42" }], command: "", rowCount: 1, oid: 0, fields: [] });
    vi.mocked(productBudget).mockResolvedValueOnce({ prev_units: 200, prev_sales: 60000, unit_cost: 300, sample_pct: 3, promo_pct: 5, sample_budget: 8, promo_budget: 3000 } as never);
    const b = await ensureBudget(1, "2026-11");
    expect(productBudget).toHaveBeenCalledWith(42, "2026-11");
    expect(b.sample_budget).toBe(8);   // the owner's figure wins over 200 × 3% = 6
    expect(b.promo_budget).toBe(3000);
  });

  it("is empty for a rep without a product", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 2, product_id: null }], command: "", rowCount: 1, oid: 0, fields: [] });
    const b = await ensureBudget(2, "2026-11");
    expect(b.sample_budget).toBe(0);
    expect(b.promo_budget).toBe(0);
  });
});

describe("samples — repMonthSummary", () => {
  it("returns budget with used amounts", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1, product_id: "42" }], command: "", rowCount: 1, oid: 0, fields: [] }); // rep
    vi.mocked(productBudget).mockResolvedValueOnce({ prev_units: 100, prev_sales: 30000, unit_cost: 300, sample_pct: 3, promo_pct: 5, sample_budget: 3, promo_budget: 1500 } as never);
    mockQuery.mockResolvedValueOnce({ rows: [{ total: "2.000" }], command: "", rowCount: 1, oid: 0, fields: [] }); // samples used units
    mockQuery.mockResolvedValueOnce({ rows: [{ total: "600.00" }], command: "", rowCount: 1, oid: 0, fields: [] }); // samples used cost
    mockQuery.mockResolvedValueOnce({ rows: [{ total: "800.00" }], command: "", rowCount: 1, oid: 0, fields: [] }); // promo used

    const s = await repMonthSummary(1, "2026-11");
    expect(s.samples.budget_units).toBe(3);
    expect(s.samples.used_units).toBe(2);
    expect(s.samples.used_cost).toBe(600);
    expect(s.promo.budget_amount).toBe(1500);
    expect(s.promo.used_amount).toBe(800);
  });
});

describe("samples — PROMO_LABELS", () => {
  it("has all four types", () => {
    expect(Object.keys(PROMO_LABELS)).toEqual(["pms", "lunch", "rtd", "other"]);
    expect(PROMO_LABELS.lunch).toBe("دعوة غداء");
  });
});
