import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSettingsDb, type FakeDb } from "./helpers/fake-settings-db";

// Login, password change, trusted-proxy client address, and a sweep over every API route file:
// each exported HTTP method must refuse a request with no session or an expired one. Synthetic data only.
const h = vi.hoisted(() => ({
  db: null as unknown as FakeDb,
  cookie: undefined as string | undefined,
  rl: { blocked: vi.fn(), hit: vi.fn(), clear: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  query: (sql: string, p?: unknown[]) => h.db.query(sql, p),
  pool: { connect: () => h.db.connect(), query: (sql: string, p?: unknown[]) => h.db.query(sql, p) },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "ef_session" && h.cookie ? { name: n, value: h.cookie } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/rate-limit", async (orig) => ({
  ...(await orig<typeof import("@/lib/rate-limit")>()),
  isRateLimited: (k: string) => h.rl.blocked(k),
  hitRateLimitDb: (k: string, ...a: unknown[]) => h.rl.hit(k, ...a),
  clearRateLimit: (k: string) => h.rl.clear(k),
}));

import { POST as login } from "@/app/api/auth/login/route";
import { POST as changePw } from "@/app/api/account/password/route";
import { clientIp } from "@/lib/rate-limit";
import { hashPassword, newToken, verifyToken } from "@/lib/session";

const req = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const failSelect = (key: string) => (sql: string, p: unknown[]) => /^SELECT value FROM app_settings/i.test(sql) && p[0] === key;
const sessionCookie = (r: Response) => /ef_session=([^;]*)/.exec(r.headers.get("set-cookie") || "")?.[1];

beforeEach(() => {
  h.db = createFakeSettingsDb();
  h.cookie = undefined;
  h.rl.blocked.mockReset().mockResolvedValue(false);
  h.rl.hit.mockReset().mockResolvedValue({ allowed: true, retryAfterMs: 0 });
  h.rl.clear.mockReset().mockResolvedValue(undefined);
  vi.unstubAllEnvs();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", "unit-test-session-secret-0123456789");
  vi.stubEnv("APP_PASSWORD", "bootstrap-pass-123");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("login", () => {
  it("signs in with the bootstrap password only when the hash row is proven absent", async () => {
    const r = await login(req("/api/auth/login", { password: "bootstrap-pass-123" }));
    expect(r.status).toBe(200);
    expect(await verifyToken(sessionCookie(r))).toBe(true);
  });
  it("answers 503 (no cookie, no bootstrap) when the stored hash cannot be read", async () => {
    h.db.store.set("password_hash", await hashPassword("owner-pass-456"));
    h.db.failOn(failSelect("password_hash"));
    const r = await login(req("/api/auth/login", { password: "bootstrap-pass-123" }));
    expect(r.status).toBe(503);
    expect(sessionCookie(r)).toBeUndefined();
    expect((await r.json()).error).toMatch(/مؤقت/);
  });
  it("answers 503 when the session version cannot be read", async () => {
    h.db.failOn(failSelect("password_version"));
    const r = await login(req("/api/auth/login", { password: "bootstrap-pass-123" }));
    expect(r.status).toBe(503);
    expect(sessionCookie(r)).toBeUndefined();
  });
  it("answers 503 when the attempt-limit state cannot be read", async () => {
    h.rl.blocked.mockRejectedValue(new Error("synthetic"));
    const r = await login(req("/api/auth/login", { password: "bootstrap-pass-123" }));
    expect(r.status).toBe(503);
    expect(sessionCookie(r)).toBeUndefined();
  });
  it("answers 503 when a wrong attempt cannot be counted, instead of letting it through uncounted", async () => {
    h.rl.hit.mockRejectedValue(new Error("synthetic"));
    const r = await login(req("/api/auth/login", { password: "wrong" }));
    expect(r.status).toBe(503);
  });
  it("answers 429 while blocked, even with the right password", async () => {
    h.rl.blocked.mockResolvedValue(true);
    expect((await login(req("/api/auth/login", { password: "bootstrap-pass-123" }))).status).toBe(429);
  });
  it("answers 503 in production when SESSION_SECRET is not independent, without naming the variable", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("DATABASE_URL", "postgres://u:p@db/x");
    const r = await login(req("/api/auth/login", { password: "bootstrap-pass-123" }));
    expect(r.status).toBe(503);
    expect(JSON.stringify(await r.json())).not.toMatch(/SESSION_SECRET|\.env|APP_PASSWORD/);
  });
});

describe("client address for attempt limits", () => {
  const r = (xff?: string) => new Request("http://localhost/", { headers: xff ? { "x-forwarded-for": xff } : {} });
  it("ignores X-Forwarded-For unless TRUSTED_PROXY_HOPS is set", () => {
    expect(clientIp(r("1.2.3.4"))).toBe("direct");
  });
  it("takes the address the trusted proxy appended, not the one the client sent", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
    expect(clientIp(r("6.6.6.6, 10.0.0.9"))).toBe("10.0.0.9");
    expect(clientIp(r("10.0.0.9"))).toBe("10.0.0.9");
    expect(clientIp(r())).toBe("unknown");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    expect(clientIp(r("6.6.6.6, 10.0.0.9, 172.17.0.1"))).toBe("10.0.0.9");
  });
  it("uses that address in the login limit key", async () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
    await login(req("/api/auth/login", { password: "wrong" }, { "x-forwarded-for": "6.6.6.6, 10.0.0.9" }));
    expect(h.rl.hit).toHaveBeenCalledWith("login:10.0.0.9", expect.anything(), expect.anything());
  });
});

