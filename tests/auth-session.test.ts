import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSettingsDb, type FakeDb } from "./helpers/fake-settings-db";

// Account and session protection (spec 1.B): read errors are not "missing", the password change is one
// transaction, and the session secret must be independent in production. Synthetic passwords only.
const h = vi.hoisted(() => ({ db: null as unknown as FakeDb }));
vi.mock("@/lib/db", () => ({
  query: (sql: string, p?: unknown[]) => h.db.query(sql, p),
  pool: { connect: () => h.db.connect(), query: (sql: string, p?: unknown[]) => h.db.query(sql, p) },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

import { readSetting, getSetting, SettingReadError } from "@/lib/settings";
import { AuthUnavailableError, changePassword, checkPassword, cookieOptions, hashPassword, newToken, sessionSecret, SessionConfigError, verifyToken } from "@/lib/session";
import { decryptKey, encryptKey } from "@/lib/ai-provider";

const failSelect = (key: string) => (sql: string, p: unknown[]) => /^SELECT value FROM app_settings/i.test(sql) && p[0] === key;

beforeEach(() => {
  h.db = createFakeSettingsDb();
  vi.unstubAllEnvs();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", "unit-test-session-secret-0123456789");
  vi.stubEnv("APP_PASSWORD", "bootstrap-pass-123");
});

describe("readSetting", () => {
  it("returns undefined only when the row is absent", async () => {
    expect(await readSetting("password_hash")).toBeUndefined();
    h.db.store.set("password_hash", "x");
    expect(await readSetting("password_hash")).toBe("x");
  });
  it("throws a SettingReadError when the query fails, and so does getSetting: a failed read is not a missing row", async () => {
    h.db.failOn(failSelect("password_hash"));
    await expect(readSetting("password_hash")).rejects.toBeInstanceOf(SettingReadError);
    await expect(getSetting("password_hash")).rejects.toBeInstanceOf(SettingReadError);
  });
});

describe("checkPassword", () => {
  it("bootstraps with APP_PASSWORD only when the read succeeded and the hash row is absent", async () => {
    expect(await checkPassword("bootstrap-pass-123")).toBe(true);
    expect(await checkPassword("wrong")).toBe(false);
  });
  it("never falls back to APP_PASSWORD when the stored hash cannot be read", async () => {
    h.db.store.set("password_hash", await hashPassword("owner-pass-456"));
    h.db.failOn(failSelect("password_hash"));
    await expect(checkPassword("bootstrap-pass-123")).rejects.toBeInstanceOf(AuthUnavailableError);
    await expect(checkPassword("owner-pass-456")).rejects.toBeInstanceOf(AuthUnavailableError);
  });
  it("treats a malformed stored hash as a service error, not as no password", async () => {
    h.db.store.set("password_hash", "garbage");
    await expect(checkPassword("bootstrap-pass-123")).rejects.toBeInstanceOf(AuthUnavailableError);
  });
});

describe("session tokens", () => {
  it("refuses to issue a session when password_version cannot be read (no default version)", async () => {
    h.db.store.set("password_version", "v-7");
    h.db.failOn(failSelect("password_version"));
    await expect(newToken()).rejects.toBeInstanceOf(AuthUnavailableError);
  });
  it("rejects every token while the version cannot be read", async () => {
    const t = await newToken();
    expect(await verifyToken(t)).toBe(true);
    h.db.failOn(failSelect("password_version"));
    expect(await verifyToken(t)).toBe(false);
  });
  it("rejects an expired token", async () => {
    const t = await newToken();
    vi.useFakeTimers({ now: Date.now() + 15 * 24 * 3600 * 1000 });
    try { expect(await verifyToken(t)).toBe(false); } finally { vi.useRealTimers(); }
  });
});

describe("changePassword", () => {
  it("writes hash and version in one transaction and the new session is issued after it", async () => {
    const old = await newToken();
    const version = await changePassword("brand-new-pass-789");
    expect(h.db.log.filter(s => /BEGIN|COMMIT|ROLLBACK/.test(s))).toEqual(["BEGIN", "COMMIT"]);
    expect(h.db.store.get("password_version")).toBe(version);
    expect(await verifyToken(old)).toBe(false);                 // old sessions are signed out
    expect(await verifyToken(await newToken(version))).toBe(true);
    expect(await checkPassword("brand-new-pass-789")).toBe(true);
    expect(await checkPassword("bootstrap-pass-123")).toBe(false);
  });
  it("keeps the previous hash and version when the second write fails", async () => {
    const prevHash = await hashPassword("owner-pass-456");
    h.db.store.set("password_hash", prevHash); h.db.store.set("password_version", "v-1");
    const old = await newToken();
    h.db.failOn((sql, p) => /^INSERT INTO app_settings/i.test(sql) && p[0] === "password_version");
    await expect(changePassword("brand-new-pass-789")).rejects.toThrow();
    expect(h.db.log).toContain("ROLLBACK");
    expect(h.db.store.get("password_hash")).toBe(prevHash);
    expect(h.db.store.get("password_version")).toBe("v-1");
    h.db.failOn(null);
    expect(await verifyToken(old)).toBe(true);
    expect(await checkPassword("owner-pass-456")).toBe(true);
  });
});

describe("production secret", () => {
  it("requires an independent SESSION_SECRET in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgres://u:p@db:5432/x");
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => sessionSecret()).toThrow(SessionConfigError);
    vi.stubEnv("SESSION_SECRET", "postgres://u:p@db:5432/x");
    expect(() => sessionSecret()).toThrow(SessionConfigError);
    vi.stubEnv("SESSION_SECRET", "change-me-to-a-long-random-string");
    expect(() => sessionSecret()).toThrow(SessionConfigError);
    vi.stubEnv("SESSION_SECRET", "short");
    expect(() => sessionSecret()).toThrow(SessionConfigError);
    vi.stubEnv("SESSION_SECRET", "a-synthetic-independent-secret-value");
    expect(sessionSecret()).toBe("a-synthetic-independent-secret-value");
  });
  it("has HttpOnly, SameSite=Lax, Path=/ and Secure cookies in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(cookieOptions()).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", secure: true });
  });
});

describe("encrypted settings across the SESSION_SECRET transition", () => {
  it("still decrypts a value encrypted under the old DATABASE_URL derivation, and new writes use the new key", () => {
    vi.stubEnv("AI_SETTINGS_SECRET", "");
    vi.stubEnv("DATABASE_URL", "postgres://u:p@db:5432/x");
    vi.stubEnv("SESSION_SECRET", "");
    const legacy = encryptKey("synthetic-daftra-key");          // the old setup without SESSION_SECRET
    vi.stubEnv("SESSION_SECRET", "a-synthetic-independent-secret-value");
    expect(decryptKey(legacy)).toBe("synthetic-daftra-key");
    const fresh = encryptKey("synthetic-daftra-key");
    vi.stubEnv("DATABASE_URL", "postgres://other");               // a new write no longer depends on DATABASE_URL
    expect(decryptKey(fresh)).toBe("synthetic-daftra-key");
  });
  it("still fails on a value no known key can open", () => {
    vi.stubEnv("SESSION_SECRET", "first-synthetic-secret-value-xx");
    const v = encryptKey("x");
    vi.stubEnv("SESSION_SECRET", "second-synthetic-secret-value-x");
    vi.stubEnv("DATABASE_URL", "postgres://nothing");
    expect(() => decryptKey(v)).toThrow();
  });
});
