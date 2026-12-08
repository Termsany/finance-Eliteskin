import { describe, expect, it } from "vitest";
import { cleanPromise, currentPromise, delayCost, keepRates, openPromises, promiseLine, promiseRows, promiseState, type PayPromise } from "@/lib/promises";
import { forecast, type CashBasis } from "@/lib/forecast";
import { collectImpact } from "@/lib/collection-plan";
import { prioritize } from "@/lib/receivables";
import { buildActions } from "@/lib/today";
import type { PartyLine } from "@/lib/collections";

const T = "2026-06-15";
const pr = (p: Partial<PayPromise> = {}): PayPromise => ({ id: "a", key: "id:7", party: "عميل 7", party_id: 7, amount: 10000, date: "2026-06-20", note: "", made: "2026-06-01", ...p });
const basis = (p: Partial<CashBasis> = {}): CashBasis => ({ today: T, opening: 100000, ar: [], ap: [], offsets: {}, collect: 1, lag_in: 0, lag_out: 0,
  gm: 0.4, usual_opex: 50000, spent_this_month: 0, sold_this_month: 0, additions: {}, vat_filing: "monthly", vat_open: {}, ...p });
const opts = { collect: 1, gm: 0.4, usual_opex: 50000 };

describe("promises", () => {
  it("reads each state from the customer's payments", () => {
    expect(promiseState(pr(), [], T).state).toBe("open");
    expect(promiseState(pr(), [{ date: "2026-06-10", amount: 10000 }], T).state).toBe("kept");
    // the grace days: still due three days after the date
    expect(promiseState(pr(), [], "2026-06-23").state).toBe("due");
    expect(promiseState(pr(), [], "2026-06-24")).toMatchObject({ state: "broken", late: 4 });
    expect(promiseState(pr(), [{ date: "2026-06-22", amount: 4000 }], "2026-06-30")).toMatchObject({ state: "partial", paid: 4000, left: 6000 });
    // a payment before the promise was made doesn't count toward it
    expect(promiseState(pr(), [{ date: "2026-05-20", amount: 10000 }], "2026-06-24").state).toBe("broken");
  });

  it("matches payments by the customer's Daftra number, and counts the keep rate", () => {
    const rows = promiseRows([pr({ id: "1", date: "2026-03-01", made: "2026-02-20" }), pr({ id: "2", date: "2026-06-05", made: "2026-05-30" }), pr({ id: "3" })],
      [{ date: "2026-02-28", amount: 10000, client_id: 7 }, { date: "2026-02-28", amount: 50000, client_id: 8 }], T);
    expect(rows.map(r => r.state)).toEqual(["kept", "broken", "open"]);
    expect(keepRates(rows, T)["id:7"]).toEqual({ kept: 1, of: 2, pct: 50 });
    // a broken promise in the last 30 days matters before an open one
    expect(currentPromise(rows, T)["id:7"].id).toBe("2");
  });

  it("costs the delay from the due date", () => {
    // 36,500 overdue 30 days at 10% a year: 300 so far, about 304 a month
    expect(delayCost([{ unpaid: 36500, due: "2026-05-16" }, { unpaid: 5000, due: "2026-07-01" }], 10, T)).toEqual({ so_far: 300, monthly: 304.17 });
  });

  it("validates what the page posts", () => {
    expect(cleanPromise({ key: "id:7", party: "عميل", party_id: 7, amount: 500, date: "2026-06-20" }, T)).toMatchObject({ amount: 500, party_id: 7, note: "" });
    expect(cleanPromise({ key: "id:7", party: "عميل", amount: 500, date: "2026-06-01" }, T)).toBeNull();
    expect(cleanPromise({ key: "x", party: "عميل", amount: 500, date: "2026-06-20" }, T)).toBeNull();
    expect(cleanPromise({ key: "id:7", party: "عميل", amount: -1, date: "2026-06-20" }, T)).toBeNull();
  });

  it("adds a sentence to the reminder", () => {
    expect(promiseLine({ left: 6000, date: "2026-06-20", state: "broken" })).toContain("وكنتم قد وعدتم بسداد 6,000 ر.س في 2026-06-20");
  });
});

