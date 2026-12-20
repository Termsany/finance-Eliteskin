import type { computeFinance } from "@/lib/finance";

type Fin = ReturnType<typeof computeFinance>;
export type PrevKpi = { from: string; to: string; sales: number; cogs: number; gross: number; opex: number; other_income: number; net: number } | null;

/** Previous period: the same days, shifted back by the number of months in the range (min 1); a range ending on a month's last day ends on the earlier month's last day. */
export function prevRange(from: string, to: string, booksStart?: string | null): [string, string] | null {
  const [fy, fm] = from.slice(0, 7).split("-").map(Number);
  const [ty, tm] = to.slice(0, 7).split("-").map(Number);
  const monthSpan = Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
  const shift = (d: string, n: number) => {
    let [y, m] = d.slice(0, 7).split("-").map(Number);
    m -= n;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    const day = Math.min(Number(d.slice(8, 10)), new Date(Date.UTC(y, m, 0)).getUTCDate());
    return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  };
  const last = (d: string) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();
  const DAY = 86400000, ms = (d: string) => Date.parse(`${d}T00:00:00Z`), iso = (n: number) => new Date(n).toISOString().slice(0, 10);
  let pf = shift(from, monthSpan), pt = shift(to, monthSpan);
  // whole months compare with whole months (November with all of October, the 31st included)
  if (Number(to.slice(8, 10)) === last(to)) pt = `${pt.slice(0, 8)}${String(last(pt)).padStart(2, "0")}`;
  // a range that starts mid-month and crosses into another: the equal-length window just before it
  else if (from.slice(8, 10) !== "01" && monthSpan > 1) { pt = iso(ms(from) - DAY); pf = iso(ms(from) - (ms(to) - ms(from)) - DAY); }
  return booksStart && pf < booksStart ? null : [pf, pt];
}
export const prevKpi = (fin: Fin, from: string, to: string): PrevKpi =>
  ({ from, to, sales: fin.kpi.sales, cogs: fin.kpi.cogs, gross: fin.kpi.gross, opex: fin.kpi.opex, other_income: fin.kpi.other_income, net: fin.kpi.net });
