/**
 * Against a real, isolated PostgreSQL (set TEST_DATABASE_URL, e.g. a throwaway local database with the app_settings table);
 * skipped otherwise. Proves that concurrent read-modify-write saves don't lose each other and a corrupt value is never replaced.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;
type Db = typeof import("@/lib/db");
type Js = typeof import("@/lib/json-setting");
describe.skipIf(!url)("json settings on PostgreSQL", () => {
  let pool: Db["pool"], query: Db["query"], readJsonSetting: Js["readJsonSetting"], updateJsonSetting: Js["updateJsonSetting"], withSettings: Js["withSettings"], SettingReadError: Js["SettingReadError"];
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ pool, query } = await import("@/lib/db"));
    ({ readJsonSetting, updateJsonSetting, withSettings, SettingReadError } = await import("@/lib/json-setting"));
    await query("CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
  });
  afterAll(async () => { await query("DELETE FROM app_settings WHERE key LIKE 'test_%'"); await pool.end(); });

  it("40 concurrent supplier saves all survive", async () => {
    await query("DELETE FROM app_settings WHERE key='test_conc'");
    await Promise.all(Array.from({ length: 40 }, (_, i) => updateJsonSetting<Record<string, number>>("test_conc", {}, async cur => {
      await new Promise(r => setTimeout(r, 2));
      return { ...cur, [`s${i}`]: i };
    })));
    expect(Object.keys(await readJsonSetting<Record<string, number>>("test_conc", {}))).toHaveLength(40);
  });

  it("corrupt JSON throws and stays as it was", async () => {
    await query("INSERT INTO app_settings(key,value) VALUES('test_bad','{x') ON CONFLICT(key) DO UPDATE SET value='{x'");
    await expect(updateJsonSetting<Record<string, number>>("test_bad", {}, () => ({ a: 1 }))).rejects.toBeInstanceOf(SettingReadError);
    expect((await query<{ value: string }>("SELECT value FROM app_settings WHERE key='test_bad'")).rows[0].value).toBe("{x");
  });

  it("two keys written together roll back together", async () => {
    await query("DELETE FROM app_settings WHERE key IN ('test_a','test_b')");
    await expect(withSettings(async tx => { await tx.write("test_a", { v: 1 }); await tx.read("test_b", {}); throw new Error("second step fails"); })).rejects.toThrow();
    expect((await query("SELECT 1 FROM app_settings WHERE key='test_a'")).rowCount).toBe(0);
  });
});
