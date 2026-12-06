import { describe, expect, it } from "vitest";
import { quarters, vatDeadline } from "@/lib/fmt";

describe("quarters", () => {
  it("lists the last four quarters ending with the current one, across a year", () => {
    const q = quarters("2026-02-10");
    expect(q.map(x => [x.from, x.to])).toEqual([["2025-04-01", "2025-06-30"], ["2025-07-01", "2025-09-30"], ["2025-10-01", "2025-12-31"], ["2026-01-01", "2026-03-31"]]);
    expect(q[3].label).toBe("الربع الأول 2026");
  });
});
describe("vatDeadline", () => {
  it("is the last day of the month after the quarter", () => {
    expect(vatDeadline("2026-12-31")).toBe("2027-01-31");
    expect(vatDeadline("2026-03-31")).toBe("2026-04-30");
  });
});
