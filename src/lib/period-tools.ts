import { r2 } from "@/lib/fmt";

/**
 * Two period adjustments the cash-based Daftra expenses miss: a payment that covers several months (a year's rent,
 * insurance, a subscription) spread over them, and the age of the stock on hand with the write-down it may need.
 */

/** Entry id → number of months the owner chose to spread it over. */
export function parseSpread(v: string | null | undefined): Record<number, number> {
  const out: Record<number, number> = {};
  try { const o = v ? JSON.parse(v) : null; if (o && typeof o === "object") for (const [k, n] of Object.entries(o)) { const m = Math.round(Number(n)); if (Number(k) > 0 && m >= 2 && m <= 60) out[Number(k)] = m; } } catch { /* none saved */ }
  return out;
}

const shiftMonth = (date: string, i: number) => {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)) - 1 + i, d = Number(date.slice(8, 10));
  const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12, last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  // a payment on its month's last day keeps to month ends (30 Nov → 31 Dec → 31 Jan), not to the 30th
  const endOfMonth = d === new Date(Date.UTC(y, Number(date.slice(5, 7)), 0)).getUTCDate();
  return `${yy}-${String(mm + 1).padStart(2, "0")}-${String(endOfMonth ? last : Math.min(d, last)).padStart(2, "0")}`;
};

/**
 * Replaces each chosen entry with equal monthly parts (in whole halalas) from its own date on. The input VAT stays on the first part (it is
 * reclaimed when paid); the parts keep the entry's id, with `part` telling them apart.
 */
export function spreadEntries<T extends { id: number; date: string; amount: number; tax: number; note: string }>(list: T[], spread: Record<number, number>): Array<T & { part?: number; parts?: number; whole?: number }> {
  if (!Object.keys(spread).length) return list;
  return list.flatMap(e => {
    const n = spread[e.id]; if (!n) return [e];
    // in whole halalas: every part gets the same share (towards zero), and the halalas left over go one each to the last
    // parts, so the parts add up to the amount exactly, never change sign and differ by at most one halala
    const c = Math.round(e.amount * 100), base = Math.trunc(c / n), rest = c - base * n, step = Math.sign(rest), extra = Math.abs(rest);
    const part = (i: number) => (base + (i >= n - extra ? step : 0)) / 100;
    return Array.from({ length: n }, (_, i) => ({ ...e, date: shiftMonth(e.date, i), amount: part(i), tax: i === 0 ? e.tax : 0, whole: e.amount,
      note: `${e.note}${e.note ? " · " : ""}قسط ${i + 1}/${n}`, part: i + 1, parts: n }));
  });
}

export type AgingRow = { key: string; name: string; qty: number; unit: number; value: number; buckets: number[]; oldest_days: number; provision: number };
export const AGE_BUCKETS = ["حتى ٦ أشهر", "٦–١٢ شهراً", "١٢–١٨ شهراً", "أكثر من ١٨ شهراً"];

/**
 * Ages the stock on hand first-in-first-out: what is left is the latest purchases, so the quantity on hand is matched to
 * purchase lines newest first. Stock older than its shelf life is written down in full; stock in its last quarter of
 * shelf life by half — a suggested provision for slow and near-expiry goods.
 */
export function stockAging(stock: Array<{ key: string; name: string; qty: number; unit: number | null }>,
  buys: Array<{ key: string; date: string; qty: number }>, at: string, shelfMonths = 24): { rows: AgingRow[]; buckets: number[]; value: number; provision: number } {
  const byKey = new Map<string, Array<{ date: string; qty: number }>>();
  for (const b of buys) if (b.qty > 0 && b.date <= at) (byKey.get(b.key) || byKey.set(b.key, []).get(b.key)!).push(b);
  const shelf = shelfMonths * 30.44, half = shelf * 0.75;
  const rows: AgingRow[] = [];
  for (const s of stock) {
    if (!(s.qty > 0) || s.unit === null) continue;
    const layers = (byKey.get(s.key) || []).sort((a, b) => b.date.localeCompare(a.date));
    let left = s.qty, oldest = 0, provision = 0; const buckets = [0, 0, 0, 0];
    const put = (qty: number, days: number) => {
      const v = qty * s.unit!; buckets[days < 183 ? 0 : days < 365 ? 1 : days < 548 ? 2 : 3] += v; oldest = Math.max(oldest, days);
      provision += days >= shelf ? v : days >= half ? v / 2 : 0;
    };
    for (const l of layers) { if (left <= 0) break; const q = Math.min(left, l.qty); put(q, Math.round((Date.parse(at) - Date.parse(l.date)) / 864e5)); left -= q; }
    if (left > 0) put(left, Math.max(shelf, 548));   // older than any purchase on record
    rows.push({ key: s.key, name: s.name, qty: s.qty, unit: s.unit, value: r2(s.qty * s.unit), buckets: buckets.map(r2), oldest_days: oldest, provision: r2(provision) });
  }
  rows.sort((a, b) => b.provision - a.provision || b.oldest_days - a.oldest_days);
  const tot = (f: (r: AgingRow) => number) => r2(rows.reduce((t, r) => t + f(r), 0));
  return { rows, buckets: [0, 1, 2, 3].map(i => tot(r => r.buckets[i])), value: tot(r => r.value), provision: tot(r => r.provision) };
}
