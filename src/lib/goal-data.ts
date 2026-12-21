import { computeFinance, type Input } from "@/lib/finance";
import { finSettings } from "@/lib/fin-settings";
import { getSetting } from "@/lib/settings";
import { withSettings } from "@/lib/json-setting";
import { addMonth, fiscalMonths, goalProgress, learnLift, nextSeasons, planFeasible, proposeGoal, splitGoal, SEASONS, type GoalPlan, type Lift, type Season } from "@/lib/goal";

/** Saved goals by their first month (`YYYY-MM`), and the owner's estimate of each season's lift where the history can't tell. */
const GOALS = "profit_goal", LIFT = "goal_lift";
export const GROWTH = 0.1;
type Saved = Record<string, GoalPlan & { saved_at: string }>;

const read = async <T,>(key: string, fallback: T): Promise<T> => { try { const v = await getSetting(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; } };
const monthEnd = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };

/**
 * Each month's expected expenses where an approved budget linked to the plans sets them: the budget's total + the app's expected
 * expenses of that month (null: no linked budget). The saved goals are split again with them when read, and kept as saved.
 */
export function goalOpexBy(inp: Pick<Input, "settings" | "fixed">): Record<string, number> | null {
  const b = inp.settings.budget_opex || {}, ms = Object.keys(b);
  if (!ms.length) return null;
  const extra = (m: string) => inp.fixed.filter(f => `${m}-01` >= f.start_month.slice(0, 10) && (!f.end_month || `${m}-01` <= f.end_month.slice(0, 10))).reduce((s, f) => s + f.monthly_amount, 0);
  return Object.fromEntries(ms.map(m => [m, Math.round((b[m] + extra(m)) * 100) / 100]));
}
const effective = (g: GoalPlan, by: Record<string, number> | null | undefined): GoalPlan =>
  by && g.months?.some(m => by[m] !== undefined) ? splitGoal(g.total, g.months, g.gm, g.opex, g.lift, by) : g;

/** This month's sales and profit targets from the saved goal that covers it (null: no goal for this month). */
export async function monthTargets(today: string, by?: Record<string, number> | null): Promise<{ sales: number | null; profit: number | null }> {
  const cur = today.slice(0, 7), saved = await read<Saved>(GOALS, {});
  for (const g of Object.values(saved)) { const m = effective(g, by).split?.find(x => x.m === cur); if (m) return { sales: planFeasible(effective(g, by)) ? m.sales : null, profit: m.profit }; }
  return { sales: null, profit: null };
}

/** Every month's sales target from the saved goals: the cash forecast can start from it. */
export async function goalSales(by?: Record<string, number> | null): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const g of Object.values(await read<Saved>(GOALS, {}))) { const e = effective(g, by); if (planFeasible(e)) for (const m of e.split || []) if (m.sales !== null) out[m.m] = m.sales; }
  return out;
}

