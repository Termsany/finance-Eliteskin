import type { PoolClient } from "pg";
import { addMonths } from "@/lib/fmt";

/**
 * Copying the reps' sales targets from «الميدان» safely.
 *
 * «الميدان» answers at most 24 months per request, so a longer span is asked for in adjacent chunks (no overlap, no gap).
 * Every chunk must answer and pass the checks below before anything is written; then the stored copy is replaced in one
 * transaction. A failed chunk keeps the previous copy whole. Months closed here (closed_months) are never rewritten by a
 * sync: what changed in them is reported for the owner to decide.
 */
export const CRM_TARGET_MAX_MONTHS = 24;
const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;

export type CrmTarget = {
  month: string; product_id: string; product_name: string; daftra_product_id: number | null; rep_name: string | null; target: number;
  /** «الميدان»'s stable rep id (users.id) and whether the product is still active; absent on older «الميدان» versions. */
  rep_id?: string | null; product_active?: boolean;
};
export type Span = { from: string; to: string };

export function monthsBetween(from: string, to: string) {
  let n = 0;
  for (let m = from; m <= to; m = addMonths(m, 1)) n++;
  return n;
}

/** The span cut into adjacent chunks of at most `max` months, in order: 28 months → 24 + 4. */
export function targetChunks(span: Span, max = CRM_TARGET_MAX_MONTHS): Span[] {
  if (!MONTH.test(span.from) || !MONTH.test(span.to) || span.from > span.to) throw new Error(`مدى أشهر غير صالح: ${span.from}..${span.to}`);
  const out: Span[] = [];
  for (let from = span.from; from <= span.to; from = addMonths(from, max)) {
    const end = addMonths(from, max - 1);
    out.push({ from, to: end < span.to ? end : span.to });
  }
  return out;
}

export type Checked = { ok: true; rows: CrmTarget[] } | { ok: false; error: string };

/**
 * A chunk's answer checked strictly: the body has a `targets` array (an empty one is a valid answer: no targets), and each
 * row has the right types, a month inside the chunk asked for, a non-negative target, and no (month, product) twice.
 */
export function checkTargets(body: unknown, span: Span): Checked {
  if (!body || typeof body !== "object" || !Array.isArray((body as { targets?: unknown }).targets)) return { ok: false, error: "ردّ الأهداف بلا قائمة targets" };
  const list = (body as { targets: unknown[] }).targets, seen = new Set<string>(), rows: CrmTarget[] = [];
  for (let i = 0; i < list.length; i++) {
    const r = list[i] as Record<string, unknown>, bad = (why: string): Checked => ({ ok: false, error: `صف الأهداف ${i + 1}: ${why}` });
    if (!r || typeof r !== "object") return bad("ليس كائنًا");
    if (typeof r.month !== "string" || !MONTH.test(r.month)) return bad("شهر غير صالح");
    if (r.month < span.from || r.month > span.to) return bad(`الشهر ${r.month} خارج المدى المطلوب ${span.from}..${span.to}`);
    if (typeof r.product_id !== "string" || !r.product_id) return bad("معرّف المنتج مفقود");
    if (typeof r.product_name !== "string") return bad("اسم المنتج ليس نصًا");
    if (r.daftra_product_id !== null && !(typeof r.daftra_product_id === "number" && Number.isSafeInteger(r.daftra_product_id))) return bad("صنف دفترة ليس رقمًا صحيحًا");
    if (r.rep_name !== null && typeof r.rep_name !== "string") return bad("اسم المندوب ليس نصًا");
    if (r.rep_id !== undefined && r.rep_id !== null && typeof r.rep_id !== "string") return bad("معرّف المندوب ليس نصًا");
    if (r.product_active !== undefined && typeof r.product_active !== "boolean") return bad("حالة المنتج ليست منطقية");
    if (typeof r.target !== "number" || !Number.isFinite(r.target) || r.target < 0) return bad("الهدف ليس رقمًا موجبًا");
    const key = `${r.month}|${r.product_id}`;
    if (seen.has(key)) return bad(`المنتج ${r.product_id} مكرر في ${r.month}`);
    seen.add(key);
    rows.push({ month: r.month, product_id: r.product_id, product_name: r.product_name, daftra_product_id: r.daftra_product_id as number | null,
      rep_name: r.rep_name as string | null, target: r.target, rep_id: (r.rep_id as string | null | undefined) ?? null,
      product_active: r.product_active === undefined ? true : (r.product_active as boolean) });
  }
  return { ok: true, rows };
}

export type Fetched = { ok: true; rows: CrmTarget[]; chunks: Span[] } | { ok: false; error: string; chunk: Span | null; chunks: Span[] };

/**
 * Asks «الميدان» for every chunk (each tried `attempts` times on a transport or shape failure) and returns the rows only
 * when all chunks answered and passed the checks. `get` is the HTTP call (crmGet), so tests can stand in for it.
 */
export async function fetchTargets(get: (path: string) => Promise<unknown>, span: Span, attempts = 2): Promise<Fetched> {
  const chunks = targetChunks(span), rows: CrmTarget[] = [];
  for (const ch of chunks) {
    let last = "";
    let got: CrmTarget[] | null = null;
    for (let a = 0; a < attempts && !got; a++) {
      try {
        const c = checkTargets(await get(`/api/shared/targets?from=${ch.from}&to=${ch.to}`), ch);
        if (c.ok) got = c.rows; else last = c.error;
      } catch (e) { last = e instanceof Error ? e.message : String(e); }
    }
    if (!got) return { ok: false, error: `${ch.from}..${ch.to}: ${last || "تعذر الاتصال"}`, chunk: ch, chunks };
    rows.push(...got);
  }
  return { ok: true, rows, chunks };
}

