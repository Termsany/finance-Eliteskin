/** A record number from the address or the body: a positive whole number PostgreSQL's integer can hold, else null. */
export function recordId(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{1,10}$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}
/** An error whose Arabic text is meant for the owner. Anything else is logged and answered with a general message. */
export class UserError extends Error { constructor(message: string) { super(message); this.name = "UserError"; } }
export function safeError(where: string, e: unknown, fallback = "تعذّر الحفظ؛ يُرجى المحاولة مرة أخرى."): { error: string; status: number } {
  if (e instanceof UserError) return { error: e.message, status: 400 };
  const x = e as { name?: string; code?: string };
  console.error(`[${where}] ${x?.name || "Error"}${x?.code ? ` (${x.code})` : ""}`);
  // class 22 = a value PostgreSQL refused (bad number, date or range): the request was wrong, not the server
  return typeof x?.code === "string" && x.code.startsWith("22") ? { error: "بيانات غير صحيحة.", status: 400 } : { error: fallback, status: 500 };
}
