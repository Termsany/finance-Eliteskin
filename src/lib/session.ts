import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { pool, query } from "@/lib/db";
import { readSetting } from "@/lib/settings";

/**
 * One owner login. The password is the one changed from the settings page (stored as a scrypt hash),
 * or APP_PASSWORD from the server environment until it is changed. Sessions are HMAC-signed cookies.
 *
 * Fail closed: when the stored hash or the session version cannot be read, nothing falls back to APP_PASSWORD
 * or to a default version — the caller gets AuthUnavailableError and answers with a temporary service error.
 * APP_PASSWORD applies only when the read succeeded and the hash row is proven absent (first start).
 */
const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
export const COOKIE = "ef_session";
const MAX_AGE = 60 * 60 * 24 * 14; // two weeks

/** The stored password or session state could not be verified (database fault, malformed value). */
export class AuthUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) { super(message, options); this.name = "AuthUnavailableError"; }
}
/** The server is not configured safely enough to issue sessions (production without an independent SESSION_SECRET). */
export class SessionConfigError extends AuthUnavailableError {
  constructor(message: string) { super(message); this.name = "SessionConfigError"; }
}

const PLACEHOLDERS = new Set(["change-me-to-a-long-random-string", "dev-secret-change-me", "change-me"]);
/**
 * The session signing secret. In production it must be SESSION_SECRET itself: set, at least 16 characters,
 * not the example placeholder and not the database URL (which used to be the fallback). Outside production a
 * development fallback keeps local runs and tests simple.
 */
export function sessionSecret(): string {
  const s = (process.env.SESSION_SECRET || "").trim();
  if (process.env.NODE_ENV === "production") {
    if (!s || s.length < 16 || PLACEHOLDERS.has(s) || s === (process.env.DATABASE_URL || "").trim())
      throw new SessionConfigError("SESSION_SECRET must be an independent random value in production");
    return s;
  }
  return s || process.env.DATABASE_URL || "dev-secret-change-me";
}
const mac = (body: string) => createHmac("sha256", sessionSecret()).update(body).digest("base64url");
const eq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** The current password version; "0" only when the row is proven absent. Throws AuthUnavailableError on a read fault. */
async function passwordVersion(): Promise<string> {
  try { return (await readSetting("password_version")) || "0"; }
  catch (e) { throw new AuthUnavailableError("password_version could not be read", { cause: e }); }
}

/** Changing the password bumps its version, which signs out every other device. Pass the version just committed to skip the read. */
export async function newToken(version?: string) {
  const v = version ?? await passwordVersion();
  const body = Buffer.from(JSON.stringify({ t: Date.now(), v, n: randomBytes(9).toString("base64url") })).toString("base64url");
  return `${body}.${mac(body)}`;
}
/** What identifies a session in revoked_sessions: the hash of its signed part (never the token itself). */
const tokenId = (token: string) => createHash("sha256").update(token.split(".")[0]).digest("hex");
/** Ends this session on the server, so a copy of its cookie stops working too. Only a token this app signed is recorded. */
export async function revokeToken(token: string | undefined) {
  if (!(await verifyToken(token))) return;
  await query("INSERT INTO revoked_sessions(token_hash, expires_at) VALUES($1, now() + make_interval(secs => $2)) ON CONFLICT DO NOTHING", [tokenId(token!), MAX_AGE]);
  await query("DELETE FROM revoked_sessions WHERE expires_at < now()"); // past their two weeks they are refused by age anyway
}
/** True only for a well-signed, unexpired token of the current version that was not signed out; any fault (read error, bad config) answers false. */
export async function verifyToken(token: string | undefined) {
  if (!token || !token.includes(".")) return false;
  try {
    const [body, m, ...rest] = token.split(".");
    if (!m || rest.length || !eq(m, mac(body))) return false;
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as { t: number; v: string };
    if (typeof p.t !== "number" || !(Date.now() - p.t < MAX_AGE * 1000) || p.t > Date.now() + 60_000) return false;
    if (p.v !== await passwordVersion()) return false;
    return !(await query("SELECT 1 FROM revoked_sessions WHERE token_hash=$1", [tokenId(token)])).rows.length;
  } catch { return false; }
}
/** HttpOnly, SameSite=Lax, Path=/, and Secure in production (COOKIE_INSECURE=1 turns Secure off for a plain-HTTP setup). */
export const cookieOptions = () => ({
  httpOnly: true, sameSite: "lax" as const, path: "/", maxAge: MAX_AGE,
  secure: process.env.NODE_ENV === "production" && process.env.COOKIE_INSECURE !== "1",
});

export async function hashPassword(pw: string) { const salt = randomBytes(16); const h = await scrypt(pw, salt, 64); return `scrypt$${salt.toString("base64")}$${h.toString("base64")}`; }
/** Longest password accepted, so a huge body cannot keep scrypt busy. */
export const MAX_PASSWORD = 1024;

/** True/false for a readable state; throws AuthUnavailableError when the stored hash cannot be read or is malformed. */
export async function checkPassword(pw: string) {
  if (!pw || pw.length > MAX_PASSWORD) return false;
  let stored: string | undefined;
  try { stored = await readSetting("password_hash"); }
  catch (e) { throw new AuthUnavailableError("password_hash could not be read", { cause: e }); }
  if (stored !== undefined) {
    const [kind, s, h, ...rest] = stored.split("$");
    if (kind !== "scrypt" || !s || !h || rest.length) throw new AuthUnavailableError("stored password hash is malformed");
    const got = await scrypt(pw, Buffer.from(s, "base64"), 64);
    return eq(got.toString("base64"), h);
  }
  const env = process.env.APP_PASSWORD || "";
  return !!env && env !== "change-me-strong-password" && eq(pw, env);
}

const UPSERT = "INSERT INTO app_settings(key, value, updated_at) VALUES($1,$2,now()) ON CONFLICT(key) DO UPDATE SET value=$2, updated_at=now()";
/**
 * Saves the new hash and bumps the version in ONE transaction: either both change or neither does.
 * Returns the committed version so the caller issues this device's session only after the commit.
 */
export async function changePassword(pw: string): Promise<string> {
  const hash = await hashPassword(pw);
  const version = `${Date.now()}-${randomBytes(4).toString("hex")}`;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(UPSERT, ["password_hash", hash]);
    await client.query(UPSERT, ["password_version", version]);
    await client.query("COMMIT");
    return version;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export type SessionUser = { id: string; name: string; role: "admin"; manager?: boolean };
/** The signed-in owner, or null. Same shape as the CRM's so the shared routes stay identical. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const c = await cookies();
  return (await verifyToken(c.get(COOKIE)?.value)) ? { id: "owner", name: "المالك", role: "admin" } : null;
}

/** The one answer every owner-only route gives when nobody is signed in. */
export const forbidden = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });

/** Temporary service error for sign-in and password change (never names server settings). */
export const AUTH_UNAVAILABLE = "تعذّر التحقق من بيانات الدخول مؤقتًا؛ يُرجى المحاولة بعد قليل.";
/** Logs a failure by its kind only — no values, hashes or connection details. */
export function logAuthFault(where: string, e: unknown) {
  const err = e as { name?: string; code?: string; cause?: { code?: string; name?: string } };
  console.error(`[auth] ${where}: ${err?.name || "Error"}${err?.code ? ` (${err.code})` : ""}${err?.cause?.code ? ` cause ${err.cause.code}` : ""}`);
}
