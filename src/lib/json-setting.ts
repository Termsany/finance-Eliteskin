import { pool, query } from "@/lib/db";

/**
 * Strict reads and locked read-modify-write for the JSON objects kept in `app_settings` (supplier confirmations, the year goal and
 * season ratios, the expense budget, the saved cash forecast).
 *
 * The plain `getSetting` turns a failed query into "nothing saved"; writing back after such a read would replace every saved entry
 * with an empty object. Here a failed query or corrupt JSON throws `SettingReadError`, and only a row that is really absent gives the
 * fallback. Writes run in one transaction under an advisory lock on the key, so two saves cannot overwrite each other.
 */
export class SettingReadError extends Error {
  constructor(public key: string, cause: unknown) { super(`setting ${key} could not be read`); this.cause = cause; }
}
type Run = (text: string, values?: unknown[]) => Promise<{ rows: Array<{ value: string }> }>;

function parse<T>(key: string, raw: string | undefined, fallback: T): T {
  if (raw === undefined) return fallback;
  try {
    const v = JSON.parse(raw) as unknown;
    if (v === null || typeof v !== "object" || Array.isArray(v) !== Array.isArray(fallback)) throw new Error("unexpected shape");
    return v as T;
  } catch (e) { throw new SettingReadError(key, e); }
}
async function readWith<T>(run: Run, key: string, fallback: T, lock: boolean): Promise<T> {
  let rows: Array<{ value: string }>;
  try { rows = (await run(`SELECT value FROM app_settings WHERE key=$1${lock ? " FOR UPDATE" : ""}`, [key])).rows; }
  catch (e) { throw new SettingReadError(key, e); }
  return parse(key, rows[0]?.value, fallback);
}

/** The saved JSON object, or `fallback` only when no row exists. Throws on a failed query or corrupt JSON. */
export const readJsonSetting = <T>(key: string, fallback: T) => readWith<T>((t, v) => query<{ value: string }>(t, v), key, fallback, false);

export type SettingsTx = {
  read<T>(key: string, fallback: T): Promise<T>;
  write(key: string, value: unknown): Promise<void>;
};
/** Runs `fn` in one transaction; each key read through `tx.read` is locked until commit. Nothing is written if anything throws. */
export async function withSettings<R>(fn: (tx: SettingsTx) => Promise<R>): Promise<R> {
  const c = await pool.connect();
  const run: Run = (t, v) => c.query(t, v) as unknown as ReturnType<Run>;
  try {
    await c.query("BEGIN");
    const tx: SettingsTx = {
      async read<T>(key: string, fallback: T) {
        await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`app_settings:${key}`]);
        return readWith<T>(run, key, fallback, true);
      },
      async write(key, value) {
        await c.query("INSERT INTO app_settings(key, value, updated_at) VALUES($1,$2,now()) ON CONFLICT(key) DO UPDATE SET value=$2, updated_at=now()", [key, JSON.stringify(value)]);
      },
    };
    const out = await fn(tx);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { c.release(); }
}

/** Read-modify-write of one key under the lock. */
export const updateJsonSetting = <T>(key: string, fallback: T, mutate: (cur: T) => T | Promise<T>) =>
  withSettings(async tx => { const next = await mutate(await tx.read(key, fallback)); await tx.write(key, next); return next; });
