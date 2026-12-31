import { query } from "@/lib/db";
import { addMonths } from "@/lib/fmt";
import { computeFinance, type Input } from "@/lib/finance";
import { crmBase, crmConfigured, crmGet, type loadInsights } from "@/lib/samples-data";
import { overview, recordStart, yearBefore, type Coverage, type OverviewIn, type TargetRow } from "@/lib/overview";

type Fin = ReturnType<typeof computeFinance>;
type Insights = Awaited<ReturnType<typeof loadInsights>>;
/** The summary never waits longer than this for «الميدان». */
const CRM_WAIT = 4000;

const pctOk = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100);
/** The answer of `/api/shared/coverage`, taken only when its shape is right. */
export function checkCoverage(v: unknown): Coverage | null {
  const c = v as Coverage | null;
  if (!c || typeof c !== "object" || !c.current || !c.previous || !Array.isArray(c.closed) || !Array.isArray(c.current.classes)) return null;
  const all = [c.current.pct, c.previous.pct, ...c.closed.map(x => x?.pct), ...c.current.classes.map(x => x?.pct)];
  return all.every(pctOk) ? c : null;
}
/** Doctor coverage from «الميدان»; null when it is not linked, slow, or an older version without this address. */
export async function loadCoverage(): Promise<Coverage | null> {
  if (!crmConfigured()) return null;
  let t: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<null>(res => { t = setTimeout(() => res(null), CRM_WAIT); });
  try { return await Promise.race([crmGet<unknown>("/api/shared/coverage").then(checkCoverage).catch(() => null), slow]); }
  finally { clearTimeout(t); }
}
/** Where the coverage board is in «الميدان». */
export function coverageUrl(): string | null {
  if (!crmConfigured()) return null;
  try { return `${crmBase()}/plans?tab=coverage`; } catch { return null; }
}

async function loadTargets(from: string, to: string): Promise<TargetRow[]> {
  return (await query<TargetRow>(`SELECT t.month, 'p' || COALESCE(t.daftra_product_id, m.product_id)::text "key", t.product_name name, t.rep_name rep, t.target::float8 target
    FROM field_targets t LEFT JOIN sample_product_map m ON m.crm_product_id = t.crm_product_id WHERE t.month BETWEEN $1 AND $2 ORDER BY t.month, t.crm_product_id`, [from, to])).rows;
}

/** Spending whose 90 days are over and whose margin is known, and the gross profit it added. */
export function samplesReturn(i: { sample_roi: Pick<Insights["sample_roi"], "rows">; promo_roi: Pick<Insights["promo_roi"], "rows"> }) {
  const rows = [...i.sample_roi.rows.map(r => ({ spend: r.cost, gain: r.gain, status: r.status })), ...i.promo_roi.rows.map(r => ({ spend: r.amount, gain: r.gain, status: r.status }))]
    .filter((r): r is { spend: number; gain: number; status: NonNullable<typeof r.status> } => r.status !== null && r.status !== "pending" && r.gain !== null);
  return { spend: rows.reduce((t, r) => t + r.spend, 0), gain: rows.reduce((t, r) => t + r.gain, 0) };
}

/** «نظرة على الشركة», from what the summary already loaded (`fin`: the last 12 months, `mon`: this month to today). */
export async function loadOverview(x: { inp: Input; fin: Fin; mon: Fin; sales: OverviewIn["sales"]; lapsed: number | null; budget: OverviewIn["budget"]; insights: Insights | null; coverage: Coverage | null }) {
  const { inp } = x, today = inp.today, cur = today.slice(0, 7);
  // the oldest checkpoint is six month-ends back, over 90 days, compared a year earlier
  const long = computeFinance(inp, `${addMonths(cur, -22)}-01`, today), ly = computeFinance(inp, yearBefore(`${cur}-01`), yearBefore(today));
  const targets = await loadTargets(addMonths(cur, -6), cur);
  const names = Object.fromEntries(long.profit_lines.map(l => [l.key, l.item]));
  for (const p of inp.products) names[`p${p.id}`] = p.name;
  return { ...overview({
    today, lines: long.profit_lines, names, start: recordStart(inp.sales.map(d => d.date), inp.settings.books_start), sales: x.sales,
    last_year: { sales: ly.kpi.sales, margin: ly.kpi.gross_margin, cost_coverage: ly.kpi.cost_coverage },
    margin: x.mon.kpi.gross_margin, cost_coverage: x.mon.kpi.cost_coverage,
    months: (x.fin.monthly as Array<{ m: string; sales: number; gross: number; opex: number }>).map(m => ({ m: String(m.m), sales: m.sales, gross: m.gross, opex: m.opex })),
    budget: x.budget, lapsed: x.lapsed, targets, targets_ok: x.insights?.sources.targets?.ok !== false,
    coverage: x.coverage, samples: x.insights ? samplesReturn(x.insights) : null,
  }), coverage_url: coverageUrl() };
}
export type OverviewData = Awaited<ReturnType<typeof loadOverview>>;
