import { query } from "@/lib/db";
import { finSettings } from "@/lib/fin-settings";
import { addMonths, monthEnd, r2 } from "@/lib/fmt";
import { computeFinance, type Input, type ProfitLine } from "@/lib/finance";
import { getSetting, setSetting } from "@/lib/settings";
import { parseStatus } from "@/lib/target-sync";
import { fiscalMonths } from "@/lib/goal";
import { cleanSettings, commissions, effectiveRates, isCompanyLine, monthOwners, periodOf, repSales, tiersOf, type CommPay, type CommSettings } from "@/lib/commission";

/** The owner's tiers and choices (app_settings), and each product's last effective rate that pricing reads (see `readSettings` in finance). */
export const COMM_KEY = "commission", RATES_KEY = "commission_rates";

export async function commSettings(): Promise<CommSettings> {
  try { return cleanSettings(JSON.parse((await getSetting(COMM_KEY)) || "{}")); } catch { return cleanSettings({}); }
}
export async function saveCommSettings(v: unknown) { const s = cleanSettings(v); await setSetting(COMM_KEY, JSON.stringify(s)); return s; }

/** Product key (`p<id>`) → its rep: the owner in «الميدان», else the rep set for the product in this app. */
export async function productOwners(): Promise<Record<string, string>> {
  const r = await query<{ product_id: number; rep: string }>(`SELECT DISTINCT ON (product_id) product_id::float8 product_id, rep FROM (
      SELECT m.product_id, o.rep_name rep, 0 pri FROM field_product_owners o JOIN sample_product_map m ON m.crm_product_id = o.crm_product_id WHERE m.product_id IS NOT NULL
      UNION ALL SELECT product_id, name, 1 FROM reps WHERE product_id IS NOT NULL AND active) x ORDER BY product_id, pri`).catch(() => ({ rows: [] as Array<{ product_id: number; rep: string }> }));
  return Object.fromEntries(r.rows.map(o => [`p${o.product_id}`, o.rep]));
}

/* ─── targets copied from «الميدان» (see target-sync.ts) ─── */
export type { CrmTarget } from "@/lib/target-sync";
/** The months to ask «الميدان» for: last fiscal year to the end of next. */
export const targetSpan = (today: string) => ({ from: addMonths(today.slice(0, 7), -14), to: addMonths(today.slice(0, 7), 13) });

/** Who owned each product month by month: the reps on the copied targets, then `now` (see monthOwners). */
async function ownersByMonth(now: Record<string, string>, today: string) {
  const r = await query<{ month: string; key: string; rep: string; target: number }>(`SELECT t.month, 'p' || COALESCE(t.daftra_product_id, m.product_id)::text AS key, t.rep_name rep, t.target::float8 target
    FROM field_targets t LEFT JOIN sample_product_map m ON m.crm_product_id = t.crm_product_id
    WHERE t.rep_name IS NOT NULL AND COALESCE(t.daftra_product_id, m.product_id) IS NOT NULL ORDER BY t.month, t.crm_product_id`);
  return monthOwners(r.rows, now, today);
}

async function repTargets(months: string[]) {
  const r = await query<{ month: string; rep: string; target: number }>(
    "SELECT month, rep_name rep, sum(target)::float8 target FROM field_targets WHERE rep_name IS NOT NULL AND month = ANY($1::text[]) GROUP BY 1, 2", [months]).catch(() => ({ rows: [] }));
  const out: Record<string, Record<string, number>> = {};
  for (const x of r.rows) (out[x.month] ??= {})[x.rep] = x.target;
  return out;
}

/**
 * Commissions over `months`: the targets from «الميدان», each rep's sales from Daftra by the products he owned
 * in each month, the owner's tiers. `pre` reuses lines and owners already loaded (the finance page), when they cover the months.
 */
export async function computeCommissions(inp: Input, months: string[], pre?: { lines?: ProfitLine[]; range?: { from: string; to: string }; owners?: Record<string, string> }) {
  const [settings, st] = await Promise.all([commSettings(), finSettings()]);
  const fy = Number(st?.fiscal_year_start) || 1;
  // whole periods: a quarter that starts before the range is counted whole
  const all = [...new Set(months.flatMap(m => periodOf(m, settings.period, fy).months))].sort();
  const from = `${all[0]}-01`, to = monthEnd(all[all.length - 1]) < inp.today ? monthEnd(all[all.length - 1]) : inp.today;
  const owners = pre?.owners ?? await productOwners(), ownerIn = await ownersByMonth(owners, inp.today);
  let sales: Record<string, Record<string, number>>;
  if (settings.basis === "invoiced") {
    // lines already loaded are reused only when their range holds the whole commission periods (a month is not its quarter)
    const lines = pre?.lines && pre.range && pre.range.from <= from && pre.range.to >= to ? pre.lines : computeFinance(inp, from, to).profit_lines;
    sales = repSales(lines.filter(l => l.date >= from && l.date <= to), ownerIn, "invoiced");
  } else {
    // payments in the range, on invoices of up to 18 months before it
    const lines = computeFinance(inp, `${addMonths(all[0], -18)}-01`, to).profit_lines;
    const pays = await query<CommPay>("SELECT invoice_id::float8 invoice_id, pay_date::text date, amount::float8 FROM daftra_invoice_payments WHERE pay_date BETWEEN $1 AND $2 AND status IN ('1', '') AND method !~* 'credit'", [from, to]).catch(() => ({ rows: [] as CommPay[] }));
    const owed = Object.fromEntries(inp.sales.map(d => [d.id, Math.max(0, d.total - d.refund)]));
    sales = repSales(lines, ownerIn, "collected", pays.rows, owed);
  }
  const periods = commissions({ months, today: inp.today, fy, settings, targets: await repTargets(all), sales });
  return { settings, fy, owners, ownerIn, periods };
}

