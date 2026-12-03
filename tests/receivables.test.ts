import { describe, expect, it } from "vitest";
import { monthlyPlan } from "@/lib/collections";
import { beyondHabit, concentration, prioritize } from "@/lib/receivables";

const today = "2026-12-03";
const doc = (id: number, party: string, party_id: number, date: string, due: string, unpaid: number) => ({ id, no: `S${id}`, date, party, party_id, unpaid, due });
const plan = monthlyPlan([
  doc(1, "عيادة أ", 1, "2026-08-01", "2026-08-31", 11000),   // 94 days late
  doc(2, "عيادة ب", 2, "2026-10-20", "2026-11-19", 30000),   // 14 days late
  doc(3, "عيادة ج", 3, "2026-11-20", "2026-12-20", 50000),   // not due yet
  doc(4, "عيادة د", 4, "2026-10-01", "2026-10-31", 12000),   // 33 days late
], today, "2026-12");

describe("who to chase first", () => {
  it("weighs old debt above bigger but fresher debt, and skips money not yet due", () => {
    const top = prioritize(plan.parties, {}, today, "client");
    expect(top.map(t => t.party)).toEqual(["عيادة أ", "عيادة ب", "عيادة د"]);     // 11,000×3 = 33,000 · 30,000×1 · 12,000×1.6
    expect(top[0].reason).toContain("94");
  });
  it("moves up a customer who is later than their own habit", () => {
    const habits = { "id:2": { label: "ممتاز", avg_days: 10 } };
    const top = prioritize(plan.parties, habits, today, "client");
    expect(top[0].party).toBe("عيادة ب");
    expect(top[0].beyond_habit).toBe(34);                                            // invoice is 44 days old against a habit of 10
    expect(beyondHabit(plan.parties.find(p => p.key === "id:2")!, { label: "جيد", avg_days: 40 }, today)).toBeNull();
    expect(prioritize(plan.parties, habits, today, "supplier")[0].party).toBe("عيادة أ"); // habits are a customer matter
  });
  it("tells how few parties hold most of the late money", () => {
    expect(concentration(plan.parties)).toEqual({ parties: 2, of: 3, amount: 42000, pct: 79 });
    expect(concentration([])).toBeNull();
  });
});
