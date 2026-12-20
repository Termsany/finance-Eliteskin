import { describe, expect, it } from "vitest";
import { parseSpread, spreadEntries, stockAging } from "@/lib/period-tools";

describe("prepaid spreading", () => {
  it("splits an entry into equal months, VAT on the first", () => {
    const out = spreadEntries([{ id: 7, date: "2026-01-31", amount: 1000, tax: 150, note: "إيجار" }, { id: 8, date: "2026-01-05", amount: 50, tax: 0, note: "" }], parseSpread('{"7": 3, "8": 1}'));
    expect(out.map(e => [e.date, e.amount, e.tax])).toEqual([["2026-01-31", 333.33, 150], ["2026-02-28", 333.33, 0], ["2026-03-31", 333.34, 0], ["2026-01-05", 50, 0]]);
    expect(out[1].note).toBe("إيجار · قسط 2/3");
  });
});

describe("stock aging", () => {
  it("matches stock on hand to the newest purchases and provides for old stock", () => {
    const a = stockAging([{ key: "p1", name: "A", qty: 15, unit: 10 }], [
      { key: "p1", date: "2026-11-01", qty: 10 }, { key: "p1", date: "2025-08-01", qty: 4 }, { key: "p1", date: "2024-01-01", qty: 20 }], "2026-12-01", 24);
    expect(a.rows[0].buckets).toEqual([100, 0, 40, 10]);
    expect(a.provision).toBe(10);   // the one unit past its shelf life, in full
  });
});

describe("prepaid spreading in halalas (item 3)", () => {
  const one = (amount: number, n: number, tax = 0, date = "2026-01-31") => spreadEntries([{ id: 1, date, amount, tax, note: "" }], { 1: n });
  const cents = (xs: Array<{ amount: number }>) => xs.map(x => Math.round(x.amount * 100));
  it("spreads +0.30 over 60 months without a negative last part", () => {
    const out = one(0.3, 60), c = cents(out);
    expect(c.every(x => x >= 0)).toBe(true);
    expect(c.reduce((t, x) => t + x, 0)).toBe(30);
    expect(Math.max(...c) - Math.min(...c)).toBeLessThanOrEqual(1);
    expect(out.every(x => Number.isInteger(Math.round(x.amount * 100)) && Math.abs(x.amount * 100 - Math.round(x.amount * 100)) < 1e-9)).toBe(true);
  });
  it("keeps 1000 over 3 months as 333.33, 333.33, 333.34 with the VAT on the first, at month ends", () => {
    const out = one(1000, 3, 150);
    expect(out.map(e => [e.date, e.amount, e.tax])).toEqual([["2026-01-31", 333.33, 150], ["2026-02-28", 333.33, 0], ["2026-03-31", 333.34, 0]]);
  });
  it("handles negative amounts the same way (no sign flip, totals to the halala)", () => {
    expect(one(-1000, 3).map(e => e.amount)).toEqual([-333.33, -333.33, -333.34]);
    const c = cents(one(-0.3, 60));
    expect(c.every(x => x <= 0)).toBe(true); expect(c.reduce((t, x) => t + x, 0)).toBe(-30);
    expect(Math.max(...c) - Math.min(...c)).toBeLessThanOrEqual(1);
  });
  it("totals to the halala for awkward amounts", () => {
    for (const [a, n] of [[100.01, 7], [12345.67, 12], [0.07, 60], [-99.99, 11]] as const) {
      const c = cents(one(a, n));
      expect(c.reduce((t, x) => t + x, 0)).toBe(Math.round(a * 100));
      expect(Math.max(...c) - Math.min(...c)).toBeLessThanOrEqual(1);
    }
  });
});
