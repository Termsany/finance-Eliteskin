import { r2 } from "@/lib/fmt";

/**
 * Rep commissions by target, in tiers. Pure.
 *
 * Each rep owns products in «الميدان»; his target for a month is the sum of his products' month targets there, and his
 * sales are those products' sales from Daftra, net of returns and VAT (or, on the collected basis, what customers paid
 * against those sales, net of VAT). The tier he reaches (achievement = sales ÷ target) gives a rate, and that rate is
 * paid on all his sales of the period. A period is a month, or a quarter of the fiscal year.
 */

/** From `from`% of the target on, `rate`% of the sales. Below the first tier: nothing. */
export type Tier = { from: number; rate: number };
export type CommBasis = "invoiced" | "collected";
export type CommPeriod = "month" | "quarter";
export type CommSettings = { tiers: Tier[]; reps: Record<string, Tier[]>; basis: CommBasis; period: CommPeriod };
export const DEFAULT_COMM: CommSettings = { tiers: [], reps: {}, basis: "invoiced", period: "month" };

/** Tiers sorted, with bad rows dropped (from 0–500%, rate 0–50%). */
export function cleanTiers(t: unknown): Tier[] {
  if (!Array.isArray(t)) return [];
  const out = t.map(x => ({ from: Number((x as Tier)?.from), rate: Number((x as Tier)?.rate) }))
    .filter(x => Number.isFinite(x.from) && Number.isFinite(x.rate) && x.from >= 0 && x.from <= 500 && x.rate >= 0 && x.rate <= 50)
    .map(x => ({ from: r2(x.from), rate: r2(x.rate) })).sort((a, b) => a.from - b.from);
  return out.filter((x, i) => i === 0 || x.from !== out[i - 1].from).slice(0, 10);
}
export function cleanSettings(v: unknown): CommSettings {
  const x = (v && typeof v === "object" ? v : {}) as Partial<CommSettings>;
  const reps: Record<string, Tier[]> = {};
  for (const [k, t] of Object.entries(x.reps && typeof x.reps === "object" ? x.reps : {})) { const c = cleanTiers(t); if (c.length && k.trim()) reps[k.trim().slice(0, 100)] = c; }
  return { tiers: cleanTiers(x.tiers), reps, basis: x.basis === "collected" ? "collected" : "invoiced", period: x.period === "quarter" ? "quarter" : "month" };
}
export const tiersOf = (s: CommSettings, rep: string) => s.reps[rep] ?? s.tiers;

/** The tier reached at an achievement % (null: below the first), and the next one up. */
export function tierAt(tiers: Tier[], pct: number | null) {
  let i = -1;
  if (pct !== null) for (let k = 0; k < tiers.length; k++) if (pct >= tiers[k].from) i = k;
  return { tier: i >= 0 ? tiers[i] : null, next: tiers[i + 1] ?? null };
}

const addMonth = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); };
/** The period a month belongs to: itself, or its quarter of the fiscal year (first month `fy`). */
export function periodOf(m: string, period: CommPeriod, fy: number) {
  if (period === "month") return { key: m, months: [m] };
  const k = (Number(m.slice(5, 7)) - fy + 12) % 12, first = addMonth(m, -(k % 3));
  return { key: `${first}~q`, months: [first, addMonth(first, 1), addMonth(first, 2)] };
}

export type CommLine = { inv: number | null; date: string; key: string; net: number };
export type CommPay = { invoice_id: number; date: string; amount: number };

/** Each rep's sales by month: product lines (net, returns negative) by their owner; on the collected basis, payments shared by the rep's part of each invoice. */
export function repSales(lines: CommLine[], owners: Record<string, string>, basis: CommBasis, pays: CommPay[] = [], owed: Record<number, number> = {}) {
  const out: Record<string, Record<string, number>> = {};
  const add = (m: string, rep: string, v: number) => { const r = out[m] ??= {}; r[rep] = (r[rep] || 0) + v; };
  if (basis === "invoiced") { for (const l of lines) { const rep = owners[l.key]; if (rep) add(l.date.slice(0, 7), rep, l.net); } }
  else {
    // the rep's part of each invoice (net of VAT) over what the invoice asks for (with VAT): the part of each payment that is his sales
    const part = new Map<number, Record<string, number>>();
    for (const l of lines) { const rep = owners[l.key]; if (!rep || l.inv === null) continue; const p = part.get(l.inv) || {}; p[rep] = (p[rep] || 0) + l.net; part.set(l.inv, p); }
    for (const p of pays) {
      const share = part.get(p.invoice_id), total = owed[p.invoice_id];
      if (!share || !(total > 0)) continue;
      for (const [rep, net] of Object.entries(share)) if (net > 0) add(p.date.slice(0, 7), rep, p.amount * Math.min(1, net / total));
    }
  }
  for (const r of Object.values(out)) for (const k of Object.keys(r)) r[k] = r2(r[k]);
  return out;
}

