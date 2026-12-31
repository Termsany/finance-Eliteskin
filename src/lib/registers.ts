import { r2 } from "@/lib/fmt";

/**
 * Registers the books don't keep on their own: fixed assets with their straight-line depreciation, staff with their
 * end-of-service benefit under the Saudi labour law, and an estimate of zakat from the balance sheet. Pure functions.
 */
export type Asset = { id: number; name: string; cost: number; salvage: number; life_months: number; start: string };
export type Employee = { id: number; name: string; salary: number; hired: string; left_on?: string | null };

/** Whole months from `start` up to `at` (the month an asset is bought counts in full). */
const monthsBetween = (start: string, at: string) => at < start ? 0 :
  (Number(at.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(at.slice(5, 7)) - Number(start.slice(5, 7)) + 1;

/** Straight-line depreciation: the charge for [from, to], accumulated at `to`, and the book value. */
export function depreciate(a: Asset, from: string, to: string) {
  const base = Math.max(a.cost - a.salvage, 0), life = Math.max(Math.round(a.life_months), 1), monthly = base / life;
  const upTo = (d: string) => Math.min(monthsBetween(a.start, d), life);
  const accumulated = r2(upTo(to) * monthly), before = r2(Math.min(Math.max(monthsBetween(a.start, from) - 1, 0), life) * monthly);
  return { monthly: r2(monthly), charge: r2(accumulated - before), accumulated, book_value: r2(a.cost - accumulated), done: upTo(to) >= life };
}

/**
 * End-of-service benefit at `at` (labour law art. 84): half a month's wage for each of the first five years and a full
 * month's wage for each year after, pro rata for part of a year, on the last wage. This is what the company owes if it
 * ends the contract — the liability the books should carry. It stops growing on the day the employee left.
 */
export function eosb(e: Employee, at: string) {
  const end = e.left_on && e.left_on < at ? e.left_on : at;
  const years = Math.max(0, (Date.parse(end) - Date.parse(e.hired)) / (365.25 * 864e5));
  const amount = e.salary * (Math.min(years, 5) * 0.5 + Math.max(years - 5, 0));
  return { years: Math.round(years * 100) / 100, amount: r2(amount) };
}

/**
 * Zakat estimate from the balance sheet (equity method): equity, the year's profit and long-term liabilities added,
 * net fixed assets deducted; the base is never below the adjusted net profit. 2.5% for a Hijri year, 2.5778% for a
 * Gregorian one. An estimate for planning only — the return itself is the zakat adviser's.
 */
export function zakatEstimate(x: { equity: number; long_term_liabilities: number; net_fixed_assets: number; net_profit: number; days?: number }) {
  const additions = r2(x.equity + x.long_term_liabilities), deductions = r2(Math.max(x.net_fixed_assets, 0));
  const base = r2(Math.max(additions - deductions, x.net_profit, 0));
  const rate = 0.025 * (x.days ?? 365) / 354;
  return { additions, deductions, base, min_profit: x.net_profit > additions - deductions, rate: Math.round(rate * 1e6) / 1e4, zakat: r2(base * rate) };
}
