import { describe, expect, it, vi } from "vitest";

// The attempt-limit reads must surface a database fault instead of answering "not blocked".
const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: (...a: unknown[]) => h.query(...a), pool: { connect: vi.fn() } }));
import { isRateLimited } from "@/lib/rate-limit";

describe("isRateLimited", () => {
  it("reports a block", async () => {
    h.query.mockResolvedValueOnce({ rows: [{ b: true }] });
    expect(await isRateLimited("login:direct")).toBe(true);
    h.query.mockResolvedValueOnce({ rows: [] });
    expect(await isRateLimited("login:direct")).toBe(false);
  });
  it("throws when the state cannot be read", async () => {
    h.query.mockRejectedValueOnce(new Error("synthetic"));
    await expect(isRateLimited("login:direct")).rejects.toThrow();
  });
});
