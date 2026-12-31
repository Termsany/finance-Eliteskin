import { query } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/settings";
import { updateSettingJson } from "@/lib/settings-tx";
import { computeFinance, loadInput, riyadhToday } from "@/lib/finance";
import { basisRange, loadCashBasis } from "@/lib/cash-basis";
import { savedRun, vatDue } from "@/lib/forecast";
import { collectionPlan, receivedIn } from "@/lib/collections";
import { computeBudget } from "@/lib/budget";
import { budgetToday } from "@/lib/opex-budget-data";
import { loadDeals } from "@/lib/deals-data";
import { dealAlertDue, dealAlerts } from "@/lib/deals";
import { loadSupply } from "@/lib/supply-data";
import { loadInsights } from "@/lib/samples-data";
import { addDays, addMonths, monthEnd, monthLabel, r2 } from "@/lib/fmt";
import { loadRealProfit } from "@/lib/profitability-data";
import { loadSalesFocus } from "@/lib/sales-focus-data";
import { promiseRows } from "@/lib/promises";
import { readPromises } from "@/lib/promises-data";
import { monthBreaches } from "@/lib/discounts-data";
import { productOwners } from "@/lib/commission-data";
import { computeCommissions, refreshRates } from "@/lib/commission-data";
import { loadCoverage, loadOverview } from "@/lib/overview-data";
import { briefingText, buildActions, cashVerdict, collectionMeter, health, hideAction, visibleActions, type Hidden, type Level } from "@/lib/today";


async function readHidden(): Promise<Hidden> {
  const raw = await getSetting("today_hidden");   // a failed read is not "nothing saved"
  try { const j = JSON.parse(raw || "{}"); return j && typeof j === "object" ? j as Hidden : {}; } catch { return {}; }
}
/** «غداً» / «تم» / restore on one action of today's list; `id` null restores everything. */
export async function setHidden(id: string | null, mode: "snooze" | "done" | "restore") {
  const today = riyadhToday();
  // «restore everything» replaces the list outright (also clears a corrupt one); a single action is a locked read-modify-write
  if (id === null) { await setSetting("today_hidden", "{}"); return; }
  await updateSettingJson<Hidden>("today_hidden", cur => hideAction(cur && typeof cur === "object" ? cur : {}, id, mode, today));
}

/** The samples page's own figures and alerts, without holding the summary up when «الميدان» is slow to answer. */
async function sampleInsights(month: string) {
  const slow = new Promise<null>(res => setTimeout(() => res(null), 4000));
  return Promise.race([loadInsights(month).catch(() => null), slow]);
}

/**
 * The daily summary: where the money is today, whether the month is on track, and what needs the owner — all read from the engines
 * of the other pages (cash balance and forecast, collection plan, budget, the month's order, agreements, samples, VAT).
 * The morning report is the text of this same picture.
 */
