import type { StLine } from "@/lib/fin-books";

/**
 * Comparing a party's balance in the app with the balance the party (or Daftra's own statement) states. Pure.
 * Differences are worked in halalas; an exact match is told apart from one within the tolerance, and the tolerance is named.
 */

/** Riyals: the gap below which a balance is still called matched (as before this change). An owner decision — see the PR. */
export const MATCH_TOLERANCE = 1;

export type Compare = { diff: number; diff_halalas: number; state: "exact" | "tolerance" | "different"; tolerance: number };
export function compareBalance(ours: number, theirs: number, tolerance = MATCH_TOLERANCE): Compare {
  const h = Math.round(ours * 100) - Math.round(theirs * 100);
  return { diff: h / 100, diff_halalas: h, state: h === 0 ? "exact" : Math.abs(h) < Math.round(tolerance * 100) ? "tolerance" : "different", tolerance };
}

/** The running balance at the end of `date` (offset lines are notes, never part of the balance); null when no line by then. */
export function balanceAt(lines: StLine[], date: string): number | null {
  const by = lines.filter(l => l.kind !== "offset" && l.date <= date);
  return by.length ? by[by.length - 1].balance : null;
}

/**
 * Which of our balances to hold against a statement dated `date`: when nothing moved after that date, today's balance is the
 * balance on that date ("same_date"); otherwise our running balance at that date ("at_date"), with what moved since.
 */
export function ourBalanceOn(lines: StLine[], date: string, current: number) {
  const after = lines.filter(l => l.kind !== "offset" && l.date > date);
  if (!after.length) return { ours: current, basis: "same_date" as const, moved_after: 0 };
  return { ours: balanceAt(lines, date) ?? 0, basis: "at_date" as const, moved_after: after.length };
}

/** Halalas shown as riyals with two decimals: «١٢٫٣٤ ر.س»-style figures in Latin digits as the rest of the app. */
export const sar2 = (n: number) => `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0ر.س`;
