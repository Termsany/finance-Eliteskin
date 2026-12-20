/**
 * Invalid input must never delete or overwrite saved data (supplier confirmation, year goal, expense budget, bank rec, forecast).
 * app_settings is an in-memory map behind a mocked `@/lib/db`; every write path goes through it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
let failReads = false;
type Q = { text: string; values?: unknown[] };
const log: Q[] = [];
function run(text: string, values: unknown[] = []) {
  log.push({ text, values });
  const t = text.replace(/\s+/g, " ").trim();
  if (/^SELECT value FROM app_settings WHERE key=\$1/i.test(t)) {
    if (failReads) throw new Error("db down");
    const v = store.get(String(values[0]));
    return { rows: v === undefined ? [] : [{ value: v }], rowCount: v === undefined ? 0 : 1 };
  }
  if (/^INSERT INTO app_settings/i.test(t)) { store.set(String(values[0]), String(values[1])); return { rows: [], rowCount: 1 }; }
  if (/^DELETE FROM app_settings/i.test(t)) { store.delete(String(values[0])); return { rows: [], rowCount: 1 }; }
  if (/^(BEGIN|COMMIT|ROLLBACK)|pg_advisory_xact_lock/i.test(t)) return { rows: [], rowCount: 0 };
  if (/fiscal_year_start|FROM fin_settings/i.test(t)) return { rows: [{ fiscal_year_start: 1 }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}
vi.mock("@/lib/db", () => ({
  query: vi.fn(async (t: string, v?: unknown[]) => run(t, v)),
  pool: { connect: vi.fn(async () => ({ query: vi.fn(async (t: string, v?: unknown[]) => run(t, v)), release: vi.fn() })) },
}));
vi.mock("@/lib/session", () => ({
  getCurrentUser: vi.fn(async () => ({ id: 1 })),
  forbidden: () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
}));
vi.mock("@/lib/fin-settings", () => ({ finSettings: vi.fn(async () => ({ fiscal_year_start: 1 })) }));
vi.mock("@/lib/riyadh-day", () => ({ riyadhToday: () => "2026-06-15" }));
vi.mock("@/lib/finance", () => ({ loadInput: vi.fn(async () => ({})), riyadhToday: () => "2026-06-15", computeFinance: vi.fn() }));
vi.mock("@/lib/goal-data", async () => {
  const real = await vi.importActual<typeof import("@/lib/goal-data")>("@/lib/goal-data");
  return { ...real, loadGoal: vi.fn(async (_i: unknown, _t: string, from: string) => ({
    months: Array.from({ length: 12 }, (_, k) => `${from.slice(0, 4)}-${String(k + 1).padStart(2, "0")}`), gm: 40, opex: 100,
    lift: [{ season: "ramadan", value: 0, learned: false }, { season: "adha", value: 0, learned: false }, { season: "yearend", value: 0, learned: false }],
  })) };
});

const req = (url: string, method: string, body?: unknown) =>
  new Request(`http://x${url}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });

beforeEach(() => { store.clear(); log.length = 0; failReads = false; });

describe("supplier confirmation", async () => {
  const route = await import("@/app/api/admin/finance/supplier-confirm/route");
  const seed = () => store.set("supplier_confirm", JSON.stringify({ "مورد أ": { balance: 500, date: "2026-05-01", at: "x" }, "مورد ب": { balance: 75, date: "2026-05-02", at: "y" } }));

  it.each([
    ["null (what NaN becomes in JSON)", null], ["missing", undefined], ["blank", ""], ["text", "abc"], ["ambiguous 1,5", "1,5"], ["Infinity string", "Infinity"],
  ])("PUT with balance %s is refused and keeps the saved confirmation", async (_n, balance) => {
    seed(); const before = store.get("supplier_confirm");
    const r = await route.PUT(req("/api/admin/finance/supplier-confirm", "PUT", { name: "مورد أ", balance, date: "2026-06-01" }));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/[\u0600-\u06FF]/);
    expect(store.get("supplier_confirm")).toBe(before);
  });

  it("PUT reads Arabic-Indic digits and keeps the other suppliers", async () => {
    seed();
    const r = await route.PUT(req("/api/admin/finance/supplier-confirm", "PUT", { name: "مورد أ", balance: "١٬٢٣٤٫٥٦", date: "2026-06-01" }));
    expect(r.status).toBe(200);
    const all = JSON.parse(store.get("supplier_confirm")!);
    expect(all["مورد أ"].balance).toBe(1234.56);
    expect(all["مورد ب"].balance).toBe(75);
  });

  it("PUT refuses an impossible date", async () => {
    seed();
    const r = await route.PUT(req("/api/admin/finance/supplier-confirm", "PUT", { name: "مورد أ", balance: 10, date: "2026-02-31" }));
    expect(r.status).toBe(400);
  });

  it("DELETE removes only that supplier", async () => {
    seed();
    const r = await route.DELETE(req(`/api/admin/finance/supplier-confirm?name=${encodeURIComponent("مورد أ")}`, "DELETE"));
    expect(r.status).toBe(200);
    const all = JSON.parse(store.get("supplier_confirm")!);
    expect(all["مورد أ"]).toBeUndefined();
    expect(all["مورد ب"].balance).toBe(75);
  });

  it("a corrupt saved value is not replaced by an empty object", async () => {
    store.set("supplier_confirm", "{not json");
    const r = await route.PUT(req("/api/admin/finance/supplier-confirm", "PUT", { name: "مورد ج", balance: 10, date: "2026-06-01" }));
    expect(r.status).toBe(500);
    expect(store.get("supplier_confirm")).toBe("{not json");
  });

  it("a failed read is not treated as nothing saved", async () => {
    seed(); const before = store.get("supplier_confirm"); failReads = true;
    const r = await route.PUT(req("/api/admin/finance/supplier-confirm", "PUT", { name: "مورد ج", balance: 10, date: "2026-06-01" }));
    expect(r.status).toBe(500);
    failReads = false;
    expect(store.get("supplier_confirm")).toBe(before);
  });
});

describe("year goal", async () => {
  const route = await import("@/app/api/admin/finance/goal/route");
  const seed = () => {
    store.set("profit_goal", JSON.stringify({ "2026-01": { total: 1000, months: [], split: [], saved_at: "2026-01-01" } }));
    store.set("goal_lift", JSON.stringify({ ramadan: 0.3, adha: 0.1 }));
  };

  it.each([["null", null], ["missing", undefined], ["blank", ""], ["text", "abc"], ["ambiguous", "1,5"], ["negative", -5]])(
    "PUT with total %s is refused and removes nothing", async (_n, total) => {
      seed(); const g = store.get("profit_goal"), l = store.get("goal_lift");
      const r = await route.PUT(req("/api/admin/finance/goal", "PUT", { from: "2026-01", total, lift: {} }));
      expect(r.status).toBe(400);
      expect(store.get("profit_goal")).toBe(g);
      expect(store.get("goal_lift")).toBe(l);
    });

  it.each([["null", null], ["blank", ""], ["text", "abc"]])("PUT with a season ratio %s is refused", async (_n, v) => {
    seed(); const l = store.get("goal_lift");
    const r = await route.PUT(req("/api/admin/finance/goal", "PUT", { from: "2026-01", total: 1000, lift: { ramadan: v } }));
    expect(r.status).toBe(400);
    expect(store.get("goal_lift")).toBe(l);
  });

  it("DELETE removes the goal and leaves the season ratios as they were", async () => {
    seed(); const l = store.get("goal_lift");
    const r = await route.DELETE(req("/api/admin/finance/goal?from=2026-01", "DELETE"));
    expect(r.status).toBe(200);
    expect(JSON.parse(store.get("profit_goal")!)["2026-01"]).toBeUndefined();
    expect(store.get("goal_lift")).toBe(l);
  });

  it("a corrupt saved goal is not replaced", async () => {
    store.set("profit_goal", "[[broken");
    const r = await route.PUT(req("/api/admin/finance/goal", "PUT", { from: "2026-01", total: 1000, lift: {} }));
    expect(r.status).toBe(500);
    expect(store.get("profit_goal")).toBe("[[broken");
  });
});

describe("expense budget", async () => {
  const route = await import("@/app/api/admin/finance/opex-budget/route");
  const year = (o: Record<string, unknown> = {}) => Object.fromEntries(Array.from({ length: 12 }, (_, k) => [`2026-${String(k + 1).padStart(2, "0")}`, { salaries: 1000, rent: 500 }]).map(([m, v]) => [m, o[m as string] ?? v]));
  const seed = () => store.set("opex_budget_plan", JSON.stringify({ months: year(), approved: { "2026-01": "2026-01-02" }, link: true }));

  it("an incomplete year is refused and the saved year keeps its months", async () => {
    seed(); const before = store.get("opex_budget_plan");
    const part = Object.fromEntries(Object.entries(year()).slice(0, 3));
    const r = await route.PUT(req("/api/admin/finance/opex-budget", "PUT", { from: "2026-01", months: part }));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toContain("12");
    expect(store.get("opex_budget_plan")).toBe(before);
  });

  it.each([["text", "abc"], ["null", null], ["negative", -10], ["NaN-like", "1,5"]])("a bad line (%s) is refused, not dropped silently", async (_n, v) => {
    seed(); const before = store.get("opex_budget_plan");
    const r = await route.PUT(req("/api/admin/finance/opex-budget", "PUT", { from: "2026-01", months: year({ "2026-04": { salaries: v, rent: 500 } }) }));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/[\u0600-\u06FF]/);
    expect(store.get("opex_budget_plan")).toBe(before);
  });

  it("an unknown heading is refused", async () => {
    seed();
    const r = await route.PUT(req("/api/admin/finance/opex-budget", "PUT", { from: "2026-01", months: year({ "2026-04": { salarys: 10 } }) }));
    expect(r.status).toBe(400);
  });

  it("a full valid year is saved (zero and empty months clear a heading)", async () => {
    seed();
    const r = await route.PUT(req("/api/admin/finance/opex-budget", "PUT", { from: "2026-01", months: year({ "2026-02": {}, "2026-03": { salaries: 0, rent: "١٬٥٠٠" } }) }));
    expect(r.status).toBe(200);
    const s = JSON.parse(store.get("opex_budget_plan")!);
    expect(s.months["2026-02"]).toBeUndefined();
    expect(s.months["2026-03"]).toEqual({ rent: 1500 });
    expect(s.months["2026-12"]).toEqual({ salaries: 1000, rent: 500 });
  });

  it("a corrupt saved budget is not replaced by an empty one", async () => {
    store.set("opex_budget_plan", "{oops");
    const r = await route.PUT(req("/api/admin/finance/opex-budget", "PUT", { link: false }));
    expect(r.status).toBe(500);
    expect(store.get("opex_budget_plan")).toBe("{oops");
  });
});

describe("bank reconciliation input", async () => {
  const route = await import("@/app/api/admin/finance/bank-rec/route");
  const body = (o: Record<string, unknown>) => ({ account_id: 1, from: "2026-01-01", to: "2026-01-31", rows: [{ date: "2026-01-05", amount: 100 }], ...o });
  it.each([["text", "abc"], ["ambiguous", "1,5"], ["NaN-like object", {}]])("a closing balance that is %s is refused, not ignored", async (_n, closing) => {
    const r = await route.POST(req("/api/admin/finance/bank-rec", "POST", body({ closing })));
    expect(r.status).toBe(400);
  });
  it("a statement row with a bad amount is refused, not dropped", async () => {
    const r = await route.POST(req("/api/admin/finance/bank-rec", "POST", body({ rows: [{ date: "2026-01-05", amount: 100 }, { date: "2026-01-06", amount: "x" }] })));
    expect(r.status).toBe(400);
  });
  it("a grouped closing balance is read", async () => {
    const r = await route.POST(req("/api/admin/finance/bank-rec", "POST", body({ closing: "-1,250.50" })));
    expect(r.status).toBe(200);
    expect((await r.json()).closing).toBe(-1250.5);
  });
});

describe("cash forecast input", async () => {
  const route = await import("@/app/api/admin/finance/forecast/route");
  it.each([["1,5"], ["abc"], ["١٢,٣"]])("an ambiguous month sales figure (%s) is refused", async v => {
    store.set("cash_forecast", JSON.stringify({ sales: { "2026-07": 9000 }, floor: null, injections: [], opex: null }));
    const before = store.get("cash_forecast");
    const r = await route.PUT(req("/api/admin/finance/forecast", "PUT", { forecast: { sales: { "2026-07": v } } }));
    expect(r.status).toBe(400);
    expect(store.get("cash_forecast")).toBe(before);
  });
  it("an ambiguous cash balance (1,5) is refused rather than read as 15", async () => {
    const r = await route.PUT(req("/api/admin/finance/forecast", "PUT", { cash_balance: "1,5" }));
    expect(r.status).toBe(400);
    expect(log.some(q => /UPDATE fin_settings SET cash_balance=\$1/.test(q.text))).toBe(false);
  });
  it("Arabic-Indic sales are read", async () => {
    const r = await route.PUT(req("/api/admin/finance/forecast", "PUT", { forecast: { sales: { "2026-07": "١٬٠٠٠" } } }));
    expect(r.status).toBe(200);
    expect(JSON.parse(store.get("cash_forecast")!).sales["2026-07"]).toBe(1000);
  });
  it("a corrupt saved forecast is not replaced", async () => {
    store.set("cash_forecast", "{bad");
    const r = await route.PUT(req("/api/admin/finance/forecast", "PUT", { forecast: { sales: { "2026-07": 1000 } } }));
    expect(r.status).toBe(500);
    expect(store.get("cash_forecast")).toBe("{bad");
  });
});
