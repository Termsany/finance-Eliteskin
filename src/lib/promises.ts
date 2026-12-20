/**
 * «خطة التحصيل»: what each customer's delay costs, the promises to pay the owner records, and their state read from the
 * customer's payments in Daftra. Pure: the loader gathers the inputs.
 */
import { r2, whole as k } from "@/lib/fmt";

/** A promise to pay, as the owner typed it. `key` is the party key of the collections page (`id:<n>` or `n:<name>`). */
export type PayPromise = { id: string; key: string; party: string; party_id: number | null; amount: number; date: string; note: string; made: string };
export type PromiseState = "open" | "due" | "kept" | "partial" | "broken";
export const STATES: Record<PromiseState, string> = { open: "لم يحن", due: "يحلّ الآن", kept: "وُفّي", partial: "وُفّي جزئياً", broken: "أُخلف" };
/** Days after the promised date that a payment still counts as keeping it. */
export const GRACE_DAYS = 3;

const DAY = 864e5;
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => new Date(t(d) + n * DAY).toISOString().slice(0, 10);
const days = (a: string, b: string) => Math.round((t(b) - t(a)) / DAY);

/** A promise's state: what the customer paid from the day it was made up to its date plus the grace days. */
export function promiseState(p: PayPromise, pays: Array<{ date: string; amount: number }>, today: string) {
  const end = addDays(p.date, GRACE_DAYS);
  const paid = r2(pays.filter(x => x.date >= p.made && x.date <= end && x.date <= today).reduce((s, x) => s + x.amount, 0));
  const left = r2(Math.max(0, p.amount - paid));
  const state: PromiseState = left <= 0.5 ? "kept" : today < p.date ? "open" : today <= end ? "due" : paid > 0 ? "partial" : "broken";
  return { ...p, paid, left, state, late: state === "partial" || state === "broken" ? days(p.date, today) : 0 };
}
export type PromiseRow = ReturnType<typeof promiseState>;

/** Every promise with its state; payments are matched by the customer's Daftra number. */
export function promiseRows(list: PayPromise[], payments: Array<{ date: string; amount: number; client_id: number | string | null }>, today: string) {
  const by = new Map<number, Array<{ date: string; amount: number }>>();
  // the database hands the customer number over as text: compare it as a number
  for (const p of payments) if (p.client_id !== null && p.client_id !== "") { const k = Number(p.client_id); (by.get(k) || by.set(k, []).get(k)!).push(p); }
  // a customer's promises take from his payments in date order: money counted for one promise is not counted for the next
  const left = new Map<number, Array<{ date: string; amount: number }>>([...by].map(([k, v]) => [k, v.map(x => ({ date: x.date, amount: x.amount }))]));
  return [...list].sort((a, b) => a.date.localeCompare(b.date) || a.made.localeCompare(b.made)).map(p => {
    const pool = p.party_id === null ? [] : left.get(p.party_id) || [], end = addDays(p.date, GRACE_DAYS);
    let need = p.amount; const mine: Array<{ date: string; amount: number }> = [];
    for (const x of pool) {
      if (need <= 0) break; if (!(x.amount > 0) || x.date < p.made || x.date > end || x.date > today) continue;
      const take = Math.min(need, x.amount); x.amount = r2(x.amount - take); need = r2(need - take); mine.push({ date: x.date, amount: take });
    }
    return promiseState(p, mine, today);
  });
}

/** How often each customer kept their promises over the last 12 months (settled promises only). */
export function keepRates(rows: PromiseRow[], today: string) {
  const from = addDays(today, -365), out: Record<string, { kept: number; of: number; pct: number }> = {};
  for (const r of rows) {
    if (r.date < from || r.state === "open" || r.state === "due") continue;
    const o = out[r.key] ||= { kept: 0, of: 0, pct: 0 };
    o.of++; if (r.state === "kept") o.kept++;
    o.pct = Math.round(o.kept / o.of * 100);
  }
  return out;
}

/** The promise that matters now for each customer: a broken one first, then the nearest still open. */
export function currentPromise(rows: PromiseRow[], today: string) {
  const out: Record<string, PromiseRow> = {};
  const recent = addDays(today, -30);
  for (const r of rows) {
    if (r.state === "kept" || ((r.state === "broken" || r.state === "partial") && r.date < recent)) continue;
    const cur = out[r.key], bad = (x: PromiseRow) => x.state === "broken" || x.state === "partial";
    if (!cur || (bad(r) && !bad(cur)) || (bad(r) === bad(cur) && r.date < cur.date)) out[r.key] = r;
  }
  return out;
}

/**
 * The cost of a customer's delay: overdue amount × the yearly cost of money × the days past the due date. Counted from the
 * due date, since credit within the agreed terms is part of the price (the real profit counts the whole credit period).
 */
export function delayCost(rows: Array<{ unpaid: number; due: string }>, pct: number, today: string) {
  let so_far = 0, monthly = 0;
  for (const r of rows) {
    const d = days(r.due, today);
    if (d <= 0 || !(r.unpaid > 0)) continue;
    so_far += r.unpaid * pct / 100 * d / 365;
    monthly += r.unpaid * pct / 100 / 12;
  }
  return { so_far: r2(so_far), monthly: r2(monthly) };
}

/** A sentence for the reminder message of a customer who promised. */
export const promiseLine = (p: Pick<PromiseRow, "left" | "date" | "state">) =>
  p.state === "broken" || p.state === "partial" ? `وكنتم قد وعدتم بسداد ${k(p.left)} ر.س في ${p.date}، ونرجو الإسراع فيه.`
    : `ونشكركم على وعدكم بسداد ${k(p.left)} ر.س في ${p.date}.`;

/** Clean a promise posted by the page; null when it isn't valid. */
export function cleanPromise(v: unknown, today: string): Omit<PayPromise, "id" | "made"> | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const key = typeof o.key === "string" ? o.key.slice(0, 200) : "", party = typeof o.party === "string" ? o.party.trim().slice(0, 200) : "";
  const amount = Number(o.amount), date = typeof o.date === "string" ? o.date : "";
  const party_id = o.party_id === null || o.party_id === undefined || o.party_id === "" ? null : Number(o.party_id);
  if (!/^(id:\d+|n:.+)$/.test(key) || !party || !(amount > 0) || amount > 1e9 || !/^20\d\d-\d\d-\d\d$/.test(date) || date < today) return null;
  if (party_id !== null && !Number.isInteger(party_id)) return null;
  return { key, party, party_id, amount: r2(amount), date, note: typeof o.note === "string" ? o.note.trim().slice(0, 300) : "" };
}

/** For the cash forecast: what is still to come of each customer's open promises, dated today at the earliest. Broken ones fall back to the usual rule. */
export function openPromises(rows: PromiseRow[], today: string) {
  const out: Record<string, Array<{ amount: number; date: string }>> = {};
  for (const r of rows) if ((r.state === "open" || r.state === "due") && r.left > 0) (out[r.key] ||= []).push({ amount: r.left, date: r.date < today ? today : r.date });
  return out;
}
