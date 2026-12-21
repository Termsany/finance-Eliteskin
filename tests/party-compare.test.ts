import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { compareBalance, ourBalanceOn, balanceAt } from "@/lib/party-compare";
import { statement, statementPeriod } from "@/lib/fin-books";
import { riyadhToday } from "@/lib/riyadh-day";

describe("party balance comparison (item 7)", () => {
  it("0.99 is not an exact match: it is within the stated tolerance, in halalas", () => {
    expect(compareBalance(1000.99, 1000)).toEqual({ diff: 0.99, diff_halalas: 99, state: "tolerance", tolerance: 1 });
    expect(compareBalance(1000, 1000).state).toBe("exact");
    expect(compareBalance(1001, 1000).state).toBe("different");
    expect(compareBalance(0.1 + 0.2, 0.3).state).toBe("exact");          // floating dust is not a difference
  });
  it("compares with our balance on the statement's date, or says it is today's", () => {
    const st = statement("supplier", [
      { id: 1, no: "P1", date: "2026-11-01", due_days: 30, status: 0, total: 1000, paid: 0, unpaid: 1000, refund: 0 },
      { id: 2, no: "P2", date: "2026-12-10", due_days: 30, status: 0, total: 500, paid: 0, unpaid: 500, refund: 0 }], [], "2026-12-20");
    expect(balanceAt(st.lines, "2026-11-30")).toBe(1000);
    expect(ourBalanceOn(st.lines, "2026-11-30", st.totals.open)).toEqual({ ours: 1000, basis: "at_date", moved_after: 1 });
    expect(ourBalanceOn(st.lines, "2026-12-15", st.totals.open)).toEqual({ ours: 1500, basis: "same_date", moved_after: 0 });
  });
  describe("the confirmation date is Riyadh's day", () => {
    afterEach(() => vi.useRealTimers());
    it("at 00:30 in Riyadh on 1 January it is already the new year (UTC still says 31 December)", () => {
      vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-31T21:30:00Z"));
      expect(new Date().toISOString().slice(0, 10)).toBe("2026-12-31");   // what the form used before
      expect(riyadhToday()).toBe("2027-01-01");
    });
    it("the supplier confirmation form starts from riyadhToday, not the UTC date", () => {
      const src = readFileSync("src/app/accounts/parties.tsx", "utf8");
      const form = src.slice(src.indexOf("function SupplierConfirm"));
      expect(form).toMatch(/useState\(riyadhToday\(\)\)/);
      expect(form).not.toMatch(/new Date\(\)\.toISOString\(\)/);
    });
  });
});

describe("open offsets stay information-only (#81) — never deducted twice", () => {
  const docs = [{ id: 1, no: "P1", date: "2026-11-01", due_days: 30, status: 0, total: 1000, paid: 0, unpaid: 1000, refund: 0 }];
  it("an offset and the Daftra return that settles it come off once", () => {
    const st = statement("supplier", docs, [
      { id: 9, date: "2026-11-20", amount: 200, invoice_id: null, method: "offset" },
      { id: 0, date: "2026-11-25", amount: 200, invoice_id: null, method: "return" }], "2026-12-20");
    expect(st.totals.balance).toBe(800);
    expect(st.lines.find(l => l.kind === "offset")).toMatchObject({ debit: 0, credit: 0 });
    expect(statementPeriod(st.lines, "2026-11-01", "2026-12-31").closing).toBe(800);
    expect(statementPeriod(st.lines, "2026-11-01", "2026-12-31").lines.some(l => l.kind === "offset")).toBe(false);
  });
  it("an offset alone changes nothing", () => {
    const st = statement("supplier", docs, [{ id: 9, date: "2026-11-20", amount: 200, invoice_id: null, method: "offset" }], "2026-12-20");
    expect(st.totals.balance).toBe(1000); expect(st.totals.offsets).toBe(200);
  });
});
