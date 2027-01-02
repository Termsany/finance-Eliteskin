/**
 * The figures of «Status»: this fiscal year from the same computeFinance the «الأرباح» section reads (Daftra, read-only), the targets
 * the owner wrote here (app setting `status_plan`, by the year's first month), the product targets of «الميدان» and the approved
 * budget of «الموازنة» where he wrote none, and the saved profit goal.
 */
import { query } from "@/lib/db";
import { computeFinance, loadInput } from "@/lib/finance";
import { finSettings } from "@/lib/fin-settings";
import { fiscalMonths } from "@/lib/goal";
import { loadGoal } from "@/lib/goal-data";
import { headText, loadCatOf } from "@/lib/fin-tree";
import { readStore } from "@/lib/opex-budget-data";
import { budgetOf, yearLabel } from "@/lib/opex-budget";
import { readJsonSetting, updateJsonSetting } from "@/lib/json-setting";
import { syncRunning } from "@/lib/daftra";
import { addDays, addMonths, monthLabel, r2, riyadhToday } from "@/lib/fmt";
import { cashBalance } from "@/lib/cash-balance";
import { basisRange, loadCashBasis } from "@/lib/cash-basis";
import { savedRun } from "@/lib/forecast";
import { shapeDues, type DuesIn } from "@/lib/dues";
import { type AppExpense } from "@/lib/app-expenses";
import { onPayroll, paidDays } from "@/lib/payroll";
import { monthView } from "@/lib/payroll-data";
import { BUDGET_KEYS, checkPlan, emptyPlan, shapeStatus, type StatusData, type StatusPlan } from "@/lib/status-core";

const KEY = "status_plan";
type Saved = Record<string, unknown>;

/** A month's wages: its slips when it was opened, else the staff list at each one's wage and days; null when no staff are recorded. */
async function wagesOf(m: string): Promise<DuesIn["wages"][string]> {
  const v = await monthView(m);
  if (v.slips.length) return { amount: v.totals.net_salary, n: v.slips.length, slips: true };
  const on = v.staff.filter(e => onPayroll(e, m) && e.salary > 0);
  return on.length ? { amount: r2(on.reduce((s, e) => s + e.salary * paidDays(e, m) / 30, 0)), n: on.length, slips: false } : null;
}

