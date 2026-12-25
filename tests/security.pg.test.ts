/** Sign-in limits, sign-out and the security log on a real, isolated PostgreSQL (TEST_DATABASE_URL); skipped otherwise. Synthetic data only. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (h.cookie ? { value: h.cookie } : undefined) }), headers: async () => new Headers() }));
const url = process.env.TEST_DATABASE_URL;
const PW = "synthetic-Owner-pass-1";
describe.skipIf(!url)("sign-in security on PostgreSQL", () => {
  let query: typeof import("@/lib/db")["query"], pool: typeof import("@/lib/db")["pool"], S: typeof import("@/lib/session");
  let login: (r: Request) => Promise<Response>, logout: (r: Request) => Promise<Response>;
  const saved = new Map<string, string>();
  const KEYS = ["password_hash", "password_version", "last_login"];
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!); vi.stubEnv("SESSION_SECRET", "synthetic-session-secret-0123456789"); vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    ({ query, pool } = await import("@/lib/db")); S = await import("@/lib/session");
    ({ POST: login } = await import("@/app/api/auth/login/route")); ({ POST: logout } = await import("@/app/api/auth/logout/route"));
    await query("CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
    await query("CREATE TABLE IF NOT EXISTS login_attempts (key text PRIMARY KEY, attempts int NOT NULL DEFAULT 0, window_started_at timestamptz NOT NULL DEFAULT now(), blocked_until timestamptz)");
    await query("CREATE TABLE IF NOT EXISTS audit_logs (id bigserial PRIMARY KEY, actor_id text, action text NOT NULL, entity text NOT NULL DEFAULT '', entity_id text, details jsonb, created_at timestamptz NOT NULL DEFAULT now())");
    for (const r of (await query<{ key: string; value: string }>("SELECT key, value FROM app_settings WHERE key = ANY($1)", [KEYS])).rows) saved.set(r.key, r.value);
  });
  let from = 0; // the log is append-only: each test reads only the rows after its start
  const clear = async () => { await query("DELETE FROM login_attempts WHERE key LIKE 'login:%'"); from = Number((await query<{ n: string }>("SELECT COALESCE(max(id),0) n FROM audit_logs")).rows[0].n); await query("DELETE FROM app_settings WHERE key = ANY($1)", [KEYS]); };
  beforeEach(async () => { await clear(); await query("INSERT INTO app_settings(key,value) VALUES('password_hash',$1)", [await S.hashPassword(PW)]); });
  afterAll(async () => {
    await clear();
    for (const [k, v] of saved) await query("INSERT INTO app_settings(key,value) VALUES($1,$2)", [k, v]);
    await pool.end(); vi.unstubAllEnvs();
  });
  const try_ = (password: string, ip: string) => login(new Request("http://localhost/api/auth/login", { method: "POST", headers: { "x-forwarded-for": ip }, body: JSON.stringify({ password }) }));
  const token = (r: Response) => /ef_session=([^;]*)/.exec(r.headers.get("set-cookie") || "")![1];
  const kinds = async () => (await query<{ kind: string }>("SELECT action kind FROM audit_logs WHERE entity='security' AND id>$1 ORDER BY id", [from])).rows.map(x => x.kind);

  it("30 guesses at once check at most 8 passwords", async () => {
    const st = (await Promise.all(Array.from({ length: 30 }, () => try_("wrong", "203.0.113.5")))).map(r => r.status);
    expect(st.filter(s => s === 401)).toHaveLength(8); expect(st.filter(s => s === 429)).toHaveLength(22);
    expect((await kinds()).filter(k => k === "login_blocked")).toHaveLength(1);
  });
  it("guesses from many addresses are stopped together, while the owner's usual address still gets in", async () => {
    expect((await try_(PW, "198.51.100.7")).status).toBe(200);
    let blocked = 0;
    for (let i = 0; i < 110; i += 10) blocked += (await Promise.all(Array.from({ length: 10 }, (_, j) => try_("wrong", `203.0.113.${i + j}`)))).filter(r => r.status === 429).length;
    expect(blocked).toBeGreaterThan(5);
    expect((await try_(PW, "192.0.2.200")).status).toBe(429);
    expect((await try_(PW, "198.51.100.7")).status).toBe(200);
  }, 60000);
  it("signing out ends the session itself: every copy of the cookie stops working, on any device", async () => {
    const a = token(await try_(PW, "198.51.100.7")), b = token(await try_(PW, "198.51.100.7"));
    expect(await S.verifyToken(a)).toBe(true);
    h.cookie = a;
    const r = await logout(new Request("http://localhost/api/auth/logout", { method: "POST" }));
    expect(r.status).toBe(303);
    expect(await S.verifyToken(a)).toBe(false); expect(await S.verifyToken(`${a}.x`)).toBe(false);
    expect(await S.verifyToken(b)).toBe(false);
    expect(await kinds()).toEqual(["login_ok", "login_ok", "logout"]);
  });
  it("records a wrong password without the password", async () => {
    await try_("my-typed-secret", "203.0.113.9");
    const e = (await query<{ kind: string; ip: string; detail: string }>("SELECT action kind, details->>'ip' ip, COALESCE(details->>'note','') detail FROM audit_logs WHERE entity='security' AND id>$1", [from])).rows;
    expect(e).toEqual([{ kind: "login_failed", ip: "203.0.113.9", detail: "" }]);
  });
});
