import { r2 } from "@/lib/fmt";
import { ageOf, type Age } from "@/lib/collections";
import type { ProfitView } from "@/lib/profitability";

/**
 * The partners' monthly report («تقرير الشركاء»), pure parts. Every figure comes from the app's own engines (finance,
 * real profit, the year's goal, the cash forecast, the purchase plan, commissions); here they are only picked and compared.
 */

/** % change from `before` to `now` (null when there is nothing to compare with). */
export const change = (now: number | null | undefined, before: number | null | undefined) =>
  now === null || now === undefined || !before ? null : Math.round((now - before) / Math.abs(before) * 100);

/** The best `n` lines of a real-profit view, and the ones that lost money (worst first). */
export function bestAndWorst(v: Pick<ProfitView, "rows">, n = 3) {
  const rows = v.rows.filter(r => r.net > 0 || r.profit !== 0);
  return {
    best: rows.filter(r => r.profit > 0).slice(0, n).map(r => ({ name: r.name, net: r2(r.net), profit: r2(r.profit), margin: r.margin })),
    loss: rows.filter(r => r.profit < 0).sort((a, b) => a.profit - b.profit).slice(0, n).map(r => ({ name: r.name, net: r2(r.net), profit: r2(r.profit), why: r.why })),
  };
}

/** Overdue customer money by age, from the open invoices (`days` late). */
export function overdueAges(open: Array<{ unpaid: number; days: number }>): Age & { total: number } {
  const a: Age = { d30: 0, d60: 0, d90: 0, over: 0 };
  for (const o of open) { const k = ageOf(o.days); if (k) a[k] += o.unpaid; }
  return { d30: r2(a.d30), d60: r2(a.d60), d90: r2(a.d90), over: r2(a.over), total: r2(a.d30 + a.d60 + a.d90 + a.over) };
}

/** The goal for the month and the year so far, from the goal's progress rows (null: no goal covers the month). */
export function goalFor(m: string, rows: Array<{ m: string; profit: number; sales: number | null; actual_profit: number | null; actual_sales: number | null }>, total: number) {
  const i = rows.findIndex(r => r.m === m); if (i < 0) return null;
  const upto = rows.slice(0, i + 1), done = upto.reduce((t, r) => t + (r.actual_profit ?? 0), 0), target = upto.reduce((t, r) => t + r.profit, 0);
  return { month: { target: rows[i].profit, sales_target: rows[i].sales, actual: rows[i].actual_profit },
    ytd: { actual: r2(done), target: r2(target), pct: total > 0 ? Math.round(done / total * 100) : null }, total: r2(total), left: r2(total - done) };
}