export async function loadToday() {
  const today = riyadhToday(), cur = today.slice(0, 7);
  const inp = await loadInput(today);
  const fin = computeFinance(inp, ...basisRange(today)), mon = computeFinance(inp, `${cur}-01`, today);
  const [cash, deals, hidden, sync] = await Promise.all([
    loadCashBasis({ inp, fin }),
    loadDeals(today),
    readHidden(),
    query<{ ok: boolean | null; message: string | null; skipped: number }>("SELECT ok, message, skipped FROM daftra_sync WHERE id=1").then(r => r.rows[0]).catch(() => undefined),
  ]);
  const last90 = computeFinance(inp, addDays(today, -89), today);
  const [supply, insights, real, focus, promises, owners, comm, , coverage] = await Promise.all([loadSupply({ inp, fin, cash, deals }), sampleInsights(cur), loadRealProfit(inp, last90).catch(() => null),
    loadSalesFocus({ inp }).catch(() => null), readPromises().then(l => promiseRows(l, inp.payments, today)).catch(() => null),
    productOwners(),
    computeCommissions(inp, [addMonths(cur, -1), cur]).catch(() => null), refreshRates(inp).catch(() => null), loadCoverage()]);
  const samples: Array<{ level: Level; title: string }> = (insights?.alerts || []).map(a => ({ level: a.level, title: a.title }));
  const opexBudget = await budgetToday(today).catch(() => undefined);
  // what could not be read is named on the page: a section left out must not read as "nothing to do"
  const missing = ([["العينات", insights], ["الربح الحقيقي", real], ["متابعة العملاء", focus], ["وعود السداد", promises], ["العمولات", comm], ["الموازنة", opexBudget === undefined ? null : true]] as const)
    .filter(([, v]) => v === null).map(([l]) => l as string);
  // the agreements' alerts come once every 15 days (for the whole of that day), not every day
  const dealsLast = await getSetting("deals_alert_last").catch(() => null), dealList = dealAlerts(deals, today);
  const dealsShown = dealList.length && dealAlertDue(dealsLast, today) ? dealList : [];
  if (dealsShown.length && dealsLast !== today) await setSetting("deals_alert_last", today).catch(() => {});

  // ── where the money is today
  const run = savedRun(cash.basis, cash.saved, cash.actual), below = cash.balance.total === null ? null : run.run.below(run.floor);
  const shown = run.run.shown, verdict = cashVerdict({ balance: cash.balance.total, below: below ? { label: below.label, this_month: below.m === cur } : null,
    last_label: shown[shown.length - 1].label, lowest: run.run.lowest ? { label: run.run.lowest.label, balance: run.run.lowest.balance } : null });
  const week = addDays(today, 7), apWeek = fin.ap.open.filter(o => o.due <= week);
  const offsets = r2(Object.values(cash.basis.offsets).reduce((s, v) => s + v, 0));
  const stock = r2(fin.pricing.reduce((s, p) => s + Math.max(0, p.stock_value || 0), 0));
  const closed = (fin.monthly as Array<{ m: string; sales: number; cogs: number; net: number }>).filter(m => String(m.m) < cur);
  const cogs3 = closed.slice(-3), cogsAvg = cogs3.length ? cogs3.reduce((s, m) => s + m.cogs, 0) / cogs3.length : 0;
  const cp = collectionPlan(fin.ar.open, cur, today);

  // ── is the month on track
  const budget = computeBudget({ today, monthSales: mon.kpi.sales, monthNet: mon.kpi.net, grossMarginPct: mon.plan.gm || null, fixedMonthly: mon.plan.monthly_fixed,
    monthOpex: mon.kpi.opex, salesTarget: cash.targets.sales, profitTarget: cash.targets.profit });
  const collect = collectionMeter({ done: receivedIn(inp.payments, `${cur}-01`, today), required: cp.totals.required, overdue: cp.totals.overdue,
    yesterday: receivedIn(inp.payments, addDays(today, -1), addDays(today, -1)), due_today: r2(fin.ar.open.filter(o => o.due === today).reduce((s, o) => s + o.unpaid, 0)) });

  // ── today's list
  const pending = !supply.approved && supply.order.count > 0 && Number(today.slice(8, 10)) <= 10;
  const vatNow = Object.entries(cash.basis.vat_open).filter(([m]) => vatDue(m, cash.basis.vat_filing) === cur).reduce((s, [, v]) => s + v, 0);
  const next = addMonths(cur, 1), vatNext = Object.entries(cash.basis.vat_open).filter(([m]) => vatDue(m, cash.basis.vat_filing) === next).reduce((s, [, v]) => s + v, 0);
  const all = buildActions({
    today, month_label: supply.label,
    overdue: cp.groups.filter(g => g.overdue > 0).map(g => ({ key: g.key, party: g.party, overdue: g.overdue, oldest: g.oldest })),
    ap_week: apWeek.map(o => ({ party: o.party, unpaid: o.unpaid, late: o.due < today })),
    order: pending ? { total: supply.order.total, count: supply.order.count, cash_ok: supply.cash?.ok ?? null, pay_month: supply.cash?.month ?? null } : null,
    cash_below: below ? { label: below.label, balance: below.balance, floor: run.floor, months_away: shown.findIndex(r => r.m === below.m) } : null,
    below_cost: { lines: mon.price_guard.below_cost, loss: mon.price_guard.real_loss },
    deals: dealsShown,
    samples,
    vat: vatNow > 0 ? { amount: r2(vatNow), label: monthLabel(cur), this_month: true } : vatNext > 0 ? { amount: r2(vatNext), label: monthLabel(next), this_month: false } : null,
    sync_error: sync?.ok === false ? sync.message || "" : null,
    sync_skipped: sync?.ok === false ? 0 : sync?.skipped || 0,
    cost_coverage: fin.kpi.cost_coverage,
    goal: cash.targets.profit === null ? { missing: true, target: 0, expected: 0, actual: 0, day: 0 }
      : { missing: false, target: cash.targets.profit, expected: budget.profit.expected_by_now ?? 0, actual: mon.kpi.net, day: budget.day },
    season: supply.season,
    short: supply.short,
    losing: real ? (() => {
      const c = real.clients.rows.filter(r => r.level === "loss"), p = real.products.rows.filter(r => r.level === "loss");
      return { clients: c.length, products: p.length, loss: r2(-(c.length ? c : p).reduce((t, r) => t + r.profit, 0)), names: [...c, ...p].map(r => r.name) };
    })() : null,
    lapsed: focus ? focus.customers.filter(c => c.kind === "lapsed").map(c => ({ name: c.name, monthly: c.value, last_order: c.last_order })) : null,
    discounts: (() => { try { return monthBreaches(inp, mon, owners); } catch { return null; } })(),
    promises: promises && {
      due: promises.filter(p => p.state === "due").map(p => ({ party: p.party, left: p.left })),
      broken: promises.filter(p => (p.state === "broken" || p.state === "partial") && p.date >= addDays(today, -30)).map(p => ({ party: p.party, left: p.left, date: p.date })),
    },
    opex_budget: opexBudget ?? null,
    commission: comm && comm.settings.tiers.length ? (() => {
      const now = comm.periods.find(p => p.state === "current"), done = comm.periods.find(p => p.state === "closed");
      const end = now ? monthEnd(now.months[now.months.length - 1]) : today, left = Math.round((Date.parse(end) - Date.parse(today)) / 864e5) + 1;
      // close: within 15% of the period's target from the next tier, in its last ten days
      const near = now && left <= 10 ? now.rows.filter(r => r.next && r.next.need > 0 && r.next.need <= r.target * 0.15).map(r => ({ rep: r.rep, need: r.next!.need, rate: r.next!.rate })) : [];
      // the last closed period's commissions, in the first ten days after it ends
      const due = done && done.months[done.months.length - 1] === addMonths(cur, -1) && Number(today.slice(8, 10)) <= 10
        ? { key: done.key, label: done.months.length === 1 ? monthLabel(done.months[0]) : `${monthLabel(done.months[0])} – ${monthLabel(done.months[2])}`, amount: done.commission, reps: done.rows.filter(r => r.commission > 0).length } : null;
      return { period: now?.key ?? cur, days_left: left, near, due };
    })() : null,
  });
  const actions = visibleActions(all, hidden, today);

  const money = {
    cash: { total: cash.balance.total, source: cash.balance.source, floor: run.floor, ok: verdict.ok, verdict: verdict.text,
      bank: cash.balance.bank, treasury: cash.balance.treasury,
      // the forecast month-end balances (this month first) — the cash card's line and detail
      // `in` and `out` are what the forecast expects to enter and leave in that month, so today's balance + in − out = its month-end
      ahead: shown.slice(0, 4).map(r => ({ label: r.label, balance: r2(r.balance), in: r2(r.collections + r.inject), out: r2(r.collections + r.inject - r.net) })) },
    ar: { total: r2(fin.ar.total), overdue: r2(cp.totals.overdue), overdue_parties: cp.totals.overdue_parties,
      buckets: Object.fromEntries(Object.entries(fin.ar.buckets).map(([k, v]) => [k, r2(v as number)])) as Record<string, number> },
    ap: { total: r2(fin.ap.total), offsets, week: r2(apWeek.reduce((s, o) => s + o.unpaid, 0)),
      overdue: r2(fin.ap.open.filter(o => o.due < today).reduce((s, o) => s + o.unpaid, 0)),
      month: r2(fin.ap.open.filter(o => o.due > week && o.due <= addDays(today, 30)).reduce((s, o) => s + o.unpaid, 0)) },
    stock: { value: stock, cover: cogsAvg > 0 && stock > 0 ? Math.round(stock / cogsAvg * 10) / 10 : null, cogs_avg: r2(cogsAvg),
      order: { label: supply.label, total: supply.approved ? supply.approved.total : supply.order.total, count: supply.approved ? supply.approved.lines.length : supply.order.count, approved: !!supply.approved } },
  };
  const month = { label: supply.label, sales: mon.kpi.sales, net: mon.kpi.net, targets: cash.targets };
  // «نظرة على الشركة»: a failure here leaves the rest of the summary standing
  const overview = await loadOverview({ inp, fin, mon, insights, coverage, lapsed: focus ? focus.counts.lapsed : null, budget: opexBudget?.now ?? null,
    sales: { actual: mon.kpi.sales, target: budget.sales.target, expected: budget.sales.expected_by_now, day: budget.day, days: budget.days } })
    .catch(e => { console.error("overview error:", e); return null; });
  if (!overview) missing.push("نظرة الشهر");
  return {
    overview, missing, today, money, month, budget, collect, actions,
    health: health(fin.monthly as Array<{ m: string; sales: number; net: number }>, today, fin.plan.break_even_sales),
    chart: [...closed.slice(-5), ...(fin.monthly as Array<{ m: string; sales: number; cogs: number; net: number }>).filter(m => String(m.m) === cur)].map(m => ({ m: String(m.m), sales: Math.round(m.sales), net: Math.round(m.net) })),
    briefing: briefingText({ today, cash: { total: money.cash.total, verdict: verdict.text }, ar: money.ar, ap: money.ap, collect,
      month: { sales: mon.kpi.sales, net: mon.kpi.net, sales_target: cash.targets.sales }, actions: actions.list }),
  };
}
export type TodayData = Awaited<ReturnType<typeof loadToday>>;
