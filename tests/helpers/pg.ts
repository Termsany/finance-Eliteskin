import { spawnSync } from "node:child_process";
import pg from "pg";

/**
 * Throwaway PostgreSQL databases for the tests that need a real server (backup, restore, settings transactions).
 * Set TEST_PG_ADMIN_URL to a superuser connection on a TEST server (never production), e.g.
 *   TEST_PG_ADMIN_URL=postgres://postgres@localhost:5499/postgres
 * Without it those tests are skipped. Every database created here is named fe_backup_* and holds synthetic data only.
 */
export const ADMIN_URL = process.env.TEST_PG_ADMIN_URL || "";
export const hasPg = !!ADMIN_URL;

export function dbUrl(name: string) {
  const u = new URL(ADMIN_URL);
  u.pathname = `/${name}`;
  return u.toString();
}

/** Drops and recreates `fe_backup_<suffix>`; with `migrate` runs scripts/migrate.mjs against it. Returns its URL. */
export async function freshDb(suffix: string, migrate = true) {
  const name = `fe_backup_${suffix}`.replace(/[^a-z0-9_]/g, "_");
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally { await admin.end(); }
  const url = dbUrl(name);
  if (migrate) {
    const r = spawnSync(process.execPath, ["scripts/migrate.mjs"], { env: { ...process.env, DATABASE_URL: url }, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`migrate failed: ${r.stderr}`);
  }
  return url;
}
