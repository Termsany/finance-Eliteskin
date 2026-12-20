// Backup and restore against a real (test) PostgreSQL 16 with synthetic data. Skipped without TEST_PG_ADMIN_URL.
process.env.TZ = "Asia/Riyadh";   // the server's zone: dates must come back as the same calendar day
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDb, hasPg } from "./helpers/pg";

type BackupMod = typeof import("@/lib/backup");
type DiskMod = typeof import("@/lib/backup-disk");

describe.skipIf(!hasPg)("backup and restore (PostgreSQL)", () => {
  let src = "", B: BackupMod, D: DiskMod, pool: pg.Pool;
  const connect = () => pool.connect();

  beforeAll(async () => {
    src = await freshDb("src");
    process.env.DATABASE_URL = src;
    B = await import("@/lib/backup");
    D = await import("@/lib/backup-disk");
    pool = new pg.Pool({ connectionString: src, max: 4 });
    // synthetic data: parents and children, money columns, dates, settings with secrets
    await pool.query(`INSERT INTO reps(id, name) VALUES (1,'مندوب أ'),(2,'مندوب ب')`);
    await pool.query(`SELECT setval('reps_id_seq', 2)`);
    await pool.query(`INSERT INTO app_expenses(name, cat, amount, type, date) VALUES ('إيجار تجريبي','إيجار',1234.56,'once','2026-01-05'),('كهرباء','مرافق',99.99,'once','2026-02-28')`);
    await pool.query(`INSERT INTO offset_orders(supplier, client, order_date) VALUES ('مورد تجريبي','عميل تجريبي','2026-03-01'),('مورد تجريبي','عميل 2','2026-03-02')`);
    const oo = await pool.query<{ id: string }>("SELECT id FROM offset_orders ORDER BY id");
    for (const [i, o] of oo.rows.entries()) {
      await pool.query(`INSERT INTO offset_order_items(order_id, line, item, qty, client_price, my_price) VALUES ($1,1,'منتج',2,10.5,9),($1,2,'منتج 2',${i + 1},7.25,6)`, [o.id]);
    }
    await pool.query(`INSERT INTO app_settings(key, value) VALUES
      ('password_hash','scrypt$c2FsdA==$aGFzaA=='),('password_version','111'),('daftra_key','enc.key.value'),('briefing_webhook','https://hooks.example.invalid/T0K3N'),
      ('last_login','2026-01-01T00:00:00Z|10.0.0.1'),('fx_rates','{"USD":3.75}'),('profit_goal','{"2026":1000}'),('some_future_key','x')
      ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
  }, 60_000);
  afterAll(async () => { await pool?.end(); const { pool: p } = await import("@/lib/db"); await p.end(); });

  it("fails the whole backup when a required table cannot be read (never an empty table)", async () => {
    const failing = async () => {
      const c = await pool.connect();
      const q = c.query.bind(c) as (...a: unknown[]) => Promise<unknown>;
      (c as unknown as { query: unknown }).query = (text: unknown, ...rest: unknown[]) => {
        const t = typeof text === "string" ? text : (text as { text: string }).text;
        if (/FROM offset_order_items\b/.test(t)) return Promise.reject(new Error("permission denied for table offset_order_items"));
        return q(text, ...rest);
      };
      return c;
    };
    await expect(B.buildBackup("full", failing)).rejects.toThrow(/offset_order_items/);
    await expect(B.buildBackup("download", failing)).rejects.toThrow();
  });

  it("reads every table in one consistent snapshot", async () => {
    let injected = false;
    const racing = async () => {
      const c = await pool.connect();
      const q = c.query.bind(c) as (...a: unknown[]) => Promise<unknown>;
      (c as unknown as { query: unknown }).query = async (text: unknown, ...rest: unknown[]) => {
        const r = await q(text, ...rest);
        const t = typeof text === "string" ? text : (text as { text: string }).text;
        // after the first table is read, another connection adds a row to a later table and commits
        if (!injected && /FROM fin_settings\b/.test(t)) { injected = true; await pool.query(`INSERT INTO app_expenses(name, cat, amount, type, date) VALUES ('أثناء النسخ','أخرى',5,'once','2026-04-01')`); }
        return r;
      };
      return c;
    };
    const b = await B.buildBackup("full", racing);
    expect(injected).toBe(true);
    expect(b.tables.app_expenses.map(r => (r as { name: string }).name)).not.toContain("أثناء النسخ");
    expect(b.counts.app_expenses).toBe(2);
    await pool.query(`DELETE FROM app_expenses WHERE name='أثناء النسخ'`);
  });

  it("the browser download keeps only allow-listed settings", async () => {
    const b = await B.buildBackup("download", connect);
    const keys = (b.tables.app_settings as Array<{ key: string }>).map(r => r.key);
    expect(b.kind).toBe("download");
    for (const k of ["password_hash", "password_version", "daftra_key", "briefing_webhook", "last_login", "some_future_key"]) expect(keys).not.toContain(k);
    expect(keys).toEqual(expect.arrayContaining(["fx_rates", "profit_goal"]));
    const full = await B.buildBackup("full", connect);
    expect((full.tables.app_settings as Array<{ key: string }>).map(r => r.key)).toEqual(expect.arrayContaining(["password_hash", "daftra_key"]));
  });

  it("restores a full backup into an empty database: counts, totals, relations, dates and sequences match", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fe-bk-"));
    const name = await D.writeNightlyBackup({ dir, build: () => B.buildBackup("full", connect) });
    const file = join(dir, name);
    const dst = await freshDb("dst");
    const r = spawnSync(process.execPath, ["scripts/restore-backup.mjs", file, "--replace"], { env: { ...process.env, DATABASE_URL: dst }, encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const a = new pg.Client({ connectionString: src }), z = new pg.Client({ connectionString: dst });
    await a.connect(); await z.connect();
    try {
      const sql = [
        ...B.APP_TABLES.map(t => `SELECT '${t}' t, count(*)::text n FROM ${t}`),
        `SELECT 'sum_expenses', sum(amount)::text FROM app_expenses`,
        `SELECT 'sum_items', sum(qty*client_price - my_price)::text FROM offset_order_items`,
        `SELECT 'items_join', count(*)::text FROM offset_order_items i JOIN offset_orders o ON o.id=i.order_id`,
        `SELECT 'dates', string_agg(date::text, ',' ORDER BY date) FROM app_expenses`,
        `SELECT 'settings', string_agg(key||'='||value, ';' ORDER BY key) FROM app_settings`,
      ].join(" UNION ALL ");
      const [x, y] = await Promise.all([a.query(sql), z.query(sql)]);
      expect(y.rows).toEqual(x.rows);
      expect(y.rows.find(r => r.t === "dates")?.n).toBe("2026-01-05,2026-02-28");
      // sequences moved past the restored ids: a new row does not collide
      await z.query(`INSERT INTO offset_orders(supplier, client, order_date) VALUES ('جديد','جديد','2026-05-01')`);
      await z.query(`INSERT INTO reps(name) VALUES ('جديد')`);
    } finally { await a.end(); await z.end(); }
  }, 60_000);

  it("a browser download restore does not wipe the target's password or secrets", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fe-bk-"));
    const b = await B.buildBackup("download", connect);
    const file = join(dir, "download.json");
    writeFileSync(file, JSON.stringify(b));
    const dst = await freshDb("dst2");
    const z = new pg.Client({ connectionString: dst }); await z.connect();
    try {
      await z.query(`INSERT INTO app_settings(key, value) VALUES ('password_hash','target-hash')`);
      const r = spawnSync(process.execPath, ["scripts/restore-backup.mjs", file, "--replace"], { env: { ...process.env, DATABASE_URL: dst }, encoding: "utf8" });
      expect(r.status).toBe(0);
      const s = await z.query("SELECT key, value FROM app_settings WHERE key IN ('password_hash','fx_rates') ORDER BY key");
      expect(s.rows).toEqual([{ key: "fx_rates", value: '{"USD":3.75}' }, { key: "password_hash", value: "target-hash" }]);
    } finally { await z.end(); }
    expect(readdirSync(dir)).toEqual(["download.json"]);
  }, 60_000);

  it("refuses to replace data without --replace and leaves the target untouched", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fe-bk-"));
    const name = await D.writeNightlyBackup({ dir, build: () => B.buildBackup("full", connect) });
    const dst = await freshDb("dst3");
    const z = new pg.Client({ connectionString: dst }); await z.connect();
    try {
      await z.query(`INSERT INTO app_expenses(name, cat, amount, type, date) VALUES ('موجود','أخرى',1,'once','2026-01-01')`);
      const r = spawnSync(process.execPath, ["scripts/restore-backup.mjs", join(dir, name)], { env: { ...process.env, DATABASE_URL: dst }, encoding: "utf8" });
      expect(r.status).not.toBe(0);
      expect((await z.query("SELECT name FROM app_expenses")).rows).toEqual([{ name: "موجود" }]);
    } finally { await z.end(); }
  }, 60_000);

  it("rows that point at Daftra's not-yet-synced mirror stop the restore unless --defer-mirror-refs", async () => {
    await pool.query(`INSERT INTO daftra_products(id, name) VALUES (9001,'منتج دفترة تجريبي') ON CONFLICT DO NOTHING`);
    await pool.query(`UPDATE reps SET product_id=9001 WHERE id=1`);
    try {
      const dir = mkdtempSync(join(tmpdir(), "fe-bk-"));
      const file = join(dir, await D.writeNightlyBackup({ dir, build: () => B.buildBackup("full", connect) }));
      const dst = await freshDb("dst5");
      const env = { ...process.env, DATABASE_URL: dst };
      const strict = spawnSync(process.execPath, ["scripts/restore-backup.mjs", file, "--replace"], { env, encoding: "utf8" });
      expect(strict.status).not.toBe(0);
      expect(strict.stderr).toMatch(/reps.*--defer-mirror-refs.*nothing was changed/s);
      const ok = spawnSync(process.execPath, ["scripts/restore-backup.mjs", file, "--replace", "--defer-mirror-refs"], { env, encoding: "utf8" });
      expect(ok.status).toBe(0);
      const z = new pg.Client({ connectionString: dst }); await z.connect();
      try { expect((await z.query("SELECT product_id::int p FROM reps WHERE id=1")).rows).toEqual([{ p: 9001 }]); } finally { await z.end(); }
    } finally { await pool.query(`UPDATE reps SET product_id=NULL WHERE id=1`); }
  }, 60_000);

  it("refuses a corrupt or truncated backup file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fe-bk-"));
    const file = join(dir, "bad.json");
    writeFileSync(file, '{"app":"elite-finance","kind":"full","tables":{"app_expenses":[');
    const dst = await freshDb("dst4");
    const r = spawnSync(process.execPath, ["scripts/restore-backup.mjs", file, "--replace"], { env: { ...process.env, DATABASE_URL: dst }, encoding: "utf8" });
    expect(r.status).not.toBe(0);
  }, 60_000);
});
