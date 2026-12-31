import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSettingsDb, type FakeDb } from "./helpers/fake-settings-db";

// Security hardening: attempts counted before the password is tested, sign-out revokes, minimum password length,
// no weak key for stored secrets in production, the shared key only over https, and the response headers. Synthetic data.
const h = vi.hoisted(() => ({
  db: null as unknown as FakeDb,
  cookie: undefined as string | undefined,
  order: [] as string[],
  rl: { blocked: vi.fn(), hit: vi.fn(), clear: vi.fn(), prune: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  query: (sql: string, p?: unknown[]) => { if (/audit_logs/.test(sql)) { h.order.push(`audit:${String(p?.[1])}`); return Promise.resolve({ rows: [], rowCount: 1 }); } return h.db.query(sql, p); },
  pool: { connect: () => h.db.connect(), query: (sql: string, p?: unknown[]) => h.db.query(sql, p) },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "ef_session" && h.cookie ? { name: n, value: h.cookie } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/rate-limit", async (orig) => ({
  ...(await orig<typeof import("@/lib/rate-limit")>()),
  isRateLimited: (k: string) => h.rl.blocked(k),
  hitRateLimitDb: (k: string, ...a: unknown[]) => { h.order.push("hit"); return h.rl.hit(k, ...a); },
  clearRateLimit: (k: string) => h.rl.clear(k),
  pruneRateLimits: () => h.rl.prune(),
}));

import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as changePw } from "@/app/api/account/password/route";
import { hashPassword, newToken, verifyToken } from "@/lib/session";
import { encryptKey } from "@/lib/ai-provider";
import { crmBase } from "@/lib/samples-data";
// @ts-expect-error the config is a plain .mjs module without types
import rawConfig from "../next.config.mjs";
type Rule = { source: string; headers: { key: string; value: string }[] };
const nextConfig = rawConfig as { poweredByHeader: boolean; headers: () => Promise<Rule[]> };

const req = (url: string, body: unknown) => new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  h.db = createFakeSettingsDb(); h.cookie = undefined; h.order = [];
  h.rl.blocked.mockReset().mockResolvedValue(false);
  h.rl.hit.mockReset().mockResolvedValue({ allowed: true, retryAfterMs: 0 });
  h.rl.clear.mockReset().mockResolvedValue(undefined);
  h.rl.prune.mockReset().mockResolvedValue(undefined);
  vi.unstubAllEnvs();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", "unit-test-session-secret-0123456789");
  vi.stubEnv("APP_PASSWORD", "bootstrap-pass-123");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("login attempts", () => {
  it("counts the attempt before the password is tested, and blocks without testing it", async () => {
    h.rl.hit.mockResolvedValue({ allowed: false, retryAfterMs: 1000, justBlocked: true });
    const r = await login(req("/api/auth/login", { password: "bootstrap-pass-123" }));
    expect(r.status).toBe(429);
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(h.order).toEqual(["hit", "audit:login_blocked"]);
  });
  // two counters each time: this address, and all addresses together
  it("records a failed and a successful sign-in without the password", async () => {
    expect((await login(req("/api/auth/login", { password: "wrong-guess" }))).status).toBe(401);
    expect((await login(req("/api/auth/login", { password: "bootstrap-pass-123" }))).status).toBe(200);
    expect(h.order).toEqual(["hit", "hit", "audit:login_failed", "hit", "hit", "audit:login_ok"]);
    expect(h.rl.clear).toHaveBeenCalledTimes(1);
  });
});

describe("sign-out", () => {
  it("revokes the session on the server, so a copied cookie stops working", async () => {
    const token = await newToken();
    h.cookie = token;
    expect(await verifyToken(token)).toBe(true);
    const r = await logout(new Request("http://localhost/api/auth/logout", { method: "POST" }));
    expect(r.status).toBe(303);
    expect(await verifyToken(token)).toBe(false);
  });
  it("does not revoke anything for a request without a valid session", async () => {
    const token = await newToken();
    h.cookie = "forged.value";
    await logout(new Request("http://localhost/api/auth/logout", { method: "POST" }));
    expect(await verifyToken(token)).toBe(true);
  });
});

describe("password change", () => {
  it("refuses a new password shorter than 12 characters", async () => {
    h.db.store.set("password_hash", await hashPassword("owner-pass-456"));
    h.cookie = await newToken();
    const r = await changePw(req("/api/account/password", { currentPassword: "owner-pass-456", newPassword: "short-11chr" }));
    expect(r.status).toBe(400);
    expect((await changePw(req("/api/account/password", { currentPassword: "owner-pass-456", newPassword: "long-enough-12" }))).status).toBe(200);
  });
});

describe("secrets and transport", () => {
  it("does not encrypt a stored key in production without a real secret", () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("SESSION_SECRET", ""); vi.stubEnv("AI_SETTINGS_SECRET", ""); vi.stubEnv("DATABASE_URL", "postgres://u:p@db/x");
    expect(() => encryptKey("synthetic-key")).toThrow();
    vi.stubEnv("SESSION_SECRET", "a-real-secret-of-enough-length");
    expect(encryptKey("synthetic-key")).toMatch(/\./);
  });
  it("sends the shared key only to an https address in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CRM_BASE_URL", "http://crm.example.test");
    expect(() => crmBase()).toThrow();
    vi.stubEnv("CRM_BASE_URL", "https://crm.example.test/");
    expect(crmBase()).toBe("https://crm.example.test");
  });
});

describe("response headers", () => {
  it("sets the security headers on every path and no-store on the API", async () => {
    const rules = await nextConfig.headers();
    const all = Object.fromEntries(rules.find(r => r.source === "/:path*")!.headers.map(x => [x.key, x.value]));
    expect(all["Strict-Transport-Security"]).toMatch(/max-age=31536000/);
    expect(all["X-Content-Type-Options"]).toBe("nosniff");
    expect(all["X-Frame-Options"]).toBe("DENY");
    expect(all["Content-Security-Policy"]).toBeUndefined(); // a fixed one here would replace the per-request policy of src/proxy.ts (tests/security.test.ts)
    expect(rules.find(r => r.source === "/api/:path*")!.headers[0].value).toBe("no-store");
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
