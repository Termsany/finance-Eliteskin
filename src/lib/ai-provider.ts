import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/** Encrypts secrets kept in the database (the Daftra API key). */
const secret = () => createHash("sha256").update(process.env.AI_SETTINGS_SECRET || process.env.SESSION_SECRET || process.env.DATABASE_URL || "elite-finance").digest();
export function encryptKey(plain: string) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", secret(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map(b => b.toString("base64")).join(".");
}
export function decryptKey(stored: string) {
  const [iv, tag, enc] = stored.split(".").map(x => Buffer.from(x, "base64"));
  const d = createDecipheriv("aes-256-gcm", secret(), iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
