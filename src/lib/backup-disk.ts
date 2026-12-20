import * as fsp from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { buildBackup, checkBackup, type Backup } from "@/lib/backup";

/** Where nightly backups land. BACKUP_DIR (a mounted volume in production) or ./backups. */
const defaultDir = () => process.env.BACKUP_DIR || join(process.cwd(), "backups");
const KEEP = 14;
const PREFIX = "elite-finance-";
const STATUS_FILE = "backup-status.json";
/** A finished backup's file name. Temporary files start with "." and never match. */
export const isBackupFile = (f: string) => f.startsWith(PREFIX) && f.endsWith(".json");

export type BackupStatus = {
  last_success: { at: string; file: string; bytes: number; rows: number } | null;
  last_failure: { at: string; stage: string; message: string } | null;
};
type Io = Pick<typeof fsp, "mkdir" | "open" | "rename" | "readFile" | "readdir" | "unlink" | "stat" | "writeFile">;
type Opts = { dir?: string; keep?: number; build?: () => Promise<Backup>; io?: Io };

// kept in memory too (per directory), so a failure that also stops the status file from being written still shows
const mem = globalThis as unknown as { __efBackupStatus?: Record<string, BackupStatus> };
const empty = (): BackupStatus => ({ last_success: null, last_failure: null });

/** An error message safe to show: no connection strings, passwords or file contents, one line, short. */
export function safeMessage(e: unknown) {
  return String((e as Error)?.message ?? e)
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s@/]*@[^\s]*/gi, "[url]")
    .replace(/(password|secret|token|key)=\S+/gi, "$1=[hidden]")
    .replace(/\s+/g, " ").slice(0, 200);
}

async function fsyncDir(io: Io, dir: string) {
  // makes the rename itself durable; not every file system allows opening a directory, so failure here is not fatal
  try { const h = await io.open(dir, "r"); try { await h.sync(); } finally { await h.close(); } } catch { /* best effort */ }
}

async function saveStatus(io: Io, dir: string, s: BackupStatus) {
  (mem.__efBackupStatus ??= {})[dir] = s;
  const tmp = join(dir, `.${STATUS_FILE}.${randomBytes(4).toString("hex")}.tmp`);
  try { await io.writeFile(tmp, JSON.stringify(s), { mode: 0o600 }); await io.rename(tmp, join(dir, STATUS_FILE)); }
  catch { await io.unlink(tmp).catch(() => {}); }
}

/** Last success and last failure of the nightly backup (from memory, else the status file next to the backups). */
export async function readBackupStatus(opts: { dir?: string; io?: Io } = {}): Promise<BackupStatus & { files: number; newest: string | null }> {
  const dir = opts.dir ?? defaultDir(), io = opts.io ?? fsp;
  let s = mem.__efBackupStatus?.[dir] ?? null;
  if (!s) { try { s = JSON.parse(await io.readFile(join(dir, STATUS_FILE), "utf8")) as BackupStatus; } catch { s = empty(); } }
  const files = (await io.readdir(dir).catch(() => [] as string[])).filter(isBackupFile).sort();
  return { last_success: s.last_success ?? null, last_failure: s.last_failure ?? null, files: files.length, newest: files.at(-1) ?? null };
}

/**
 * Writes one dated full backup (it stays on the server). The copy is written to a temporary file (mode 0600) in the same
 * directory, flushed to disk, read back and checked (valid JSON, every table, row counts), then renamed into place.
 * Only after that are old copies pruned to the last KEEP, so a failed or partial write never costs an older backup,
 * and a partial file is never counted as a backup. Success and failure are recorded (without secrets).
 */
export async function writeNightlyBackup(opts: Opts = {}) {
  const dir = opts.dir ?? defaultDir(), keep = opts.keep ?? KEEP, io = opts.io ?? fsp;
  const build = opts.build ?? (() => buildBackup("full"));
  const prev = (await readBackupStatus({ dir, io }).catch(() => empty())) as BackupStatus;
  let stage = "prepare", tmp: string | null = null;
  try {
    await io.mkdir(dir, { recursive: true, mode: 0o700 });
    stage = "read";
    const backup = await build();
    const body = JSON.stringify(backup);
    const name = `${PREFIX}${backup.taken_at.slice(0, 19).replace(/[:T]/g, "-")}.json`;
    stage = "write";
    tmp = join(dir, `.${name}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
    const h = await io.open(tmp, "wx", 0o600);
    try { await h.writeFile(body, "utf8"); await h.sync(); } finally { await h.close(); }
    stage = "verify";
    const back = await io.readFile(tmp, "utf8");
    let parsed: unknown;
    try { parsed = JSON.parse(back); } catch { throw new Error("the written file is not valid JSON (partial write?)"); }
    const bad = checkBackup(parsed);
    if (bad) throw new Error(`the written file failed its check: ${bad}`);
    for (const [t, n] of Object.entries(backup.counts)) if ((parsed as Backup).counts[t] !== n) throw new Error(`table ${t}: count changed while writing`);
    stage = "rename";
    await io.rename(tmp, join(dir, name));
    tmp = null;
    await fsyncDir(io, dir);
    // only now, with the new copy safely in place, drop the oldest ones
    stage = "prune";
    const files = (await io.readdir(dir)).filter(isBackupFile).sort();
    for (const f of files.slice(0, Math.max(0, files.length - keep))) if (f !== name) await io.unlink(join(dir, f)).catch(() => {});
    const rows = Object.values(backup.counts).reduce((a, n) => a + n, 0);
    await saveStatus(io, dir, { last_success: { at: new Date().toISOString(), file: name, bytes: Buffer.byteLength(body), rows }, last_failure: prev.last_failure });
    return name;
  } catch (e) {
    if (tmp) await io.unlink(tmp).catch(() => {});
    await saveStatus(io, dir, { last_success: prev.last_success, last_failure: { at: new Date().toISOString(), stage, message: safeMessage(e) } });
    throw e;
  }
}

/**
 * Runs a backup if the newest finished one on disk is older than ~20 hours (so once a day is enough, whenever the
 * server is up). After a failure it waits an hour before trying again instead of retrying every tick.
 */
export async function backupIfDue(opts: Opts = {}) {
  const dir = opts.dir ?? defaultDir(), io = opts.io ?? fsp;
  try {
    await io.mkdir(dir, { recursive: true, mode: 0o700 });
    const files = (await io.readdir(dir)).filter(isBackupFile);
    let newest = 0;
    for (const f of files) { const s = await io.stat(join(dir, f)).catch(() => null); if (s) newest = Math.max(newest, s.mtimeMs); }
    if (Date.now() - newest <= 20 * 3600_000) return null;
    const st = await readBackupStatus({ dir, io });
    if (st.last_failure && Date.now() - Date.parse(st.last_failure.at) < 3600_000 && (!st.last_success || st.last_failure.at > st.last_success.at)) return null;
    return await writeNightlyBackup(opts);
  } catch (e) { console.error("nightly backup failed:", safeMessage(e)); return null; }
}
