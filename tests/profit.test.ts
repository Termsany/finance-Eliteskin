import { describe, expect, it } from "vitest";
import { moneyNow, productProfit, profitChange, waterfall, type CatAmt } from "@/lib/profit";

const cat = (c: string, amount: number, prev = 0): CatAmt => ({ cat: c, label: c === "salaries" ? "الرواتب" : c === "rent" ? "الإيجار" : "التسويق", color: "#000", amount, prev });

describe("profit waterfall", () => {
  it("steps from sales to net and always adds up, even when some expenses are not split", () => {
    const s = waterfall({ sales: 100000, cogs: 60000, gross: 40000, opex: 30000, other_income: 2000, net: 12000 }, [cat("salaries", 20000), cat("rent", 7000)]);
    expect(s.map(x => x.key)).toEqual(["sales", "cogs", "gross", "cat:salaries", "cat:rent", "unsorted", "other", "net"]);
    expect(s.find(x => x.key === "unsorted")).toMatchObject({ amount: 3000, from: 13000, to: 10000 });
    expect(s.find(x => x.key === "other")?.to).toBe(12000);
    expect(s.at(-1)?.to).toBe(12000);
  });
});

describe("why profit changed", () => {
  it("splits the change into volume, margin and each expense heading, adding up exactly", () => {
    const prev = { sales: 100000, cogs: 60000, gross: 40000, opex: 30000, other_income: 0, net: 10000 };
    const cur = { sales: 80000, cogs: 52000, gross: 28000, opex: 34000, other_income: 1000, net: -5000 };
    const r = profitChange(cur, prev, [cat("salaries", 20000, 20000), cat("marketing", 12000, 8000)])!;
    expect(r.delta).toBe(-15000);
    expect(r.drivers.reduce((s, d) => s + d.amount, 0)).toBeCloseTo(-15000, 6);
    expect(r.drivers.find(d => d.key === "volume")?.amount).toBe(-8000);      // −20,000 × 40%
    expect(r.drivers.find(d => d.key === "margin")?.amount).toBe(-4000);      // 80,000 × (35% − 40%)
    expect(r.drivers.find(d => d.key === "cat:marketing")?.amount).toBe(-4000);
    expect(r.drivers.find(d => d.key === "cat:salaries")).toBeUndefined();   // unchanged
    expect(r.main?.key).toBe("volume");
    expect(r.summary).toContain("انخفض صافي الربح 15,000");
  });

  it("says nothing when there is no earlier period", () => {
    expect(profitChange({ sales: 1, cogs: 0, gross: 1, opex: 0, other_income: 0, net: 1 }, null, [])).toBeNull();
  });
});

describe("product profit", () => {
  it("ranks by profit and explains a loss, a product that does not cover its expenses, and an unknown cost", () => {
    const rows = [
      { name: "أ", qty: 100, net: 50000, cogs: 20000, gross: 30000, margin: 60, cost_known: true },
      { name: "ب", qty: 10, net: 1000, cogs: 1500, gross: -500, margin: -50, cost_known: true },
      { name: "ج", qty: 50, net: 40000, cogs: 32000, gross: 8000, margin: 20, cost_known: true },
      { name: "د", qty: 5, net: 9000, cogs: 0, gross: 9000, margin: null, cost_known: false },
    ];
    const r = productProfit(rows, [], 25000, 100000);                          // expenses are 25% of sales
    expect(r.lines.map(l => l.name)).toEqual(["أ", "د", "ج", "ب"]);
    expect(r.lines.find(l => l.name === "ب")).toMatchObject({ level: "loss", price: 100, cost: 150 });
    expect(r.lines.find(l => l.name === "ج")).toMatchObject({ level: "weak", opex_share: 10000, after_opex: -2000 });
    expect(r.lines.find(l => l.name === "د")?.level).toBe("unknown");
    expect(r.losing).toBe(1);
    expect(r.loss).toBe(-500);
  });
});

describe("where the money is", () => {
  it("adds cash, receivables and stock, less suppliers after offsets and VAT", () => {
    const r = moneyNow({ cash: 40000, ar: 90000, ar_overdue: 30000, stock: 50000, ap: 70000, offsets: 10000, vat: 8000 });
    expect(r.have).toBe(180000);
    expect(r.owe).toBe(68000);
    expect(r.net).toBe(112000);
    expect(r.quick).toBe(-28000);                                               // today's cash alone does not cover what is owed
    expect(moneyNow({ cash: null, ar: 0, ar_overdue: 0, stock: 0, ap: 5000, offsets: 9000, vat: -100 }).owe).toBe(0);
  });
});