export type CommRow = { rep: string; target: number; sales: number; pct: number | null; tier: Tier | null; commission: number;
  /** the next tier: the sales it needs in all, what is still missing, and the commission it would pay */
  next: { from: number; rate: number; sales: number; need: number; commission: number } | null };
export type CommPeriodRow = { key: string; months: string[]; state: "closed" | "current" | "ahead"; rows: CommRow[]; target: number; sales: number; commission: number };

/**
 * Commissions for every period that touches `months`. targets / sales: month → rep → riyals. A rep appears in a period
 * once he has a target or sales in it; with sales but no target, no tier can be reached (achievement unknown).
 */
export function commissions(x: { months: string[]; today: string; fy: number; settings: CommSettings;
  targets: Record<string, Record<string, number>>; sales: Record<string, Record<string, number>> }): CommPeriodRow[] {
  const cur = x.today.slice(0, 7), seen = new Map<string, string[]>();
  for (const m of x.months) { const p = periodOf(m, x.settings.period, x.fy); if (!seen.has(p.key)) seen.set(p.key, p.months); }
  return [...seen].map(([key, months]) => {
    const reps = new Set<string>();
    for (const m of months) { for (const r of Object.keys(x.targets[m] || {})) reps.add(r); for (const r of Object.keys(x.sales[m] || {})) reps.add(r); }
    const rows = [...reps].map<CommRow>(rep => {
      const target = r2(months.reduce((t, m) => t + (x.targets[m]?.[rep] || 0), 0)), sales = r2(months.reduce((t, m) => t + (x.sales[m]?.[rep] || 0), 0));
      const raw = target > 0 ? sales / target * 100 : null, pct = raw === null ? null : r2(raw), { tier, next } = tierAt(tiersOf(x.settings, rep), raw);   // the tier is reached on the exact figure, not the rounded one
      const commission = tier ? r2(Math.max(0, sales) * tier.rate / 100) : 0;
      const nextSales = next && target > 0 ? r2(target * next.from / 100) : null;
      return { rep, target, sales, pct, tier, commission,
        next: next && nextSales !== null ? { from: next.from, rate: next.rate, sales: nextSales, need: r2(Math.max(0, nextSales - sales)), commission: r2(Math.max(nextSales, sales) * next.rate / 100) } : null };
    }).filter(r => r.target || r.sales).sort((a, b) => b.commission - a.commission || b.sales - a.sales);
    const state = months[months.length - 1] < cur ? "closed" : months[0] > cur ? "ahead" : "current";
    return { key, months, state, rows, target: r2(rows.reduce((t, r) => t + r.target, 0)), sales: r2(rows.reduce((t, r) => t + r.sales, 0)), commission: r2(rows.reduce((t, r) => t + r.commission, 0)) };
  });
}

/** Each rep's commission as a % of his sales over the given periods, and each product's (its owner's rate). */
export function effectiveRates(periods: CommPeriodRow[], owners: Record<string, string>) {
  const s: Record<string, number> = {}, c: Record<string, number> = {};
  for (const p of periods) for (const r of p.rows) { s[r.rep] = (s[r.rep] || 0) + Math.max(0, r.sales); c[r.rep] = (c[r.rep] || 0) + r.commission; }
  const reps = Object.fromEntries(Object.keys(s).map(k => [k, s[k] > 0 ? r2(c[k] / s[k] * 100) : 0]));
  const products = Object.fromEntries(Object.entries(owners).filter(([, rep]) => reps[rep]).map(([k, rep]) => [k, reps[rep]]));
  return { reps, products };
}
