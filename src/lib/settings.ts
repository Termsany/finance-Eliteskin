import { query } from "@/lib/db";
import { decryptKey, encryptKey } from "@/lib/ai-provider";

/** A setting that could not be read (the query failed) — not the same as a setting that is not there. */
export class SettingReadError extends Error {
  constructor(readonly key: string, options?: { cause?: unknown }) { super(`app setting "${key}" could not be read`, options); this.name = "SettingReadError"; }
}

/**
 * Strict read: the stored value, `undefined` only when the row is proven absent, and a SettingReadError when
 * the query fails. The sign-in and session code use this so a database fault never looks like "no password set".
 */
export async function readSetting(key: string): Promise<string | undefined> {
  let r;
  try { r = await query<{ value: string }>("SELECT value FROM app_settings WHERE key=$1", [key]); }
  catch (e) { throw new SettingReadError(key, { cause: e }); }
  return r.rows.length ? r.rows[0].value : undefined;
}

/**
 * Key/value app settings (Daftra connection, display options). Secrets are stored encrypted.
 * Lenient read for screens and background jobs: a failed query answers null like a missing row.
 * Anything that decides access (password, session version) must use readSetting instead.
 */
export async function getSetting(key: string): Promise<string | null> {
  return (await readSetting(key).catch(() => undefined)) ?? null;
}
export async function setSetting(key: string, value: string | null) {
  if (value === null) { await query("DELETE FROM app_settings WHERE key=$1", [key]); return; }
  await query("INSERT INTO app_settings(key, value, updated_at) VALUES($1,$2,now()) ON CONFLICT(key) DO UPDATE SET value=$2, updated_at=now()", [key, value]);
}
export async function getSecret(key: string) { const v = await getSetting(key); if (!v) return null; try { return decryptKey(v); } catch { return null; } }
export const setSecret = (key: string, plain: string | null) => setSetting(key, plain ? encryptKey(plain) : null);

export type DaftraCfg = { sub: string; key: string; domain: string; source: "app" | "env" };
/** Daftra connection: what was saved from the settings page, else the server environment. */
export async function daftraCfg(): Promise<DaftraCfg | null> {
  const [sub, key, domain] = await Promise.all([getSetting("daftra_subdomain"), getSecret("daftra_key"), getSetting("daftra_domain")]);
  if (sub && key) return { sub, key, domain: domain || "daftra.com", source: "app" };
  const es = (process.env.DAFTRA_SUBDOMAIN || "").trim(), ek = (process.env.DAFTRA_API_KEY || process.env.DAFTRA_APIKEY || "").trim();
  return es && ek ? { sub: es, key: ek, domain: (process.env.DAFTRA_DOMAIN || "daftra.com").trim(), source: "env" } : null;
}
/** "eliteskin" from "eliteskin", "eliteskin.daftra.com" or a full URL. */
export const cleanSub = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\//, "").split(/[./]/)[0].replace(/[^a-z0-9-]/g, "").slice(0, 63);
