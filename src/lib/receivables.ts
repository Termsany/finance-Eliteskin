import { r2, whole as k } from "@/lib/fmt";
import type { Age, PartyLine } from "@/lib/collections";
import type { PromiseRow } from "@/lib/promises";

/**
 * Who to chase (customers) or pay (suppliers) first — pure.
 * Late money weighs more the older it is, and a customer who is later than their own habit moves up.
 */
export type Habit = { label: string; avg_days: number | null };
export type Priority = { key: string; party: string; party_id: number | null; score: number; amount: number; oldest: number; beyond_habit: number | null; reason: string;
  cost: { so_far: number; monthly: number } | null; promise: PromiseRow | null };
/** What the collections plan adds per customer: the cost of the delay, and the promise that matters now. */
export type PlanExtra = { cost?: Record<string, { so_far: number; monthly: number }>; promise?: Record<string, PromiseRow> };

const WEIGHT: Record<keyof Age, number> = { d30: 1, d60: 1.6, d90: 2.3, over: 3 };
const DAY = 864e5;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

/** Days the oldest open invoice has run past the customer's usual invoice-to-payment time (null when unknown or within it). */
export function beyondHabit(p: Pick<PartyLine, "rows">, habit: Habit | undefined, today: string) {
  if (!habit || habit.avg_days == null || !p.rows.length) return null;
  const oldest = p.rows.reduce((a, r) => r.date < a ? r.date : a, p.rows[0].date);
  const over = daysBetween(oldest, today) - habit.avg_days;
  return over > 7 ? over : null;
}

/** The parties with late money, most urgent first. */
export function prioritize(parties: PartyLine[], habits: Record<string, Habit>, today: string, kind: "client" | "supplier", limit = 5, x: PlanExtra = {}): Priority[] {
  return parties.filter(p => p.overdue > 0).map(p => {
    const base = (Object.keys(WEIGHT) as Array<keyof Age>).reduce((s, a) => s + p.age[a] * WEIGHT[a], 0);
    const over = kind === "client" ? beyondHabit(p, habits[p.key], today) : null;
    const cost = kind === "client" ? x.cost?.[p.key] ?? null : null, pr = kind === "client" ? x.promise?.[p.key] ?? null : null;
    // a broken promise moves the customer up; one not yet due moves them down until its date
    const bad = pr && (pr.state === "broken" || pr.state === "partial"), waiting = pr && pr.state === "open";
    const score = r2(base * (over ? 1.25 : 1) * (bad ? 1.5 : waiting ? 0.5 : 1) + (cost?.so_far || 0));
    const day = (d: string) => `\u2066${d}\u2069`;   // isolated, so the date reads left to right inside Arabic text
    const promise = !pr ? "" : bad ? ` — أخلف وعده بسداد ${k(pr.amount)} ر.س في ${day(pr.date)}${pr.paid > 0 ? ` (سدّد ${k(pr.paid)} فقط)` : ""}`
      : pr.state === "due" ? ` — يحلّ وعده بسداد ${k(pr.left)} ر.س الآن` : ` — وعد بسداد ${k(pr.left)} ر.س في ${day(pr.date)}`;
    const reason = kind === "client"
      ? `${k(p.overdue)} ر.س متأخرة، أقدمها منذ ${p.oldest} يوماً${over ? ` — تجاوز معدّله المعتاد في السداد بـ ${over} يوماً` : ""}${promise}`
      : `${k(p.overdue)} ر.س تجاوزت موعد السداد، أقدمها منذ ${p.oldest} يوماً`;
    return { key: p.key, party: p.party, party_id: p.party_id, score, amount: p.overdue, oldest: p.oldest, beyond_habit: over, reason, cost, promise: pr };
  }).sort((a, b) => b.score - a.score).slice(0, limit);
}

/** How concentrated the late money is: the fewest parties that hold at least `share` of it. */
export function concentration(parties: PartyLine[], share = 0.6) {
  const late = parties.filter(p => p.overdue > 0).sort((a, b) => b.overdue - a.overdue), total = late.reduce((s, p) => s + p.overdue, 0);
  if (!total) return null;
  let sum = 0, n = 0;
  for (const p of late) { sum += p.overdue; n++; if (sum / total >= share) break; }
  return { parties: n, of: late.length, amount: r2(sum), pct: Math.round(sum / total * 100) };
}
