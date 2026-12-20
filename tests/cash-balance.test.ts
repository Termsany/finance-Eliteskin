import { beforeEach, describe, expect, it, vi } from "vitest";

type Acc = { id: number; code: string; name: string; balance: number | null; debit_total: number | null; credit_total: number | null };
const state: { accts: Acc[] | Error; je: Array<{ id: number; code: string; name: string; balance: number }> | Error; settings: { cash_balance: number | null; cash_as_of: string | null } | undefined } =
  { accts: [], je: [], settings: undefined };
vi.mock("@/lib/db", () => ({
  pool: { connect: vi.fn() },
  query: vi.fn(async (sql: string) => {
    if (/FROM daftra_journal_entries/.test(sql)) { if (state.je instanceof Error) throw state.je; return { rows: state.je }; }
    if (/FROM daftra_accounts/.test(sql)) { if (state.accts instanceof Error) throw state.accts; return { rows: state.accts }; }
    return { rows: [] };
  }),
}));
vi.mock("@/lib/fin-settings", () => ({ finSettings: vi.fn(async () => state.settings) }));
import { cashBalance } from "@/lib/cash-balance";

const acc = (o: Partial<Acc>): Acc => ({ id: 1, code: "120201", name: "بنك", balance: null, debit_total: null, credit_total: null, ...o });

describe("cash balance (item 1): each bank account 1202 on its own source", () => {
  beforeEach(() => { state.accts = []; state.je = []; state.settings = undefined; });

  it("adds an account with a mirrored balance to another known only by debit − credit (100 + 80 − 30 = 150)", async () => {
    state.accts = [acc({ id: 1, code: "120201", balance: 100 }), acc({ id: 2, code: "120202", name: "بنك آخر", debit_total: 80, credit_total: 30 })];
    const c = await cashBalance();
    expect(c.total).toBe(150);
    expect(c.accounts.map(a => [a.code, a.balance, a.basis])).toEqual([["120201", 100, "balance"], ["120202", 50, "debit_credit"]]);
  });

  it("falls back to the journal entries only for the account that has neither", async () => {
    state.accts = [acc({ id: 1, code: "120201", balance: 100 }), acc({ id: 3, code: "120203", name: "بنك ثالث" })];
    state.je = [{ id: 3, code: "120203", name: "بنك ثالث", balance: 25 }];
    const c = await cashBalance();
    expect(c.total).toBe(125);
    expect(c.accounts.find(a => a.code === "120203")?.basis).toBe("entries");
  });

  it("does not count a parent and its children twice, and keeps the treasury out", async () => {
    state.accts = [acc({ id: 10, code: "1202", name: "البنوك", balance: 300 }), acc({ id: 1, code: "120201", balance: 100 }), acc({ id: 2, code: "120202", balance: 200 })];
    const c = await cashBalance();
    expect(c.total).toBe(300);
    expect(c.accounts.map(a => a.code)).toEqual(["120201", "120202"]);
  });

  it("tells a zero balance from an account with no data", async () => {
    state.accts = [acc({ id: 1, code: "120201", balance: 0 }), acc({ id: 2, code: "120202", name: "بلا بيانات" })];
    const c = await cashBalance();
    expect(c.total).toBe(0); expect(c.source).toBe("daftra");
    expect(c.missing).toEqual([{ code: "120202", name: "بلا بيانات" }]);
  });

  it("reports a failed read instead of reading it as no bank accounts (and does not fall back to the hand-entered figure)", async () => {
    state.accts = new Error("db down"); state.settings = { cash_balance: 999, cash_as_of: "2026-01-01" };
    const c = await cashBalance();
    expect(c.total).toBeNull(); expect(c.error).toBeTruthy(); expect(c.source).toBeNull();
  });

  it("uses the hand-entered figure only when the read succeeded and Daftra has no bank account", async () => {
    state.settings = { cash_balance: 500, cash_as_of: "2026-12-01" };
    const c = await cashBalance();
    expect(c).toMatchObject({ total: 500, source: "manual", error: null });
  });
});
