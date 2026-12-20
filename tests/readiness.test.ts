import { describe, expect, it } from "vitest";
import { readiness } from "@/lib/readiness";

const q = (applied: string[] | Error) => async (text: string) => {
  if (applied instanceof Error) throw applied;
  if (/schema_migrations/.test(text)) return { rows: applied.map(name => ({ name })) };
  return { rows: [{ "?column?": 1 }] };
};

describe("readiness", () => {
  it("is ready only when every migration file shipped with this build is applied", async () => {
    expect(await readiness(q(["001_a.sql", "002_b.sql"]), ["001_a.sql", "002_b.sql"])).toEqual({ ok: true, db: "up", migrations: { expected: 2, applied: 2, pending: 0 } });
    // SELECT 1 works but a migration is missing: not ready
    expect(await readiness(q(["001_a.sql"]), ["001_a.sql", "002_b.sql"])).toEqual({ ok: false, db: "up", migrations: { expected: 2, applied: 1, pending: 1 } });
  });
  it("a database that is ahead (rolled-back image on a newer schema) is still ready", async () => {
    expect((await readiness(q(["001_a.sql", "002_b.sql", "003_c.sql"]), ["001_a.sql", "002_b.sql"])).ok).toBe(true);
  });
  it("no migrations table yet, or the database down, is not ready", async () => {
    expect(await readiness(q(new Error('relation "schema_migrations" does not exist')), ["001_a.sql"])).toMatchObject({ ok: false });
    expect(await readiness(q(new Error("ECONNREFUSED")), ["001_a.sql"])).toMatchObject({ ok: false, db: "down" });
  });
  it("a build that ships no migration files is not ready (wrong working directory)", async () => {
    expect((await readiness(q(["001_a.sql"]), [])).ok).toBe(false);
  });
});
