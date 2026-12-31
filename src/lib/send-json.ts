/** The one way the pages talk to the app's own routes. */
const OFFLINE = "تعذر الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.";

const flying = new Map<string, Promise<Response>>();
/** A second click may land just after the first was answered: the same addition within this time is still that click. */
const AGAIN = 1500;
let last: { key: string; p: Promise<Response>; until: number } | null = null;
/**
 * Sends a change. It never throws: with no connection the answer is a failed one with a message, so a page's busy state
 * always ends and the owner is told. The same change sent twice by a double click is one request: while the first is on its
 * way, and for an addition (POST) also a moment after it was saved, unless something else was sent in between.
 */
export async function send(url: string, init: RequestInit): Promise<Response> {
  const key = `${init.method} ${url} ${typeof init.body === "string" ? init.body : ""}`;
  let p = flying.get(key) ?? (last?.key === key && Date.now() < last.until ? last.p : undefined);
  if (!p) {
    p = fetch(url, init).catch(() => new Response(JSON.stringify({ error: OFFLINE }), { status: 503, headers: { "content-type": "application/json" } }));
    const mine = p;
    flying.set(key, mine); last = null;
    // a change that was saved makes what the sections read before it old
    void mine.then(r => { flying.delete(key); if (r.ok) forgetReads(); if (r.ok && init.method === "POST") last = { key, p: mine, until: Date.now() + AGAIN }; });
  }
  return (await p).clone();
}
/** `send` with a JSON body. */
export const sendJson = (url: string, body: unknown, method: "PUT" | "POST" | "PATCH" | "DELETE" = "PUT") =>
  send(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Reads a route: its data, or why it could not be read. A failure is never handed over as data. */
export async function getJson<T>(url: string): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  let r: Response;
  try { r = await fetch(url, { cache: "no-store" }); } catch { return { ok: false, error: OFFLINE }; }
  const j = await r.json().catch(() => null) as (T & { error?: string }) | null;
  return r.ok && j ? { ok: true, data: j } : { ok: false, error: j?.error || `تعذر تحميل البيانات (خطأ ${r.status})` };
}

/**
 * What each address last answered, kept while the app is open, so a section opened again shows at once and is read again behind
 * it. Only for moving between sections: anything saved (or a sync) empties it, and an answer older than `FRESH` is not shown.
 */
const reads = new Map<string, { at: number; data: unknown }>(), FRESH = 5 * 60_000;
export const remember = (url: string, data: unknown) => { reads.set(url, { at: Date.now(), data }); };
export const recall = <T,>(url: string): T | null => { const r = reads.get(url); return r && Date.now() - r.at < FRESH ? r.data as T : null; };
export const forgetReads = () => reads.clear();