/** The goal screen: the proposal, the seasons learned from the company's months, the saved plan and where the year stands. */
export async function loadGoal(inp: Input, today: string, startMonth?: string | null) {
  const st = await finSettings(), fy = Number(st?.fiscal_year_start) || 1;
  const cur = fiscalMonths(today, fy);
  // in the last month of the year, the next year is the one to plan
  const months = startMonth && /^20\d\d-\d\d$/.test(startMonth) ? fiscalMonths(`${startMonth}-01`, fy) : today.slice(0, 7) === cur[11] ? fiscalMonths(`${addMonth(cur[11], 1)}-01`, fy) : cur;
  const lastClosed = addMonth(today.slice(0, 7), -1);
  const histFrom = inp.settings.books_start && inp.settings.books_start > `${addMonth(lastClosed, -35)}-01` ? inp.settings.books_start : `${addMonth(lastClosed, -35)}-01`;
  const hist = computeFinance(inp, histFrom, monthEnd(lastClosed));
  const closed = (hist.monthly as Array<{ m: string; sales: number; net: number }>).map(m => ({ m: String(m.m), sales: Number(m.sales), net: Number(m.net) })).filter(m => m.sales !== 0 || m.net !== 0);
  const learned = learnLift(closed), own = await read<Partial<Lift>>(LIFT, {});
  const lift = Object.fromEntries((Object.keys(SEASONS) as Season[]).map(s => [s, learned[s] ?? own[s] ?? 0])) as Lift;
  const gm = (hist.plan.gm || inp.settings.target_gross_margin) / 100, opex = hist.plan.monthly_fixed;
  const proposal = proposeGoal(closed, GROWTH);
  const saved = (await read<Saved>(GOALS, {}))[months[0]] ?? null;
  const all = goalOpexBy(inp), by = all && months.some(m => all[m] !== undefined) ? Object.fromEntries(months.filter(m => all[m] !== undefined).map(m => [m, all[m]])) : null;
  // the proposal is split with the same rounded margin (0.1 point) and expenses (whole riyals) the screen shows and the preview and save use
  const plan = saved ? effective(saved, by) : splitGoal(proposal.total, months, Math.round(gm * 1000) / 10 / 100, Math.round(opex), lift, by);
  const progressFrom = `${months[0]}-01`;
  const actual = progressFrom <= today ? (computeFinance(inp, progressFrom, today).monthly as Array<{ m: string; sales: number; net: number }>).map(m => ({ m: String(m.m), sales: Number(m.sales), net: Number(m.net) })) : [];
  // the coming seasons, with the sales the plan expects in their months
  const seasons = nextSeasons(today, 150).map(s => {
    const ms = plan.split.filter(p => p.m >= s.start.slice(0, 7) && p.m <= s.end.slice(0, 7));
    return { ...s, days_away: Math.round((Date.parse(s.start) - Date.parse(today)) / 864e5), sales: Math.round(ms.reduce((t, p) => t + (p.sales ?? 0), 0)), cogs: Math.round(ms.reduce((t, p) => t + (p.sales ?? 0), 0) * (1 - plan.gm)) };
  });
  return {
    today, months, fy, saved: !!saved, plan, proposal: { ...proposal, growth: GROWTH * 100 },
    gm: Math.round(gm * 1000) / 10, opex: Math.round(opex), opex_by: by, history: closed.length,
    lift: (Object.keys(SEASONS) as Season[]).map(s => ({ season: s, label: SEASONS[s], value: lift[s], learned: learned[s] !== null })),
    progress: goalProgress(plan, actual, today), seasons,
    years: [cur[0], addMonth(cur[11], 1)],
  };
}
export type GoalData = Awaited<ReturnType<typeof loadGoal>>;

/**
 * Save the goal for the year starting `from` (total in riyals, a finite number ≥ 0 — the route refuses anything else), split by
 * the seasons as they stand now (`d`: the goal screen for that year), with the owner's estimates for the seasons the history can't
 * tell. The goal and the estimates are written together in one transaction, after a strict read: a failed read or corrupt JSON
 * throws and nothing is written.
 */
export async function saveGoal(from: string, total: number, own: Partial<Lift>, d: Pick<GoalData, "months" | "gm" | "opex" | "lift">, today: string) {
  if (!Number.isFinite(total) || total < 0) throw new RangeError("goal total must be a finite number ≥ 0");
  const clean: Partial<Lift> = {};
  for (const s of Object.keys(SEASONS) as Season[]) { const v = own[s]; if (typeof v === "number" && Number.isFinite(v)) clean[s] = Math.max(-0.5, Math.min(2, v)); }
  const lift = Object.fromEntries(d.lift.map(l => [l.season, l.learned ? l.value : clean[l.season] ?? l.value])) as Lift;
  const plan = { ...splitGoal(total, d.months, d.gm / 100, d.opex, lift), saved_at: today };
  await withSettings(async tx => {
    const ownSaved = await tx.read<Partial<Lift>>(LIFT, {}), saved = await tx.read<Saved>(GOALS, {});
    await tx.write(LIFT, { ...ownSaved, ...clean });
    await tx.write(GOALS, { ...saved, [from]: plan });
  });
}
/** Remove the goal of the year starting `from`. The season estimates are left as they are. */
export async function removeGoal(from: string) {
  await withSettings(async tx => { const saved = { ...(await tx.read<Saved>(GOALS, {})) }; delete saved[from]; await tx.write(GOALS, saved); });
}

/**
 * Each season's lift as the rest of the app uses it: the saved goal's that covers this month, else learned from the months
 * given (the company's own), else the owner's estimate, else 0.
 */
export async function seasonLift(today: string, months: Array<{ m: string; sales: number }>): Promise<Lift> {
  const cur = today.slice(0, 7), saved = await read<Saved>(GOALS, {});
  const g = Object.values(saved).find(x => x.split?.some(s => s.m === cur));
  if (g?.lift) return g.lift;
  const learned = learnLift(months), own = await read<Partial<Lift>>(LIFT, {});
  return Object.fromEntries((Object.keys(SEASONS) as Season[]).map(s => [s, learned[s] ?? own[s] ?? 0])) as Lift;
}
