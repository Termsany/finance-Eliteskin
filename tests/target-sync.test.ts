import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addMonths } from "@/lib/fmt";
import { checkTargets, diffTargets, fetchTargets, monthsBetween, nextStatus, targetChunks, type CrmTarget } from "@/lib/target-sync";
import { targetSpan } from "@/lib/commission-data";

/* A stand-in for «الميدان»'s /api/shared/targets: the same 24-month limit (400 beyond it) and one row per month and product. */
const MAX = 24;
function crmTargets(opts: { fail?: (from: string, to: string, call: number) => boolean; rows?: (m: string) => CrmTarget[] } = {}) {
  const calls: string[] = [];
  const get = async (path: string) => {
    calls.push(path);
    const u = new URL(path, "http://crm"), from = u.searchParams.get("from")!, to = u.searchParams.get("to")!;
    if (to > addMonths(from, MAX - 1)) throw new Error("«الميدان» ردّ بالحالة 400");
    if (opts.fail?.(from, to, calls.length)) throw new Error("«الميدان» ردّ بالحالة 502");
    const targets: CrmTarget[] = [];
    for (let m = from; m <= to; m = addMonths(m, 1)) targets.push(...(opts.rows ? opts.rows(m) : [row(m, "p1", "هند", 1000)]));
    return { targets };
  };
  return { get, calls };
}
const row = (month: string, product_id: string, rep_name: string | null, target: number, extra: Partial<CrmTarget> = {}): CrmTarget =>
  ({ month, product_id, product_name: `منتج ${product_id}`, daftra_product_id: 7, rep_name, target, ...extra });

describe("targetChunks: adjacent spans of at most 24 months, no overlap, no gap", () => {
  const check = (from: string, n: number) => {
    const to = addMonths(from, n - 1), ch = targetChunks({ from, to });
    expect(ch[0].from).toBe(from);
    expect(ch[ch.length - 1].to).toBe(to);
    for (let i = 1; i < ch.length; i++) expect(ch[i].from).toBe(addMonths(ch[i - 1].to, 1));
    for (const c of ch) expect(monthsBetween(c.from, c.to)).toBeLessThanOrEqual(24);
    expect(ch.reduce((t, c) => t + monthsBetween(c.from, c.to), 0)).toBe(n);
    return ch.map(c => monthsBetween(c.from, c.to));
  };
  it("1 month → one chunk of 1", () => expect(check("2026-05", 1)).toEqual([1]));
  it("24 months → one chunk of 24", () => expect(check("2026-01", 24)).toEqual([24]));
  it("25 months → 24 + 1", () => expect(check("2026-01", 25)).toEqual([24, 1]));
  it("28 months → 24 + 4", () => expect(check("2025-10", 28)).toEqual([24, 4]));
  it("crosses year boundaries (Dec→Jan) without losing a month", () => {
    expect(targetChunks({ from: "2025-10", to: "2028-01" })).toEqual([{ from: "2025-10", to: "2027-09" }, { from: "2027-10", to: "2028-01" }]);
    expect(targetChunks({ from: "2026-12", to: "2027-01" })).toEqual([{ from: "2026-12", to: "2027-01" }]);
  });
  it("the real span (December 2026) is 28 months and split as the server accepts", () => {
    const span = targetSpan("2026-12-20");
    expect(span).toEqual({ from: "2025-10", to: "2028-01" });
    expect(monthsBetween(span.from, span.to)).toBe(28);
  });
  it("rejects a reversed or malformed span", () => {
    expect(() => targetChunks({ from: "2027-01", to: "2026-12" })).toThrow();
    expect(() => targetChunks({ from: "2027-1", to: "2027-02" })).toThrow();
  });
});

describe("checkTargets: strict shape, range and uniqueness", () => {
  const span = { from: "2026-01", to: "2026-12" };
  it("an empty list is a valid answer (no targets), distinct from a failure", () => {
    expect(checkTargets({ targets: [] }, span)).toEqual({ ok: true, rows: [] });
    expect(checkTargets({}, span).ok).toBe(false);
    expect(checkTargets(null, span).ok).toBe(false);
    expect(checkTargets({ targets: "x" }, span).ok).toBe(false);
  });
  it("rejects wrong types", () => {
    for (const bad of [{ target: "1000" }, { target: -1 }, { target: NaN }, { daftra_product_id: "7" }, { daftra_product_id: 1.5 }, { rep_name: 5 }, { product_id: "" }, { product_name: null }, { rep_id: 3 }, { product_active: "yes" }])
      expect(checkTargets({ targets: [{ ...row("2026-03", "p1", "هند", 1), ...bad }] }, span).ok, JSON.stringify(bad)).toBe(false);
  });
  it("rejects a month outside the chunk asked for, or malformed", () => {
    expect(checkTargets({ targets: [row("2027-01", "p1", "هند", 1)] }, span).ok).toBe(false);
    expect(checkTargets({ targets: [row("2026-13", "p1", "هند", 1)] }, span).ok).toBe(false);
  });
  it("rejects the same (month, product) twice", () => {
    const r = checkTargets({ targets: [row("2026-03", "p1", "هند", 1), row("2026-03", "p1", "سارة", 2)] }, span);
    expect(r.ok).toBe(false);
  });
  it("keeps rows from an older «الميدان» without rep_id/product_active", () => {
    const r = checkTargets({ targets: [row("2026-03", "p1", "هند", 1)] }, span);
    expect(r.ok && r.rows[0]).toMatchObject({ rep_id: null, product_active: true });
  });
});

