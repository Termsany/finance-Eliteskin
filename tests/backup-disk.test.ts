import * as fsp from "node:fs/promises";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_TABLES, type Backup } from "@/lib/backup";
import { backupIfDue, readBackupStatus, safeMessage, writeNightlyBackup } from "@/lib/backup-disk";

// synthetic backups only; no database needed here
function fake(at = "2026-12-20T01:02:03.000Z", rows = 2): Backup {
  const tables: Record<string, unknown[]> = Object.fromEntries([...APP_TABLES, "app_settings"].map(t => [t, []]));
  tables.app_expenses = Array.from({ length: rows }, (_, i) => ({ id: i + 1, amount: "10.00" }));
  return { app: "elite-finance", version: 3, kind: "full", taken_at: at, tables, counts: Object.fromEntries(Object.entries(tables).map(([t, r]) => [t, r.length])) };
}
const dirWith = (...names: string[]) => { const d = mkdtempSync(join(tmpdir(), "fe-disk-")); for (const n of names) writeFileSync(join(d, n), "{}"); return d; };
const olds = (n: number) => Array.from({ length: n }, (_, i) => `elite-finance-2026-01-${String(i + 1).padStart(2, "0")}-00-00-00.json`);

describe("nightly backup on disk", () => {
  it("writes a complete, private file and records the success", async () => {
    const dir = dirWith();
    const name = await writeNightlyBackup({ dir, build: async () => fake() });
    expect(name).toBe("elite-finance-2026-12-20-01-02-03.json");
    expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(join(dir, name), "utf8")).counts.app_expenses).toBe(2);
    expect(readdirSync(dir).filter(f => f.startsWith("."))).toEqual([]);   // no temp file left
    const st = await readBackupStatus({ dir });
    expect(st.last_success?.file).toBe(name);
    expect(st.last_failure).toBeNull();
    expect(st.files).toBe(1);
  });

  it("a read failure writes nothing, prunes nothing and is recorded", async () => {
    const dir = dirWith(...olds(14));
    await expect(writeNightlyBackup({ dir, keep: 14, build: async () => { throw new Error("could not read table reps"); } })).rejects.toThrow(/reps/);
    expect(readdirSync(dir).filter(f => f.endsWith(".json") && f.startsWith("elite"))).toHaveLength(14);
    const st = await readBackupStatus({ dir });
    expect(st.last_failure).toMatchObject({ stage: "read" });
    expect(st.last_success).toBeNull();
  });

  it("a write failure (disk full) leaves no partial file and keeps every older backup", async () => {
    const dir = dirWith(...olds(14));
    const io = { ...fsp, open: (async (p: string, f: string, m?: number) => {
      const h = await fsp.open(p, f, m);
      return Object.assign(Object.create(h), { writeFile: async (d: string) => { await h.writeFile(d.slice(0, 20)); throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); }, sync: () => h.sync(), close: () => h.close() });
    }) as typeof fsp.open };
    await expect(writeNightlyBackup({ dir, keep: 14, io, build: async () => fake() })).rejects.toThrow(/ENOSPC/);
    const files = readdirSync(dir);
    expect(files.filter(f => f.startsWith("."))).toEqual([]);
    expect(files).not.toContain("elite-finance-2026-12-20-01-02-03.json");
    expect(files.filter(f => f.startsWith("elite-finance-"))).toHaveLength(14);
    expect((await readBackupStatus({ dir })).last_failure).toMatchObject({ stage: "write" });
  });

  it("a silently truncated write is caught by the read-back check and never counted", async () => {
    const dir = dirWith(...olds(3));
    const io = { ...fsp, open: (async (p: string, f: string, m?: number) => {
      const h = await fsp.open(p, f, m);
      return Object.assign(Object.create(h), { writeFile: (d: string) => h.writeFile(d.slice(0, d.length - 10)), sync: () => h.sync(), close: () => h.close() });
    }) as typeof fsp.open };
    await expect(writeNightlyBackup({ dir, keep: 3, io, build: async () => fake() })).rejects.toThrow(/not valid JSON/);
    expect(readdirSync(dir).sort()).toEqual([...olds(3), "backup-status.json"].sort());
    expect((await readBackupStatus({ dir })).last_failure).toMatchObject({ stage: "verify" });
  });

  it("a backup whose rows do not match its own counts is refused", async () => {
    const dir = dirWith();
    const b = fake(); b.counts.app_expenses = 5;
    await expect(writeNightlyBackup({ dir, build: async () => b })).rejects.toThrow(/app_expenses/);
    expect(readdirSync(dir).filter(f => f.startsWith("elite-finance-"))).toEqual([]);
  });

  it("a failed rename keeps the older backups and removes the temp file", async () => {
    const dir = dirWith(...olds(2));
    const io = { ...fsp, rename: (async (a: string, b: string) => { if (b.includes("elite-finance-2026-12")) throw new Error("EIO"); return fsp.rename(a, b); }) as typeof fsp.rename };
    await expect(writeNightlyBackup({ dir, keep: 1, io, build: async () => fake() })).rejects.toThrow(/EIO/);
    expect(readdirSync(dir).filter(f => f.startsWith("elite-finance-") || f.startsWith(".elite"))).toEqual(olds(2));
  });

  it("prunes to the newest `keep` only after the new copy is in place", async () => {
    const dir = dirWith(...olds(5));
    const name = await writeNightlyBackup({ dir, keep: 3, build: async () => fake() });
    expect(readdirSync(dir).filter(f => f.startsWith("elite-finance-")).sort()).toEqual([...olds(5).slice(3), name]);
  });

  it("a failure keeps the last success, and the message carries no secrets", async () => {
    const dir = dirWith();
    await writeNightlyBackup({ dir, build: async () => fake() });
    await expect(writeNightlyBackup({ dir, build: async () => { throw new Error("connect failed postgres://finance:S3cret@db:5432/finance password=S3cret"); } })).rejects.toThrow();
    const st = await readBackupStatus({ dir });
    expect(st.last_success).not.toBeNull();
    expect(JSON.stringify(st)).not.toContain("S3cret");
    expect(safeMessage(new Error("x token=abc key=def"))).toBe("x token=[hidden] key=[hidden]");
  });

  it("backupIfDue ignores temp files and waits an hour after a failure", async () => {
    const dir = dirWith(".elite-finance-2026-12-20-00-00-00.json.1.ab.tmp");
    let calls = 0;
    const failing = async () => { calls++; throw new Error("db down"); };
    expect(await backupIfDue({ dir, build: failing })).toBeNull();
    expect(calls).toBe(1);   // the temp file did not count as a recent backup
    expect(await backupIfDue({ dir, build: failing })).toBeNull();
    expect(calls).toBe(1);   // no retry within the hour
    expect(existsSync(join(dir, "backup-status.json"))).toBe(true);
  });
});
