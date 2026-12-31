import { describe, expect, it } from "vitest";
import { depreciate, eosb, zakatEstimate } from "@/lib/registers";

describe("registers", () => {
  const car = { id: 1, name: "سيارة", cost: 60000, salvage: 0, life_months: 60, start: "2026-01-15" };
  it("depreciates straight-line by month", () => {
    const d = depreciate(car, "2026-01-01", "2026-12-31");
    expect(d.monthly).toBe(1000); expect(d.charge).toBe(12000); expect(d.accumulated).toBe(12000); expect(d.book_value).toBe(48000);
    expect(depreciate(car, "2027-07-01", "2027-09-30").charge).toBe(3000);
    expect(depreciate(car, "2032-01-01", "2032-12-31")).toMatchObject({ charge: 0, accumulated: 60000, done: true });
  });
  it("end of service: half a month for the first five years, a full month after", () => {
    expect(eosb({ id: 1, name: "a", salary: 10000, hired: "2024-01-01" }, "2026-01-01").amount).toBeCloseTo(10000, -2);
    expect(eosb({ id: 1, name: "a", salary: 10000, hired: "2018-01-01" }, "2026-01-01").amount).toBeCloseTo(55000, -2);
  });
  it("end of service stops growing on the day the employee leaves", () => {
    const e = { id: 1, name: "a", salary: 6000, hired: "2029-01-01", left_on: "2031-01-01" };
    expect(eosb(e, "2033-01-01")).toEqual(eosb({ ...e, left_on: null }, "2031-01-01"));
    expect(eosb(e, "2030-01-01")).toEqual(eosb({ ...e, left_on: null }, "2030-01-01"));
  });
  it("zakat base is never below the net profit", () => {
    expect(zakatEstimate({ equity: 500000, long_term_liabilities: 20000, net_fixed_assets: 120000, net_profit: 90000 }).base).toBe(400000);
    expect(zakatEstimate({ equity: 50000, long_term_liabilities: 0, net_fixed_assets: 120000, net_profit: 90000 })).toMatchObject({ base: 90000, min_profit: true });
    expect(zakatEstimate({ equity: 100000, long_term_liabilities: 0, net_fixed_assets: 0, net_profit: 0 }).zakat).toBeCloseTo(2577.68, 1);
  });
});
