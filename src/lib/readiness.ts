import { readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Readiness of this instance: the database answers AND every migration file shipped with this build is recorded in
 * schema_migrations (SELECT 1 alone only proves a connection). A database that has more migrations than this build
 * knows (an older image put back after a newer one migrated) still counts as ready, since migrations are additive.
 * The answer carries counts only — no migration names, no error text — because the health path is public.
 */
export type Readiness = { ok: boolean; db: "up" | "down"; migrations: { expected: number; applied: number; pending: number } | null };
type Q = (text: string) => Promise<{ rows: Array<Record<string, unknown>> }>;

let shipped: string[] | null = null;
/** The migration files in this build (read once; the image does not change while it runs). */
export function shippedMigrations(dir = join(process.cwd(), "migrations")) {
  if (!shipped) { try { shipped = readdirSync(dir).filter(f => f.endsWith(".sql")).sort(); } catch { shipped = []; } }
  return shipped;
}

export async function readiness(query: Q, expected: string[] = shippedMigrations()): Promise<Readiness> {
  try { await query("SELECT 1"); } catch { return { ok: false, db: "down", migrations: null }; }
  let applied: Set<string>;
  try { applied = new Set((await query("SELECT name FROM schema_migrations")).rows.map(r => String(r.name))); }
  catch { return { ok: false, db: "up", migrations: { expected: expected.length, applied: 0, pending: expected.length } }; }
  const pending = expected.filter(f => !applied.has(f)).length;
  const done = expected.length - pending;
  return { ok: expected.length > 0 && pending === 0, db: "up", migrations: { expected: expected.length, applied: done, pending } };
}
