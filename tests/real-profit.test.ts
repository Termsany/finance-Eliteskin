import { describe, expect, it } from "vitest";
import { invoiceDays, realProfit, NO_REP, type ProfitInput } from "@/lib/profitability";
import type { ProfitLine } from "@/lib/finance";

const line = (inv: number, client_id: number, key: string, net: number, cogs: number | null, date = "2026-01-10"): ProfitLine =>
  ({ inv, date, client_id, client: `عميل ${client_id}`, key, product_id: Number(key.slice(1)), item: `صنف ${key}`, net, cogs });

const base = (over: Partial<ProfitInput> = {}): ProfitInput => ({
  from: "2026-01-01", to: "2026-01-31", today: "2026-04-10",
  lines: [line(1, 10, "p1", 1000, 600), line(1, 10, "p2", 1000, 500), line(2, 20, "p1", 2000, 1200)],
  invoices: [{ id: 1, date: "2026-01-10", due_days: 60, owed: 2300, unpaid: 0 }, { id: 2, date: "2026-01-10", due_days: 60, owed: 2300, unpaid: 2300 }],
  payments: [{ invoice_id: 1, date: "2026-02-09", amount: 2300 }],
  samples: [], sample_shares: [], deals: [], promo: [],
  owners: { p1: "مندوب أ", p2: "مندوب ب" }, names: {}, comm: {},
  money_pct: 0, opex_pct: 10, ...over,
});

describe("days money is tied up in an invoice", () => {
  it("counts each payment from the invoice date, the unpaid part to today, and an undated paid part at its due date", () => {
    expect(invoiceDays({ id: 1, date: "2026-01-01", due_days: 60, owed: 1000, unpaid: 400 }, [{ invoice_id: 1, date: "2026-01-31", amount: 300 }], "2026-03-02"))
      .toEqual({ weighted: 300 * 30 + 400 * 60 + 300 * 60, amount: 1000 });
  });
});

describe("real profit", () => {
  it("is gross profit when nothing else is recorded, and sums the same in every view", () => {
    const r = realProfit(base());
    expect(r.clients.total.profit).toBe(1700);
    expect(r.products.total.profit).toBe(1700);
    expect(r.reps.total.profit).toBe(1700);
    expect(r.reps.rows.map(x => x.name).sort()).toEqual(["مندوب أ", "مندوب ب"]);
  });

  it("charges the cost of money by the days to collect, and flags a slow payer", () => {
    const r = realProfit(base({ money_pct: 36.5 }));                    // 0.1% a day
    const fast = r.clients.rows.find(c => c.key === "c10")!, slow = r.clients.rows.find(c => c.key === "c20")!;
    expect(fast.money).toBeCloseTo(2300 * 30 * 0.001, 2);              // paid after 30 days
    expect(slow.money).toBeCloseTo(2300 * 90 * 0.001, 2);              // unpaid for 90 days to today
    expect(fast.days).toBe(30); expect(slow.days).toBe(90);
    const slower = realProfit(base({ money_pct: 36.5, today: "2026-05-10" })).clients.rows.find(c => c.key === "c20")!;
    expect(slower.level).toBe("slow");
  });

  it("charges commission per product, deals to the deal's customer and rep promo to the rep's products", () => {
    const r = realProfit(base({ comm: { p2: 5 }, deals: [{ client_ids: [20], start: "2026-01-01", months: 2, cost: 590 }], promo: [{ rep: "مندوب ب", amount: 100 }] }));
    const c20 = r.clients.rows.find(c => c.key === "c20")!;
    expect(c20.deals).toBeCloseTo(590 * 31 / 59, 2);                    // January's share of a two-month deal
    expect(r.products.rows.find(p => p.key === "p2")).toMatchObject({ comm: 50, promo: 100 });
    expect(r.clients.unassigned.promo).toBe(100);                       // promo is not any one customer's cost
    expect(r.clients.total.profit).toBeCloseTo(r.products.total.profit, 2);
  });

  it("shares a product's samples among the customers who received it, else leaves them on the product", () => {
    const r = realProfit(base({ samples: [{ product_id: 1, cost: 300, client_id: null }, { product_id: 3, cost: 50, client_id: null }],
      sample_shares: [{ product_id: 1, client_id: 10, units: 1 }, { product_id: 1, client_id: 20, units: 2 }], names: { p3: "صنف بلا مبيعات" } }));
    expect(r.clients.rows.find(c => c.key === "c10")!.samples).toBe(100);
    expect(r.clients.rows.find(c => c.key === "c20")!.samples).toBe(200);
    expect(r.clients.unassigned.samples).toBe(50);
    expect(r.products.rows.find(p => p.key === "p3")).toMatchObject({ name: "صنف بلا مبيعات", samples: 50, level: "loss" });
    expect(r.reps.rows.find(x => x.name === NO_REP)!.samples).toBe(50);
  });

  it("classifies weak and losing lines and says when the cost is unknown", () => {
    const r = realProfit(base({ lines: [line(1, 10, "p1", 1000, 950), line(1, 10, "p2", 1000, 1100), line(2, 20, "p1", 1000, null)] }));
    const p = (k: string) => r.products.rows.find(x => x.key === k)!;
    expect(p("p2").level).toBe("loss");
    expect(p("p1").cost_known).toBe(false);
    expect(r.clients.rows.find(c => c.key === "c20")!.why).toContain("غير معروفة");
    expect(realProfit(base({ lines: [line(1, 10, "p1", 1000, 950)] })).products.rows[0].level).toBe("weak");   // 5% < overheads 10%
  });

  it("takes a return off the customer and product it came from", () => {
    const r = realProfit(base({ lines: [...base().lines, line(1, 10, "p1", -500, -300, "2026-01-20")] }));
    expect(r.products.rows.find(p => p.key === "p1")!.net).toBe(2500);
    expect(r.clients.rows.find(c => c.key === "c10")!.profit).toBe(700);
  });
});
