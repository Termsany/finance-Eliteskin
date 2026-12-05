import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { drift } from "@/lib/ledger-data";

describe("month close", () => {
  it("reports only kept figures that moved by a riyal or more", () => {
    const d = drift({ sales: 1000, net: 200, books_net: 180 }, { sales: 1000.4, net: 150, books_net: 180, cogs: 99 });
    expect(d).toEqual([{ field: "net", label: "صافي الربح (الفواتير)", kept: 200, now: 150, diff: -50 }]);
  });
});
