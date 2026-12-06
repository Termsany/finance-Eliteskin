import { describe, expect, it } from "vitest";
import { weekOf } from "@/lib/collections";

describe("weekOf", () => {
  const today = "2026-12-07";
  it("puts past dues in overdue and today in this week", () => {
    expect(weekOf("2026-12-06", today)).toBe("late");
    expect(weekOf("2026-12-07", today)).toBe("w1");
  });
  it("splits the following weeks at 7, 14 and 21 days", () => {
    expect(weekOf("2026-12-14", today)).toBe("w1");
    expect(weekOf("2026-12-15", today)).toBe("w2");
    expect(weekOf("2026-12-21", today)).toBe("w2");
    expect(weekOf("2026-12-28", today)).toBe("w3");
    expect(weekOf("2026-12-29", today)).toBe("later");
  });
});