export async function loadStatus(): Promise<StatusData> {
  const today = riyadhToday();
  const now = today.slice(0, 7), next = addMonths(now, 1);
  const [app, paidSup, wNow, wNext, inp, st, saved, store, catOf, sync, targets, products] = await Promise.all([
    query<AppExpense>(`SELECT id, name, cat, amount::float8, type, start, "end", stop, date::text, note FROM app_expenses ORDER BY amount DESC`),
    // as in the supplier's statement: payments Daftra completed, a credit note used as payment left out
    query<DuesIn["paid"][number]>(`SELECT d.supplier_name party, d.supplier_id::float8 party_id, p.amount::float8 * COALESCE(d.fx_rate, 1)::float8 amount, (d.invoice_date + d.due_days)::text due
      FROM daftra_purchase_payments p JOIN daftra_purchases d ON d.id = p.purchase_id WHERE (d.fx_rate IS NOT NULL OR d.currency IN ('', 'SAR')) AND p.status IN ('1', '') AND p.method !~* 'credit' AND to_char(COALESCE(p.pay_date, d.invoice_date), 'YYYY-MM') = $1`, [now]),
    wagesOf(now), wagesOf(next), loadInput(today), finSettings(), readJsonSetting<Saved>(KEY, {}), readStore(), loadCatOf(),
    query<{ finished_at: Date | string | null; ok: boolean | null }>("SELECT finished_at, ok FROM daftra_sync WHERE id=1"),
    query<{ month: string; id: string | null; name: string; target: number }>("SELECT t.month, COALESCE(t.daftra_product_id, m.product_id)::text id, t.product_name name, t.target::float8 target FROM field_targets t LEFT JOIN sample_product_map m ON m.crm_product_id = t.crm_product_id WHERE t.target > 0"),
    query<{ id: string; name: string }>("SELECT id::text, name FROM daftra_products WHERE active ORDER BY name")]);
  const months = fiscalMonths(today, Number(st?.fiscal_year_start) || 1), start = `${months[0]}-01`, booksStart = inp.settings.books_start || null;
  const mine = checkPlan(saved[months[0]]), plan = mine.ok ? mine.plan : emptyPlan();
  const fin = !booksStart || booksStart <= today ? computeFinance(inp, start, today) : null;
  const from30 = addDays(today, -29), recent = !booksStart || booksStart <= today ? computeFinance(inp, from30, today) : null;
  const goal = await loadGoal(inp, today, months[0]).catch(() => null), cur = today.slice(0, 7);
  // the balance and the safe limit «الملخص» shows; the limit alone may fail, the balance is then read by itself
  const wide = computeFinance(inp, ...basisRange(today));
  const money = await loadCashBasis({ inp, fin: wide }).then(c => ({ b: c.balance, floor: savedRun(c.basis, c.saved, c.actual).floor as number | null })).catch(async e => { console.error("status: safe limit", e); return { b: await cashBalance(), floor: null }; });
  const approved: StatusData["approved"] = {};
  for (const k of BUDGET_KEYS) { const t = r2(months.reduce((s, m) => s + (budgetOf(store, {}, m).b[k] ?? 0), 0)); if (t > 0) approved[k] = t; }
  // an invoice stands under the product that sold most in it
  const top = new Map<number, { key: string; item: string; net: number }>();
  for (const l of recent?.profit_lines ?? []) { if (l.inv === null || l.net <= 0) continue; const t = top.get(l.inv); if (!t || l.net > t.net) top.set(l.inv, { key: l.key, item: l.item, net: l.net }); }
  const names = new Map(products.rows.map(p => [`p${p.id}`, p.name])); for (const l of fin?.profit_lines ?? []) if (!names.has(l.key)) names.set(l.key, l.item);
  const dues = shapeDues({ today, booksStart, app: app.rows.map(e => ({ ...e, id: Number(e.id) })), paid: paidSup.rows, wages: { [now]: wNow, [next]: wNext }, open: wide.ap.open,
    spent: wide.entries.filter(e => e.treatment === "opex" && !((e as { parts?: number }).parts! > 1)).map(e => { const h = headText(e); return { date: e.date, amount: e.amount, account: e.account, cat: catOf(e.account_id ?? null, h.text) }; }) });
  const s = sync.rows[0];
  return shapeStatus({ dues, bank: { v: money.b.bank, floor: money.floor === null ? null : r2(money.floor), typed: money.b.source === "manual" ? money.b.as_of || today : null, part: !!money.b.missing?.length }, today, months, plan, saved: mine.ok, label: yearLabel(months), month: monthLabel(cur),
    sync: { at: s?.finished_at ? new Date(s.finished_at).toISOString() : null, ok: s?.ok ?? null, running: syncRunning() },
    monthly: (fin?.monthly ?? []).map(m => ({ m: String(m.m), sales: m.sales, cogs: m.cogs, opex: m.opex, other: m.other, net: m.net })),
    sold: fin?.profit_lines.map(l => ({ date: l.date, key: l.key, item: names.get(l.key) || l.item, net: l.net, cogs: l.cogs })) ?? [],
    spent: (fin?.entries ?? []).filter(e => e.treatment === "opex").map(e => ({ date: e.date, amount: e.amount, cat: catOf(e.account_id ?? null, headText(e).text) })),
    goal: goal?.saved ? { total: goal.plan.total, month: goal.plan.split.find(x => x.m === cur)?.profit ?? 0 } : null,
    products: [...names].map(([key, name]) => ({ key, name: name || "منتج بلا اسم" })), approved,
    crm: targets.rows.map(t => ({ key: t.id ? `p${t.id}` : `n${t.name}`, name: (t.id && names.get(`p${t.id}`)) || t.name, m: t.month, target: t.target })),
    invoices: (recent?.sales ?? []).map(i => ({ id: i.id, date: i.date, net: i.net, key: top.get(i.id)?.key ?? "", item: top.get(i.id)?.item ?? "" })) });
}

/** Save the targets of the fiscal year starting `first` (already checked); the other years stay as they are. */
export const saveStatusPlan = (first: string, plan: StatusPlan) => updateJsonSetting<Saved>(KEY, {}, cur => ({ ...cur, [first]: plan }));
/** Only the current fiscal year can be written. */
export async function currentYear() { const st = await finSettings(); return fiscalMonths(riyadhToday(), Number(st?.fiscal_year_start) || 1)[0]; }
