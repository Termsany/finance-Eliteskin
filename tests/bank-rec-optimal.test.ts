import { describe, expect, it, vi } from "vitest";
import { matchBank, parseStatement, isRealDate, type StRow, type BookRow } from "@/lib/bank-rec";
import { daysBetween } from "@/lib/fmt";

const st = (date: string, amount = 100, description = ""): StRow => ({ date, amount, description });
const bk = (date: string, entry_id: number, amount = 100): BookRow => ({ date, entry_id, amount, description: "" });

describe("bank matching is optimal (item 2)", () => {
  it("spec case: two 100s on Jan 5 and Jan 10, entries Jan 1 and Jan 6, 5 days → both match", () => {
    const m = matchBank([st("2026-01-05"), st("2026-01-10")], [bk("2026-01-01", 1), bk("2026-01-06", 2)], 5);
    expect(m.matched.length).toBe(2);
    expect(m.matched.map(x => [x.st.date, x.book.entry_id, x.gap])).toEqual([["2026-01-05", 1, 4], ["2026-01-10", 2, 4]]);
    expect(m.only_bank).toEqual([]); expect(m.only_books).toEqual([]);
  });
  it("among maximum matchings picks the least total day difference, and never reuses an entry", () => {
    const m = matchBank([st("2026-01-05"), st("2026-01-06")], [bk("2026-01-05", 1), bk("2026-01-06", 2), bk("2026-01-07", 3)], 5);
    expect(m.matched.map(x => x.book.entry_id)).toEqual([1, 2]);
    expect(m.matched.reduce((t, x) => t + x.gap, 0)).toBe(0);
    expect(new Set(m.matched.map(x => x.book.entry_id)).size).toBe(m.matched.length);
  });
  it("days = 0 matches same-day only", () => {
    const m = matchBank([st("2026-01-05")], [bk("2026-01-06", 1)], 0);
    expect(m.matched.length).toBe(0);
    expect(matchBank([st("2026-01-05")], [bk("2026-01-05", 1)], 0).matched.length).toBe(1);
  });
  it("is stable: the same input gives the same pairs", () => {
    const S = [st("2026-01-05"), st("2026-01-05"), st("2026-01-06")], B = [bk("2026-01-05", 1), bk("2026-01-05", 2), bk("2026-01-06", 3)];
    const a = matchBank(S, B, 3).matched.map(x => x.book.entry_id), b = matchBank(S, B, 3).matched.map(x => x.book.entry_id);
    expect(a).toEqual(b); expect(a).toEqual([1, 2, 3]);
  });

  // brute force over every assignment for small sizes: (max matches, then min total gap) must be equal
  const brute = (S: StRow[], B: BookRow[], days: number) => {
    let best = { n: -1, cost: Infinity };
    const used = new Array(B.length).fill(false);
    const go = (i: number, n: number, cost: number) => {
      if (i === S.length) { if (n > best.n || (n === best.n && cost < best.cost)) best = { n, cost }; return; }
      go(i + 1, n, cost);
      for (let j = 0; j < B.length; j++) {
        if (used[j] || Math.abs(B[j].amount - S[i].amount) >= 0.005) continue;
        const g = Math.abs(daysBetween(B[j].date, S[i].date)); if (g > days) continue;
        used[j] = true; go(i + 1, n + 1, cost + g); used[j] = false;
      }
    };
    go(0, 0, 0); return best;
  };
  it("equals a brute-force optimum on 300 random small cases", () => {
    let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const day = () => `2026-01-${String(1 + Math.floor(rnd() * 20)).padStart(2, "0")}`;
    for (let t = 0; t < 300; t++) {
      const S = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => st(day(), rnd() < 0.7 ? 100 : 50));
      const B = Array.from({ length: 1 + Math.floor(rnd() * 5) }, (_, i) => bk(day(), i + 1, rnd() < 0.7 ? 100 : 50));
      const days = Math.floor(rnd() * 6), m = matchBank(S, B, days), b = brute(S, B, days);
      expect([m.matched.length, m.matched.reduce((s, x) => s + x.gap, 0)]).toEqual([b.n, b.cost]);
      expect(new Set(m.matched.map(x => x.book.entry_id)).size).toBe(m.matched.length);
      expect(m.matched.length + m.only_bank.length).toBe(S.length);
      expect(m.matched.length + m.only_books.length).toBe(B.length);
    }
  });
  it("handles 5000 statement rows against 5000 entries quickly", () => {
    let seed = 3; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const d = (i: number) => { const t = Date.UTC(2026, 0, 1) + Math.floor(i) * 864e5; return new Date(t).toISOString().slice(0, 10); };
    const S = Array.from({ length: 5000 }, () => st(d(rnd() * 365), Math.round(rnd() * 200) * 5));
    const B = Array.from({ length: 5000 }, (_, i) => bk(d(rnd() * 365), i + 1, Math.round(rnd() * 200) * 5));
    const t0 = performance.now(); const m = matchBank(S, B, 5); const ms = performance.now() - t0;
    expect(m.matched.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(2000);
    // worst case: one amount for all 2000 rows on a handful of days
    const S2 = Array.from({ length: 2000 }, (_, i) => st(d(i % 30))), B2 = Array.from({ length: 2000 }, (_, i) => bk(d((i + 1) % 30), i + 1));
    const t1 = performance.now(); expect(matchBank(S2, B2, 5).matched.length).toBe(2000); expect(performance.now() - t1).toBeLessThan(3000);
  });
});

