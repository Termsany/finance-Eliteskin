import { computeFinance, loadInput, riyadhToday } from "@/lib/finance";
import { basisRange, loadCashBasis } from "@/lib/cash-basis";
import { savedRun } from "@/lib/forecast";
import { addMonths, monthEnd, monthLabel, prevMonth, r2 } from "@/lib/fmt";
import { collectionPlan } from "@/lib/collections";
import { loadRealProfit } from "@/lib/profitability-data";
import { loadGoal } from "@/lib/goal-data";
import { fiscalMonths } from "@/lib/goal";
import { finSettings } from "@/lib/fin-settings";
import { loadSupply } from "@/lib/supply-data";
import { loadDeals } from "@/lib/deals-data";
import { computeCommissions } from "@/lib/commission-data";
import { getSetting } from "@/lib/settings";
import { updateSettingJson } from "@/lib/settings-tx";
import { bestAndWorst, change, goalFor, overdueAges } from "@/lib/partners-report";

/** The owner's note for each month's report: month → text. */
const NOTES = "partners_notes";
export async function readNotes(): Promise<Record<string, string>> {
  const raw = await getSetting(NOTES);   // a failed read is not "nothing saved"
  try { const j = JSON.parse(raw || "{}"); return j && typeof j === "object" ? j : {}; } catch { return {}; }
}
export async function saveNote(m: string, text: string) {
  const t = text.trim().slice(0, 3000);
  await updateSettingJson<Record<string, string>>(NOTES, cur => {
    const all = cur && typeof cur === "object" && !Array.isArray(cur) ? { ...cur } : {};
    if (t) all[m] = t; else delete all[m];
    for (const k of Object.keys(all).sort().slice(0, -36)) delete all[k];   // three years of notes
    return all;
  });
}

/**
 * Everything the partners' report prints for month `m`. The month's figures are the month's (to today when it is the current
 * one); cash, stock, the purchase plan and the open invoices are as they stand today.
 */
export async function loadPartnersReport(m: string) {
  const today = riyadhToday(), cur = today.slice(0, 7);
  const end = m === cur ? today : monthEnd(m), pm = prevMonth(m), ly = addMonths(m, -12);
  const inp = await loadInput(today), fy = Number((await finSettings())?.fiscal_year_start) || 1;
  const fin = computeFinance(inp, `${m}-01`, end), prev = computeFinance(inp, `${pm}-01`, monthEnd(pm)), last = computeFinance(inp, `${ly}-01`, monthEnd(ly));
  const trend = computeFinance(inp, `${addMonths(m, -5)}-01`, end).monthly as Array<{ m: string; sales: number; net: number }>;
  const basis = computeFinance(inp, ...basisRange(today));
  const cash = await loadCashBasis({ inp, fin: basis });
  const [real, goal, supply, comm, notes] = await Promise.all([
    loadRealProfit(inp, fin).catch(() => null),
    loadGoal(inp, today, fiscalMonths(`${m}-01`, fy)[0]).catch(() => null),
    loadDeals(today).then(deals => loadSupply({ inp, fin: basis, cash, deals })).catch(() => null),
    computeCommissions(inp, [m]).catch(() => null),
    readNotes(),
  ]);
  const K = fin.kpi, P = prev.kpi, L = last.kpi;
  const run = savedRun(cash.basis, cash.saved, cash.actual);
  const cp = collectionPlan(basis.ar.open, cur, today);
  // stock at cost today, months it covers at the last three closed months' cost of sales, and what has not sold in 60 days
  const closed = (basis.monthly as Array<{ m: string; cogs: number }>).filter(x => String(x.m) < cur).slice(-3);
  const cogsAvg = closed.length ? closed.reduce((t, x) => t + x.cogs, 0) / closed.length : 0;
  const stock = r2(basis.pricing.reduce((t, p) => t + Math.max(0, p.stock_value || 0), 0));
  const dead = (supply?.order.lines || []).filter(l => l.move === "dead");
  const deadValue = r2(dead.reduce((t, l) => t + Math.max(0, basis.pricing.find(p => p.key === l.key)?.stock_value || 0), 0));
  const period = comm?.periods.find(p => p.months.includes(m)) || null;
  const metric = (now: number, before: number, year: number) => ({ now: r2(now), prev: r2(before), d_prev: change(now, before), year: year ? r2(year) : null, d_year: year ? change(now, year) : null });
  return {
    m, label: monthLabel(m), prev_label: monthLabel(pm), year_label: monthLabel(ly), end, partial: end !== monthEnd(m), today,
    kpi: {
      sales: metric(K.sales, P.sales, L.sales), net: metric(K.net, P.net, L.sales ? L.net : 0),
      real: real ? r2(real.clients.total.profit) : null, gross_margin: K.gross_margin,
      cash: cash.balance.total,
    },
    pnl: [
      ["صافي المبيعات", K.sales, P.sales, false], ["تكلفة البضاعة المباعة", K.cogs, P.cogs, true], ["مجمل الربح", K.gross, P.gross, false],
      ["المصروفات التشغيلية", K.opex, P.opex, true], ["إيرادات أخرى", K.other_income, P.other_income, false], ["صافي الربح", K.net, P.net, false],
    ].map(([label, now, before, inverse]) => ({ label: label as string, now: r2(now as number), before: r2(before as number), d: change(now as number, before as number), inverse: inverse as boolean })),
    trend: trend.map(x => ({ m: String(x.m), label: monthLabel(String(x.m)), sales: Math.round(x.sales), net: Math.round(x.net) })),
    goal: goal ? goalFor(m, goal.progress.rows, goal.plan.total) : null,
    cash: {
      balance: cash.balance.total, floor: run.floor,
      lowest: run.run.lowest ? { label: run.run.lowest.label, balance: r2(run.run.lowest.balance) } : null,
      below: (() => { const b = run.run.below(run.floor); return b ? { label: b.label, balance: r2(b.balance) } : null; })(),
      buying: supply ? supply.plan.slice(0, 3).map(p => ({ label: monthLabel(p.m), total: p.total })) : [],
      season: supply?.season && supply.season.total > 0 ? supply.season : null,
    },
    customers: {
      ar: r2(basis.ar.total), ages: overdueAges(basis.ar.open), collected: r2(K.collected),
      required: m === cur ? r2(cp.totals.required) : null,
      late: cp.groups.filter(g => g.overdue > 0).sort((a, b) => b.overdue - a.overdue).slice(0, 3).map(g => ({ party: g.party, overdue: r2(g.overdue), oldest: g.oldest })),
    },
    real: real ? { clients: bestAndWorst(real.clients), products: bestAndWorst(real.products),
      reps: real.reps.rows.map(r => ({ name: r.name, net: r2(r.net), profit: r2(r.profit), margin: r.margin })) } : null,
    commissions: period ? { months: period.months.length, state: period.state, total: period.commission,
      rows: period.rows.map(r => ({ rep: r.rep, target: r.target, sales: r.sales, pct: r.pct, commission: r.commission })) } : null,
    stock: { value: stock, cover: cogsAvg > 0 && stock > 0 ? Math.round(stock / cogsAvg * 10) / 10 : null, dead: dead.length, dead_value: deadValue },
    note: notes[m] || "",
  };
}
export type PartnersReport = Awaited<ReturnType<typeof loadPartnersReport>>;
