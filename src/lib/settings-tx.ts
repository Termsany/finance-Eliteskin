import type { PoolClient } from "pg";
import { pool } from "@/lib/db";

/**
 * Safe read-modify-write for settings stored as JSON in app_settings (supplier confirmations, goals, budgets, notes…).
 *
 * `getSetting` (settings.ts) answers "absent" when the read fails, and most JSON readers answer `{}` or `[]` when the
 * text does not parse; writing back after either wipes what was there. These helpers instead:
 *  - read and write in one transaction on one connection, holding a per-key advisory lock, so two saves to the same key
 *    run one after the other (the lock covers keys that do not exist yet, which row locks cannot);
 *  - treat a failed read as an error (never as "empty") and corrupt JSON as an error (SettingsCorruptError), writing nothing;
 *  - optionally check a version (the row's updated_at) read earlier, refusing the write if someone changed it since
 *    (SettingsConflictError), for screens that edit what they showed;
 *  - save several keys as one unit (e.g. the year's goal together with its season ratios): all or none.
 */
export class SettingsCorruptError extends Error {
  constructor(readonly key: string) { super(`setting ${key} holds invalid JSON — not overwritten`); this.name = "SettingsCorruptError"; }
}
export class SettingsConflictError extends Error {
  constructor(readonly key: string) { super(`setting ${key} was changed by someone else since it was read`); this.name = "SettingsConflictError"; }
}

type Connect = () => Promise<PoolClient>;
type Opts = { connect?: Connect };
/** A version token for a setting: its updated_at as text, or "absent". */
export type SettingVersion = string;
const ABSENT: SettingVersion = "absent";

async function readRows(c: PoolClient, keys: string[]) {
  const r = await c.query<{ key: string; value: string; v: string }>("SELECT key, value, updated_at::text v FROM app_settings WHERE key = ANY($1)", [keys]);
  return new Map(r.rows.map(x => [x.key, x]));
}
function parse(key: string, raw: string | undefined): unknown {
  if (raw === undefined) return undefined;
  try { return JSON.parse(raw); } catch { throw new SettingsCorruptError(key); }
}

/** Reads one JSON setting with its version. A failed read or corrupt JSON throws; a missing key gives `value: undefined`. */
export async function readSettingJson<T = unknown>(key: string, opts: Opts = {}): Promise<{ value: T | undefined; version: SettingVersion }> {
  const c = await (opts.connect ?? (() => pool.connect()))();
  try {
    const row = (await readRows(c, [key])).get(key);
    return { value: parse(key, row?.value) as T | undefined, version: row?.v ?? ABSENT };
  } finally { c.release(); }
}

/**
 * Runs `fn` on the current values of `keys` (undefined for a missing key) inside one locked transaction and writes back
 * every key it returns. Keys it leaves out (or sets to undefined) are not touched. Returns what was written.
 */
export async function updateSettingsJson<R extends Record<string, unknown>>(
  keys: string[],
  fn: (current: Record<string, unknown>) => R | undefined | Promise<R | undefined>,
  opts: Opts & { expectedVersions?: Record<string, SettingVersion> } = {},
): Promise<R | undefined> {
  const sorted = [...new Set(keys)].sort();   // a fixed lock order, so two multi-key saves cannot deadlock
  const c = await (opts.connect ?? (() => pool.connect()))();
  let broken = false;
  try {
    await c.query("BEGIN");
    for (const k of sorted) await c.query("SELECT pg_advisory_xact_lock(hashtext('app_settings'), hashtext($1))", [k]);
    const rows = await readRows(c, sorted);
    const current: Record<string, unknown> = {};
    for (const k of sorted) {
      const want = opts.expectedVersions?.[k];
      if (want !== undefined && want !== (rows.get(k)?.v ?? ABSENT)) throw new SettingsConflictError(k);
      current[k] = parse(k, rows.get(k)?.value);
    }
    const next = await fn(current);
    if (next) {
      for (const [k, v] of Object.entries(next)) {
        if (!sorted.includes(k)) throw new Error(`updateSettingsJson: ${k} was not locked`);
        if (v === undefined) continue;
        await c.query("INSERT INTO app_settings(key, value, updated_at) VALUES($1,$2,clock_timestamp()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=clock_timestamp()", [k, JSON.stringify(v)]);
      }
    }
    await c.query("COMMIT");
    return next;
  } catch (e) {
    broken = true;
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { c.release(broken ? true : undefined); }
}

/** One-key form of `updateSettingsJson`: `fn` gets the current value (undefined when missing); returning undefined writes nothing. */
export async function updateSettingJson<T>(
  key: string,
  fn: (current: T | undefined) => T | undefined | Promise<T | undefined>,
  opts: Opts & { expectedVersion?: SettingVersion } = {},
): Promise<T | undefined> {
  const r = await updateSettingsJson([key], async cur => {
    const v = await fn(cur[key] as T | undefined);
    return v === undefined ? undefined : { [key]: v };
  }, { connect: opts.connect, expectedVersions: opts.expectedVersion !== undefined ? { [key]: opts.expectedVersion } : undefined });
  return r?.[key] as T | undefined;
}