describe("statement dates", () => {
  it("rejects impossible dates", () => {
    expect(isRealDate("2026-02-28")).toBe(true); expect(isRealDate("2026-02-31")).toBe(false); expect(isRealDate("2026-13-01")).toBe(false);
    const p = parseStatement("Date,Amount\n31/02/2026,100\n2026-02-27,50\n");
    expect(p.rows.map(r => r.date)).toEqual(["2026-02-27"]); expect(p.skipped).toBe(1);
  });
});

// the route: days=0 kept, impossible dates rejected, movements outside the period reported apart
vi.mock("@/lib/session", () => ({ getCurrentUser: vi.fn(async () => ({ id: 1 })), forbidden: () => new Response("no", { status: 403 }) }));
vi.mock("@/lib/ledger", () => ({ trialBalance: vi.fn(() => []) }));
vi.mock("@/lib/ledger-data", () => ({ loadLedger: vi.fn() }));
const rows: { mv: Array<{ date: string; entry_id: string; description: string; amount: number }>; bal: number } = { mv: [], bal: 0 };
vi.mock("@/lib/db", () => ({ pool: { connect: vi.fn() }, query: vi.fn(async (sql: string) => /SUM\(debit-credit\)/.test(sql) ? { rows: [{ b: rows.bal }] } : { rows: rows.mv }) }));

describe("bank-rec route (item 2)", async () => {
  const { POST } = await import("@/app/api/admin/finance/bank-rec/route");
  const post = (b: unknown) => POST(new Request("http://x/api", { method: "POST", body: JSON.stringify(b) }));
  it("keeps days = 0 (no silent switch to 5)", async () => {
    rows.mv = [{ date: "2026-01-06", entry_id: "1", description: "", amount: 100 }]; rows.bal = 100;
    const r = await post({ account_id: 5, from: "2026-01-01", to: "2026-01-31", rows: [{ date: "2026-01-05", amount: 100 }], days: 0 });
    const j = await r.json(); expect(r.status).toBe(200); expect(j.matched.length).toBe(0); expect(j.days).toBe(0);
  });
  it("rejects impossible dates for the period and for statement rows", async () => {
    expect((await post({ account_id: 5, from: "2026-02-01", to: "2026-02-31", rows: [] })).status).toBe(400);
    expect((await post({ account_id: 5, from: "2026-02-01", to: "2026-02-28", rows: [{ date: "2026-02-30", amount: 5 }] })).status).toBe(400);
  });
  it("keeps statement rows outside the period out of the adjusted balance and warns about them", async () => {
    rows.mv = [{ date: "2026-01-06", entry_id: "1", description: "", amount: 100 }]; rows.bal = 100;
    const r = await post({ account_id: 5, from: "2026-01-01", to: "2026-01-31", rows: [{ date: "2026-01-06", amount: 100 }, { date: "2026-02-03", amount: -40 }] });
    const j = await r.json();
    expect(j.outside).toMatchObject({ n: 1, total: -40 });
    expect(j.adjusted).toBe(100); expect(j.only_bank).toEqual([]);
    expect(j.warnings.length).toBe(1);
  });
});
