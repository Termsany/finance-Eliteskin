import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encrypts secrets kept in the database (the Daftra API key).
 *
 * The key is derived from AI_SETTINGS_SECRET, else SESSION_SECRET, else DATABASE_URL, else a constant — unchanged,
 * so nothing already saved changes meaning. Transition: a setup that ran without SESSION_SECRET encrypted with the
 * DATABASE_URL (or constant) derivation; once SESSION_SECRET is set, new writes use it while reading still tries the
 * older derivations, so saved keys stay readable. A value is re-encrypted with the current key whenever it is saved
 * again. AES-GCM's tag rejects a wrong key, so trying several is safe.
 */
const derive = (source: string) => createHash("sha256").update(source).digest();
const sources = () => [process.env.AI_SETTINGS_SECRET, process.env.SESSION_SECRET, process.env.DATABASE_URL, "elite-finance"]
  .filter((s): s is string => !!s);
/** New writes in production need a real secret: never the database URL or the constant (those stay readable for old values only). */
const currentKey = () => {
  const strong = (process.env.AI_SETTINGS_SECRET || process.env.SESSION_SECRET || "").trim();
  if (process.env.NODE_ENV === "production" && strong.length < 16) throw new Error("secret storage is not configured");
  return derive(sources()[0]);
};

export function encryptKey(plain: string) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", currentKey(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map(b => b.toString("base64")).join(".");
}
export function decryptKey(stored: string) {
  const [iv, tag, enc] = stored.split(".").map(x => Buffer.from(x, "base64"));
  let last: unknown = new Error("no key");
  for (const source of [...new Set(sources())]) {
    try {
      const d = createDecipheriv("aes-256-gcm", derive(source), iv); d.setAuthTag(tag);
      return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
    } catch (e) { last = e; }
  }
  throw last;
}