/**
 * Product key → its commission over the periods of [from, to], % of sales (for «الربح الحقيقي»): its rep's rate; for a
 * product that changed hands in the range, each rep's rate weighted by what the product sold in his months.
 */
export async function commissionRates(inp: Input, from: string, to: string, pre?: { lines?: ProfitLine[]; range?: { from: string; to: string }; owners?: Record<string, string> }) {
  const months: string[] = []; for (let m = from.slice(0, 7); m <= to.slice(0, 7) && months.length < 36; m = addMonths(m, 1)) months.push(m);
  if (!months.length) return {};
  const c = await computeCommissions(inp, months, pre);
  const { reps, products } = effectiveRates(c.periods, c.owners), sold: Record<string, Record<string, number>> = {};
  for (const l of pre?.lines || []) {
    if (l.date < from || l.date > to) continue;
    const rep = c.ownerIn(l.key, l.date.slice(0, 7)); if (rep) (sold[l.key] ??= {})[rep] = (sold[l.key][rep] || 0) + l.net;
  }
  for (const [key, by] of Object.entries(sold)) {
    const e = Object.entries(by), all = e.reduce((t, [, v]) => t + Math.max(0, v), 0);
    if ((e.length < 2 && e[0]?.[0] === c.owners[key]) || !(all > 0)) continue;
    const rate = r2(e.reduce((t, [rep, v]) => t + Math.max(0, v) * (reps[rep] || 0), 0) / all);
    if (rate) products[key] = rate; else delete products[key];
  }
  return products;
}

/** The commissions screen: a fiscal year's periods, the tiers, and the reps to set tiers for. Refreshes the rates pricing reads. */
export async function loadCommissions(inp: Input, yearStart?: string | null) {
  const st = await finSettings(), fy = Number(st?.fiscal_year_start) || 1;
  const cur = fiscalMonths(inp.today, fy);
  const months = yearStart && /^20\d\d-\d\d$/.test(yearStart) ? fiscalMonths(`${yearStart}-01`, fy) : cur;
  const c = await computeCommissions(inp, months);
  await refreshRates(inp, c.owners).catch(() => undefined);
  const synced = await query<{ at: string | null; n: number }>("SELECT max(synced_at)::text at, count(*)::int n FROM field_targets").catch(() => ({ rows: [{ at: null, n: 0 }] }));
  // the last copy attempt: commissions are never shown as current when the targets could not be copied
  const status = parseStatus(await getSetting("field_targets_status"));
  const reps = [...new Set([...Object.values(c.owners), ...c.periods.flatMap(p => p.rows.map(r => r.rep))])].filter(r => !isCompanyLine(r)).sort((a, b) => a.localeCompare(b, "ar"));
  return {
    today: inp.today, months, fy, settings: c.settings, periods: c.periods,
    total: { target: r2(c.periods.reduce((t, p) => t + p.target, 0)), sales: r2(c.periods.reduce((t, p) => t + p.sales, 0)), commission: r2(c.periods.reduce((t, p) => t + p.commission, 0)) },
    reps: reps.map(r => ({ name: r, own: !!c.settings.reps[r], tiers: tiersOf(c.settings, r) })),
    targets: { at: synced.rows[0]?.at ?? null, rows: synced.rows[0]?.n ?? 0, status },
    years: [cur[0], addMonths(cur[0], -12)],
  };
}
export type CommData = Awaited<ReturnType<typeof loadCommissions>>;

/**
 * Each product's commission rate over the last three closed months, kept for pricing (the products page and the price
 * table read it with the product's settings, so a price covers what the rep will really earn on it).
 */
export async function refreshRates(inp: Input, owners?: Record<string, string>) {
  const last = addMonths(inp.today.slice(0, 7), -1), months = [addMonths(last, -2), addMonths(last, -1), last];
  const c = await computeCommissions(inp, months, { owners });
  const rates = effectiveRates(c.periods.filter(p => p.state === "closed"), c.owners).products;
  const v = JSON.stringify(rates);
  if (v !== await getSetting(RATES_KEY)) await setSetting(RATES_KEY, v);
  return rates;
}
