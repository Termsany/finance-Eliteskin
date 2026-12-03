import { r2 } from "@/lib/fmt";
import type { Age, PartyLine } from "@/lib/collections";

/**
 * Who to chase (customers) or pay (suppliers) first — pure.
 * Late money weighs more the older it is, and a customer who is later than their own habit moves up.
 */
export type Habit = { label: string; avg_days: number | null };
export type Priority = { key: string; party: string; party_id: number | null; score: number; amount: number; oldest: number; beyond_habit: number | null; reason: string };

const WEIGHT: Record<keyof Age, number> = { d30: 1, d60: 1.6, d90: 2.3, over: 3 };
const DAY = 864e5;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const k = (n: number) => Math.round(n).toLocaleString("en-US");

/** Days the oldest open invoice has run past the customer's usual invoice-to-payment time (null when unknown or within it). */
export function beyondHabit(p: Pick<PartyLine, "rows">, habit: Habit | undefined, today: string) {
  if (!habit || habit.avg_days == null || !p.rows.length) return null;
  const oldest = p.rows.reduce((a, r) => r.date < a ? r.date : a, p.rows[0].date);
  const over = daysBetween(oldest, today) - habit.avg_days;
  return over > 7 ? over : null;
}

/** The parties with late money, most urgent first. */
export function prioritize(parties: PartyLine[], habits: Record<string, Habit>, today: string, kind: "client" | "supplier", limit = 5): Priority[] {
  return parties.filter(p => p.overdue > 0).map(p => {
    const base = (Object.keys(WEIGHT) as Array<keyof Age>).reduce((s, a) => s + p.age[a] * WEIGHT[a], 0);
    const over = kind === "client" ? beyondHabit(p, habits[p.key], today) : null;
    const score = r2(base * (over ? 1.25 : 1));
    const reason = kind === "client"
      ? `${k(p.overdue)} ر.س متأخرة، أقدمها منذ ${p.oldest} يوماً${over ? ` — تجاوز معدّله المعتاد في السداد بـ ${over} يوماً` : ""}`
      : `${k(p.overdue)} ر.س تجاوزت موعد السداد، أقدمها منذ ${p.oldest} يوماً`;
    return { key: p.key, party: p.party, party_id: p.party_id, score, amount: p.overdue, oldest: p.oldest, beyond_habit: over, reason };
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
