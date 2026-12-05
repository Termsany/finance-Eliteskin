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