describe("password change", () => {
  beforeEach(async () => {
    h.db.store.set("password_hash", await hashPassword("owner-pass-456"));
    h.db.store.set("password_version", "v-1");
    h.cookie = await newToken();
  });
  it("limits wrong current-password attempts", async () => {
    h.rl.hit.mockResolvedValue({ allowed: false, retryAfterMs: 1000 });
    const r = await changePw(req("/api/account/password", { currentPassword: "nope", newPassword: "brand-new-pass-789" }));
    expect(r.status).toBe(429);
    expect(h.rl.hit).toHaveBeenCalled();
    expect(h.db.store.get("password_version")).toBe("v-1");
  });
  it("refuses while blocked, even with the right current password", async () => {
    h.rl.blocked.mockResolvedValue(true);
    const r = await changePw(req("/api/account/password", { currentPassword: "owner-pass-456", newPassword: "brand-new-pass-789" }));
    expect(r.status).toBe(429);
    expect(h.db.store.get("password_version")).toBe("v-1");
  });
  it("keeps everything and issues no cookie when the second write fails", async () => {
    const old = h.cookie;
    h.db.failOn((sql, p) => /^INSERT INTO app_settings/i.test(sql) && p[0] === "password_version");
    const r = await changePw(req("/api/account/password", { currentPassword: "owner-pass-456", newPassword: "brand-new-pass-789" }));
    expect(r.status).toBe(503);
    expect(sessionCookie(r)).toBeUndefined();
    h.db.failOn(null);
    expect(h.db.store.get("password_version")).toBe("v-1");
    expect(await verifyToken(old)).toBe(true);
  });
  it("on success signs out old sessions and keeps this device in", async () => {
    const old = h.cookie;
    const r = await changePw(req("/api/account/password", { currentPassword: "owner-pass-456", newPassword: "brand-new-pass-789" }));
    expect(r.status).toBe(200);
    expect(await verifyToken(old)).toBe(false);
    expect(await verifyToken(sessionCookie(r))).toBe(true);
  });
});

// ---- every API route refuses absent and expired sessions ----
const API = path.resolve(__dirname, "../src/app/api");
const routeFiles = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = path.join(dir, n);
  return statSync(p).isDirectory() ? routeFiles(p) : n === "route.ts" ? [p] : [];
});
/** Intentionally public: the sign-in itself, signing out, and the health check. Nothing else. */
const PUBLIC = new Set(["auth/login:POST", "auth/logout:POST", "health:GET"]);
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

describe("every API route", () => {
  const files = routeFiles(API);
  it("finds the route files", () => { expect(files.length).toBeGreaterThan(40); });

  for (const file of files) {
    const rel = path.relative(API, path.dirname(file)).split(path.sep).join("/");
    it(`${rel}: each method refuses absent and expired sessions`, async () => {
      const mod = await import(/* @vite-ignore */ file) as Record<string, unknown>;
      const exported = METHODS.filter(m => typeof mod[m] === "function");
      expect(exported.length).toBeGreaterThan(0);
      // any statement other than the session's own reads would mean the route did work before checking
      h.db.failOn(sql => !/^SELECT value FROM app_settings WHERE key=\$1/i.test(sql));
      const expired = await newToken();   // issued now, used 15 days later (sessions last 14)
      for (const m of exported) {
        if (PUBLIC.has(`${rel}:${m}`)) continue;
        for (const cookie of [undefined, expired, "forged.token"]) {
          h.cookie = cookie;
          vi.useFakeTimers({ now: Date.now() + 15 * 24 * 3600 * 1000 });
          try {
            const fn = mod[m] as (r: Request, c: unknown) => Promise<Response>;
            const res = await fn(new Request(`http://localhost/api/${rel}?id=1`, { method: m, ...(m === "GET" ? {} : { body: "{}" }) }),
              { params: Promise.resolve({ id: "1" }) });
            expect([401, 403], `${rel} ${m}`).toContain(res.status);
          } finally { vi.useRealTimers(); }
        }
      }
    });
  }

  it("the public list names only routes that exist", () => {
    const rels = new Set(files.map(f => path.relative(API, path.dirname(f)).split(path.sep).join("/")));
    for (const p of PUBLIC) expect(rels.has(p.split(":")[0])).toBe(true);
  });
});
