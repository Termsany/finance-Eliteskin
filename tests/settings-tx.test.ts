// Read-modify-write of JSON settings against a real (test) PostgreSQL. Skipped without TEST_PG_ADMIN_URL.
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freshDb, hasPg } from "./helpers/pg";

type Tx = typeof import("@/lib/settings-tx");

describe.skipIf(!hasPg)("settings transactions (PostgreSQL)", () => {
  let T: Tx, pool: pg.Pool;
  const val = async (key: string) => (await pool.query<{ value: string }>("SELECT value FROM app_settings WHERE key=$1", [key])).rows[0]?.value ?? null;
  const set = (key: string, value: string) => pool.query("INSERT INTO app_settings(key, value) VALUES($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2", [key, value]);

  beforeAll(async () => {
    const url = await freshDb("settings");
    process.env.DATABASE_URL = url;
    T = await import("@/lib/settings-tx");
    pool = new pg.Pool({ connectionString: url, max: 4 });
  }, 60_000);
  afterAll(async () => { await pool?.end(); const { pool: p } = await import("@/lib/db"); await p.end(); });
  beforeEach(async () => { await pool.query("DELETE FROM app_settings WHERE key LIKE 't_%' OR key IN ('collection_promises','partners_notes','today_hidden')"); });

  it("corrupt JSON is never replaced by a fresh object", async () => {
    await set("t_conf", '{"12": {"amount": 5');
    await expect(T.updateSettingJson("t_conf", (cur: Record<string, unknown> | undefined) => ({ ...(cur ?? {}), "13": 1 }))).rejects.toBeInstanceOf(T.SettingsCorruptError);
    expect(await val("t_conf")).toBe('{"12": {"amount": 5');
  });

  it("a failed read is an error, not an empty setting, and nothing is written", async () => {
    await set("t_conf", '{"12":1}');
    const connect = async () => {
      const c = await pool.connect();
      const q = c.query.bind(c) as (...a: unknown[]) => Promise<unknown>;
      (c as unknown as { query: unknown }).query = (text: unknown, ...rest: unknown[]) =>
        typeof text === "string" && text.startsWith("SELECT key, value") ? Promise.reject(new Error("canceling statement due to statement timeout")) : q(text, ...rest);
      return c;
    };
    await expect(T.updateSettingJson("t_conf", () => ({}), { connect })).rejects.toThrow(/timeout/);
    expect(await val("t_conf")).toBe('{"12":1}');
  });

  it("concurrent saves to one key all land (no lost update)", async () => {
    await Promise.all(Array.from({ length: 25 }, (_, i) =>
      T.updateSettingJson("t_sup", (cur: Record<string, number> | undefined) => ({ ...(cur ?? {}), [`s${i}`]: i }))));
    expect(Object.keys(JSON.parse((await val("t_sup"))!))).toHaveLength(25);
  });

  it("concurrent saves to a key that does not exist yet do not overwrite each other", async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) =>
      T.updateSettingJson("t_new", (cur: number[] | undefined) => [...(cur ?? []), i])));
    expect(JSON.parse((await val("t_new"))!).sort((a: number, b: number) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("several keys (goal + season ratios) are saved as one unit: a failure on the second keeps the first unchanged", async () => {
    await set("t_goal", '{"2026":1000}'); await set("t_lift", '{"1":1}');
    let inserts = 0;
    const connect = async () => {
      const c = await pool.connect();
      const q = c.query.bind(c) as (...a: unknown[]) => Promise<unknown>;
      (c as unknown as { query: unknown }).query = (text: unknown, ...rest: unknown[]) =>
        typeof text === "string" && text.startsWith("INSERT INTO app_settings") && ++inserts === 2 ? Promise.reject(new Error("disk full")) : q(text, ...rest);
      return c;
    };
    await expect(T.updateSettingsJson(["t_goal", "t_lift"], () => ({ t_goal: { 2026: 2000 }, t_lift: { 1: 1.2 } }), { connect })).rejects.toThrow(/disk full/);
    expect(await val("t_goal")).toBe('{"2026":1000}');
    expect(await val("t_lift")).toBe('{"1":1}');
    await T.updateSettingsJson(["t_goal", "t_lift"], () => ({ t_goal: { 2026: 2000 }, t_lift: { 1: 1.2 } }));
    expect(JSON.parse((await val("t_goal"))!)).toEqual({ 2026: 2000 });
    expect(JSON.parse((await val("t_lift"))!)).toEqual({ 1: 1.2 });
  });

  it("an update made from a stale version is refused", async () => {
    await set("t_v", '{"a":1}');
    const { version } = await T.readSettingJson("t_v");
    await T.updateSettingJson("t_v", () => ({ a: 2 }));
    await expect(T.updateSettingJson("t_v", () => ({ a: 3 }), { expectedVersion: version })).rejects.toBeInstanceOf(T.SettingsConflictError);
    expect(JSON.parse((await val("t_v"))!)).toEqual({ a: 2 });
    const now = await T.readSettingJson("t_v");
    await T.updateSettingJson("t_v", () => ({ a: 4 }), { expectedVersion: now.version });
    expect(JSON.parse((await val("t_v"))!)).toEqual({ a: 4 });
  });

  it("returning undefined from the update changes nothing", async () => {
    await set("t_same", '{"a":1}');
    await T.updateSettingJson("t_same", () => undefined);
    expect(await val("t_same")).toBe('{"a":1}');
  });

  it("promises: corrupt stored list is not wiped by adding a promise", async () => {
    const { addPromise } = await import("@/lib/promises-data");
    await set("collection_promises", '[{"id":"a","key":"c1","amount":10,"date":"2026-12-25"');
    await expect(addPromise({ key: "c2", party: "عميل تجريبي", amount: 50, date: "2026-12-30" } as never, "2026-12-20")).rejects.toThrow();
    expect(await val("collection_promises")).toBe('[{"id":"a","key":"c1","amount":10,"date":"2026-12-25"');
  });

  it("partners' notes: corrupt notes are not wiped by saving one month", async () => {
    const { saveNote } = await import("@/lib/partners-report-data");
    await set("partners_notes", '{"2026-11": "ملاحظة');
    await expect(saveNote("2026-12", "جديد")).rejects.toThrow();
    expect(await val("partners_notes")).toBe('{"2026-11": "ملاحظة');
  });

  it("today's hidden actions: concurrent snoozes are all kept", async () => {
    const { setHidden } = await import("@/lib/today-data");
    await Promise.all(["a1", "a2", "a3", "a4", "a5"].map(id => setHidden(id, "snooze")));
    expect(Object.keys(JSON.parse((await val("today_hidden"))!)).sort()).toEqual(["a1", "a2", "a3", "a4", "a5"]);
  });
});
