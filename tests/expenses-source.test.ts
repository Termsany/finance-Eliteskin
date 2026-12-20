import { describe, expect, it, vi } from "vitest";
const fail = { journal: false };
vi.mock("@/lib/db", () => ({ pool: { connect: vi.fn() }, query: vi.fn(async (sql: string) => {
  if (/FROM daftra_journal_entries/.test(sql)) { if (fail.journal) throw new Error("db down"); return { rows: [] }; }
  return { rows: [] };
}) }));
vi.mock("@/lib/settings", () => ({ getSetting: vi.fn(async () => null), setSetting: vi.fn() }));
vi.mock("@/lib/fin-settings", () => ({ finSettings: vi.fn(async () => ({ books_start: null })) }));
import { loadExpenses } from "@/lib/expenses-data";

describe("expense source (item 6)", () => {
  it("with no journal lines synced, the vouchers are the source", async () => {
    fail.journal = false;
    expect((await loadExpenses("2026-12-20")).source).toBe("vouchers");
  });
  it("a failed read of the journal is an error, not a silent switch to the vouchers", async () => {
    fail.journal = true;
    await expect(loadExpenses("2026-12-20")).rejects.toThrow();
  });
});