describe("fetchTargets: every chunk or nothing", () => {
  it("28 months: two requests (24 + 4), every month present once", async () => {
    const crm = crmTargets();
    const r = await fetchTargets(crm.get, { from: "2025-10", to: "2028-01" });
    expect(crm.calls).toEqual(["/api/shared/targets?from=2025-10&to=2027-09", "/api/shared/targets?from=2027-10&to=2028-01"]);
    expect(r.ok && r.rows.length).toBe(28);
  });
  it("the old single 28-month request is what the server refused", async () => {
    const crm = crmTargets();
    await expect(crm.get("/api/shared/targets?from=2025-10&to=2028-01")).rejects.toThrow("400");
  });
  it("the second chunk failing returns no rows at all (the stored copy is kept)", async () => {
    const crm = crmTargets({ fail: from => from === "2027-10" });
    const r = await fetchTargets(crm.get, { from: "2025-10", to: "2028-01" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.chunk).toEqual({ from: "2027-10", to: "2028-01" });
    expect("rows" in r).toBe(false);
  });
  it("retries a failed chunk once and succeeds", async () => {
    const crm = crmTargets({ fail: (from, _to, call) => from === "2027-10" && call === 2 });
    const r = await fetchTargets(crm.get, { from: "2025-10", to: "2028-01" });
    expect(r.ok).toBe(true);
    expect(crm.calls.length).toBe(3);
  });
  it("a malformed answer counts as a failure, not as «no targets»", async () => {
    const r = await fetchTargets(async () => ({ rows: [] }), { from: "2026-01", to: "2026-03" });
    expect(r.ok).toBe(false);
  });
  it("a valid empty answer is success with no rows", async () => {
    const r = await fetchTargets(async () => ({ targets: [] }), { from: "2026-01", to: "2026-03" });
    expect(r).toMatchObject({ ok: true, rows: [] });
  });
});

describe("diffTargets: each rep's month target vs the source", () => {
  it("reports changes per rep and month, marking closed months", () => {
    const before = [row("2026-01", "p1", "هند", 1000), row("2026-02", "p1", "هند", 1000)];
    const after = [row("2026-01", "p1", "هند", 1200), row("2026-02", "p1", "هند", 1000)];
    expect(diffTargets(before, after, new Set(["2026-01"]))).toEqual([{ month: "2026-01", rep: "هند", before: 1000, after: 1200, frozen: true }]);
  });
  it("a product moved to another rep shows as one rep down, the other up", () => {
    const d = diffTargets([row("2026-05", "p1", "هند", 500)], [row("2026-05", "p1", "سارة", 500)], new Set());
    expect(d).toEqual([{ month: "2026-05", rep: "سارة", before: 0, after: 500, frozen: false }, { month: "2026-05", rep: "هند", before: 500, after: 0, frozen: false }]);
  });
  it("a renamed rep with a stable id is not a change", () => {
    const d = diffTargets([row("2026-05", "p1", "هند علي", 500, { rep_id: "u1" })], [row("2026-05", "p1", "هند محمد", 500, { rep_id: "u1" })], new Set());
    expect(d).toEqual([]);
  });
  it("similar names stay apart", () => {
    const d = diffTargets([row("2026-05", "p1", "هند", 500), row("2026-05", "p2", "هند ", 300)], [row("2026-05", "p1", "هند", 500), row("2026-05", "p2", "هند ", 300)], new Set());
    expect(d).toEqual([]);
  });
});

describe("nextStatus: a failure keeps the last good copy's time and coverage", () => {
  it("failure after success", () => {
    const ok = nextStatus(null, "2026-12-01T10:00:00Z", { ok: true, from: "2025-10", to: "2028-01", rows: 28 });
    const bad = nextStatus(ok, "2026-12-02T10:00:00Z", { ok: false, error: "502" });
    expect(bad).toEqual({ ok: false, at: "2026-12-02T10:00:00Z", last_ok: "2026-12-01T10:00:00Z", from: "2025-10", to: "2028-01", rows: 28, error: "502" });
  });
  it("never succeeded", () => expect(nextStatus(null, "t", { ok: false, error: "x" }).last_ok).toBeNull());
});

/* ───────── against a real (temporary) PostgreSQL: the whole sync, «الميدان» stood in for by a fake fetch ───────── */
const DB = process.env.DATABASE_URL;
describe.skipIf(!DB)("syncFieldSamples with a temporary PostgreSQL", () => {
  let mod: typeof import("@/lib/samples-data");
  let db: typeof import("@/lib/db");
  let failSecond = false, empty = false, targetOf = (m: string) => 1000 + Number(m.slice(5));
  const realFetch = globalThis.fetch;
  beforeAll(async () => {
    process.env.CRM_BASE_URL = "http://crm.test"; process.env.SHARED_API_KEY = "test-key";
    db = await import("@/lib/db");
    mod = await import("@/lib/samples-data");
  });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T09:00:00Z"));
    failSecond = false; empty = false; targetOf = m => 1000 + Number(m.slice(5));
    await db.query("DELETE FROM field_targets"); await db.query("DELETE FROM closed_months");
    await db.query("DELETE FROM app_settings WHERE key LIKE 'field_%'");
    globalThis.fetch = (async (input: string | URL) => {
      const u = new URL(String(input));
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (u.pathname === "/api/shared/field-samples") return json({ rows: [], products: [] });
      if (u.pathname === "/api/shared/custody") return json({ balances: [], moves: [], owners: [] });
      if (u.pathname === "/api/shared/targets") {
        const from = u.searchParams.get("from")!, to = u.searchParams.get("to")!;
        if (to > addMonths(from, 23)) return json({ error: "المدى أكثر من 24 شهرًا" }, 400);
        if (failSecond && from === "2027-10") return json({ error: "down" }, 502);
        const targets: CrmTarget[] = [];
        if (!empty) for (let m = from; m <= to; m = addMonths(m, 1)) targets.push(row(m, "p1", "هند", targetOf(m), { rep_id: "u1" }));
        return json({ targets });
      }
      return json({}, 404);
    }) as typeof fetch;
  });
  afterEach(() => { vi.useRealTimers(); globalThis.fetch = realFetch; });
  afterAll(async () => { await db.pool.end(); });
  const stored = async () => (await db.query<{ month: string; target: string; rep_id: string | null }>("SELECT month, target::text, rep_id FROM field_targets ORDER BY month")).rows;

  it("copies all 28 months (24 + 4) with rep_id, and records the targets status", async () => {
    const r = await mod.syncFieldSamples(true);
    expect(r.ok).toBe(true);
    const rows = await stored();
    expect(rows.length).toBe(28);
    expect(rows[0]).toMatchObject({ month: "2025-10", rep_id: "u1" });
    expect(rows[27].month).toBe("2028-01");
    const st = await mod.fieldSyncStatus();
    expect(st.targets).toMatchObject({ ok: true, from: "2025-10", to: "2028-01", rows: 28 });
  });

  it("the second chunk failing keeps the previous copy whole and is reported as failed", async () => {
    await mod.syncFieldSamples(true);
    const before = await stored();
    targetOf = () => 5; failSecond = true;
    vi.setSystemTime(new Date("2026-12-20T10:00:00Z"));
    const r = await mod.syncFieldSamples(true);
    expect(r.ok).toBe(true); // the samples themselves were copied
    expect(r.error).toMatch(/الأهداف/);
    expect(await stored()).toEqual(before);
    const st = await mod.fieldSyncStatus();
    expect(st.targets).toMatchObject({ ok: false, last_ok: "2026-12-20T09:00:00.000Z" });
    expect(st.samples?.ok).toBe(true);
  });

  it("a failed targets copy is retried on the next (unforced) sync instead of waiting 30 minutes", async () => {
    failSecond = true;
    await mod.syncFieldSamples(true);
    failSecond = false;
    vi.setSystemTime(new Date("2026-12-20T09:05:00Z"));
    await mod.syncFieldSamples(false);
    expect((await stored()).length).toBe(28);
    expect((await mod.fieldSyncStatus()).targets?.ok).toBe(true);
  });

  it("a closed month keeps its targets; the change is reported, not applied", async () => {
    await mod.syncFieldSamples(true);
    await db.query("INSERT INTO closed_months(month, figures) VALUES('2026-11', '{}')");
    targetOf = m => m === "2026-11" ? 9999 : 1000 + Number(m.slice(5));
    const r = await mod.syncFieldSamples(true);
    expect((await stored()).find(x => x.month === "2026-11")?.target).toBe("1011.00");
    expect(r.changes).toEqual([{ month: "2026-11", rep: "هند", before: 1011, after: 9999, frozen: true }]);
  });

  it("a valid empty answer clears the open months but not the closed ones", async () => {
    await mod.syncFieldSamples(true);
    await db.query("INSERT INTO closed_months(month, figures) VALUES('2026-11', '{}')");
    empty = true;
    const r = await mod.syncFieldSamples(true);
    expect(r.error).toBeUndefined();
    expect((await stored()).map(x => x.month)).toEqual(["2026-11"]);
  });
});