/** A rep's key: the stable «الميدان» id when known, else the name. */
export const repKey = (r: { rep_id?: string | null; rep_name: string | null }) => r.rep_id ? `id:${r.rep_id}` : r.rep_name ? `name:${r.rep_name}` : "";

export type TargetChange = { month: string; rep: string; before: number; after: number; frozen: boolean };

/** Each rep's month target, stored vs incoming, where they differ (to the halala). */
export function diffTargets(before: CrmTarget[], after: CrmTarget[], frozen: Set<string>): TargetChange[] {
  const sum = (rows: CrmTarget[]) => {
    const m = new Map<string, { month: string; rep: string; v: number }>();
    for (const r of rows) {
      const k = `${r.month}|${repKey(r)}`, cur = m.get(k) ?? { month: r.month, rep: r.rep_name || r.rep_id || "—", v: 0 };
      cur.v += Math.round(r.target * 100);
      if (r.rep_name) cur.rep = r.rep_name;
      m.set(k, cur);
    }
    return m;
  };
  const a = sum(before), b = sum(after), out: TargetChange[] = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k), y = b.get(k), bv = x?.v ?? 0, av = y?.v ?? 0;
    if (bv !== av) { const month = (x ?? y)!.month; out.push({ month, rep: (y ?? x)!.rep, before: bv / 100, after: av / 100, frozen: frozen.has(month) }); }
  }
  return out.sort((p, q) => p.month.localeCompare(q.month) || p.rep.localeCompare(q.rep));
}

/**
 * Replaces the stored targets of the span with `rows`, inside the caller's transaction, except in `frozen` months (closed
 * here), which keep what they had. Returns the per-rep changes (frozen ones were reported, not applied).
 */
export async function replaceTargets(c: PoolClient, span: Span, rows: CrmTarget[], frozen: Set<string>): Promise<TargetChange[]> {
  const stored = (await c.query<{ month: string; crm_product_id: string; product_name: string; daftra_product_id: string | null; rep_name: string | null; rep_id: string | null; target: string }>(
    "SELECT month, crm_product_id, product_name, daftra_product_id::text, rep_name, rep_id, target::text FROM field_targets WHERE month BETWEEN $1 AND $2", [span.from, span.to])).rows
    .map(r => ({ month: r.month, product_id: r.crm_product_id, product_name: r.product_name, daftra_product_id: r.daftra_product_id ? Number(r.daftra_product_id) : null,
      rep_name: r.rep_name, rep_id: r.rep_id, target: Number(r.target) }));
  const changes = diffTargets(stored, rows, frozen);
  const fz = [...frozen];
  await c.query("DELETE FROM field_targets WHERE month BETWEEN $1 AND $2 AND NOT (month = ANY($3::text[]))", [span.from, span.to, fz]);
  const put = rows.filter(r => !frozen.has(r.month));
  for (let i = 0; i < put.length; i += 500) {
    const part = put.slice(i, i + 500), vals: unknown[] = [];
    const ph = part.map((r, j) => { vals.push(r.month, r.product_id, r.product_name || "", r.daftra_product_id, r.rep_name, r.target, r.rep_id ?? null, r.product_active ?? true);
      return `(${Array.from({ length: 8 }, (_, k) => `$${j * 8 + k + 1}`).join(",")})`; });
    await c.query(`INSERT INTO field_targets(month, crm_product_id, product_name, daftra_product_id, rep_name, target, rep_id, product_active) VALUES ${ph.join(",")}
      ON CONFLICT (month, crm_product_id) DO UPDATE SET product_name=EXCLUDED.product_name, daftra_product_id=EXCLUDED.daftra_product_id, rep_name=EXCLUDED.rep_name,
        target=EXCLUDED.target, rep_id=EXCLUDED.rep_id, product_active=EXCLUDED.product_active, synced_at=now()`, vals);
  }
  return changes;
}

/** One source's copy state, kept in app_settings as JSON (field_samples_status / field_custody_status / field_targets_status). */
export type SourceStatus = { ok: boolean; at: string; last_ok: string | null; from?: string; to?: string; rows?: number; error?: string; changes?: TargetChange[] };
export function nextStatus(prev: SourceStatus | null, now: string, r: { ok: true; from?: string; to?: string; rows?: number; changes?: TargetChange[] } | { ok: false; error: string; from?: string; to?: string }): SourceStatus {
  if (r.ok) return { ok: true, at: now, last_ok: now, from: r.from, to: r.to, rows: r.rows, ...(r.changes ? { changes: r.changes.slice(0, 200) } : {}) };
  // a failure keeps the coverage and time of the last good copy, which is still the one in use
  return { ok: false, at: now, last_ok: prev?.last_ok ?? null, from: prev?.from, to: prev?.to, rows: prev?.rows, error: r.error };
}
export function parseStatus(v: string | null): SourceStatus | null {
  if (!v) return null;
  try { const s = JSON.parse(v); return s && typeof s === "object" && typeof s.ok === "boolean" ? s as SourceStatus : null; } catch { return null; }
}