describe("cash forecast with promises", () => {
  const ar = [{ unpaid: 20000, due: "2026-05-01", key: "id:7" }];
  it("puts promised overdue money in the promise's month and the rest over this month and next", () => {
    const base = forecast(basis({ ar }), opts, {}, []).rows;
    expect([base[0].collections, base[1].collections]).toEqual([10000, 10000]);
    const p = forecast(basis({ ar, promised: openPromises(promiseRows([pr({ amount: 15000, date: "2026-08-10" })], [], T), T) }), opts, {}, []).rows;
    expect([p[0].collections, p[1].collections, p[2].collections]).toEqual([2500, 2500, 15000]);
  });

  it("shows what collecting the late money would do", () => {
    const b = basis({ ar: [...ar, { unpaid: 10000, due: "2026-06-01", key: "id:8" }, { unpaid: 5000, due: "2026-07-01", key: "id:8" }] });
    const i = collectImpact(b, { o: opts, sales: {}, injections: [] }, ["id:7"]);
    // as it stands: half the 30,000 overdue this month
    expect(i.base.month_end).toBe(100000 - 50000 + 15000);
    expect(i.top).toMatchObject({ count: 1, amount: 20000, month_end: 100000 - 50000 + 20000 + 5000 });
    expect(i.all).toMatchObject({ amount: 30000, month_end: 100000 - 50000 + 30000 });
    expect(i.cover).toBe(0.6);
  });
});

describe("priorities with the plan", () => {
  const party = (key: string, overdue: number): PartyLine => ({ key, party: key, party_id: Number(key.slice(3)), dup: false, age: { d30: overdue, d60: 0, d90: 0, over: 0 },
    total: overdue, overdue, selected: 0, after: 0, oldest: 20, next_due: null, rows: [] });
  it("moves a broken promise up and one not yet due down", () => {
    const parties = [party("id:1", 10000), party("id:2", 9000)];
    expect(prioritize(parties, {}, T, "client").map(p => p.key)).toEqual(["id:1", "id:2"]);
    const rows = promiseRows([pr({ id: "x", key: "id:2", party_id: 2, date: "2026-06-05", made: "2026-05-30" }), pr({ id: "y", key: "id:1", party_id: 1 })], [], T);
    const top = prioritize(parties, {}, T, "client", 5, { promise: currentPromise(rows, T), cost: { "id:1": { so_far: 50, monthly: 80 } } });
    expect(top.map(p => p.key)).toEqual(["id:2", "id:1"]);
    expect(top[0].reason).toContain("أخلف وعده بسداد 10,000 ر.س في \u20662026-06-05\u2069");
    expect(top[1]).toMatchObject({ score: 5050, cost: { so_far: 50, monthly: 80 } });
  });
});

describe("today: promises", () => {
  it("warns of broken promises and those due", () => {
    const a = buildActions({
      today: T, month_label: "يونيو", overdue: [], ap_week: [], order: null, cash_below: null, below_cost: { lines: 0, loss: 0 }, deals: [], samples: [], vat: null,
      sync_error: null, cost_coverage: 100, goal: { missing: false, target: 0, expected: 0, actual: 0, day: 0 }, season: null, short: [],
      promises: { due: [{ party: "عميل 1", left: 3000 }], broken: [{ party: "عميل 2", left: 6000, date: "2026-06-05" }] },
    } as Parameters<typeof buildActions>[0]);
    expect(a.find(x => x.id.startsWith("promise:broken"))).toMatchObject({ level: "danger", title: "عميل 2 أخلف وعده بالسداد", amount: 6000 });
    expect(a.find(x => x.id.startsWith("promise:due"))).toMatchObject({ title: "حلّ موعد وعد عميل 1 بالسداد", amount: 3000 });
  });
});
