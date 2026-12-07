import { query } from "@/lib/db";
import type { Input, computeFinance } from "@/lib/finance";
import { realProfit, type PDeal, type PPayment, type PPromo, type PSample, type PSampleShare } from "@/lib/profitability";

type Fin = ReturnType<typeof computeFinance>;
const none = <T,>() => ({ rows: [] as T[] });

/** «الربح الحقيقي» for the period of `fin`: the invoice lines from computeFinance, and the costs the app records beside Daftra. */
export async function loadRealProfit(inp: Input, fin: Fin) {
  const { from, to } = fin.period;
  const [pays, handed, outside, shares, deals, promo, owners, rate] = await Promise.all([
    query<PPayment>("SELECT invoice_id::float8 invoice_id, pay_date::text date, amount::float8 FROM daftra_invoice_payments WHERE pay_date IS NOT NULL").catch(() => none<PPayment>()),
    query<{ product_id: number; cost: number }>("SELECT product_id::float8 product_id, sum(cost)::float8 cost FROM sample_handovers WHERE on_date BETWEEN $1 AND $2 AND product_id IS NOT NULL GROUP BY 1", [from, to]).catch(() => none<{ product_id: number; cost: number }>()),
    query<PSample>("SELECT product_id::float8 product_id, (quantity * unit_cost)::float8 cost, client_id::float8 client_id FROM sample_outside WHERE sample_date BETWEEN $1 AND $2", [from, to]).catch(() => none<PSample>()),
    query<PSampleShare>(`SELECT m.product_id::float8 product_id, f.client_id::float8 client_id, sum(f.quantity)::float8 units
      FROM field_samples f JOIN sample_product_map m ON m.crm_product_id = f.crm_product_id
      WHERE f.client_id IS NOT NULL AND m.product_id IS NOT NULL AND f.sample_date BETWEEN $1 AND $2 GROUP BY 1, 2`, [from, to]).catch(() => none<PSampleShare>()),
    query<{ client_ids: string[]; start: string; months: number; cost: number }>(`SELECT client_ids, start_date::text start, months,
      (incentive_cost + CASE WHEN reward_paid THEN reward_value ELSE 0 END)::float8 cost FROM clinic_deals WHERE status <> 'cancelled'`).catch(() => none<{ client_ids: string[]; start: string; months: number; cost: number }>()),
    query<PPromo>("SELECT r.name rep, sum(p.amount)::float8 amount FROM promo_expenses p JOIN reps r ON r.id = p.rep_id WHERE p.expense_date BETWEEN $1 AND $2 GROUP BY 1", [from, to]).catch(() => none<PPromo>()),
    // the product's rep in «الميدان»; else the rep set for the product in this app
    query<{ product_id: number; rep: string }>(`SELECT DISTINCT ON (product_id) product_id::float8 product_id, rep FROM (
        SELECT m.product_id, o.rep_name rep, 0 pri FROM field_product_owners o JOIN sample_product_map m ON m.crm_product_id = o.crm_product_id WHERE m.product_id IS NOT NULL
        UNION ALL SELECT product_id, name, 1 FROM reps WHERE product_id IS NOT NULL AND active) x ORDER BY product_id, pri`).catch(() => none<{ product_id: number; rep: string }>()),
    query<{ pct: number }>("SELECT money_cost_pct::float8 pct FROM fin_settings WHERE id=1").catch(() => none<{ pct: number }>()),
  ]);
  const comm: Record<string, number> = {};
  for (const [k, p] of Object.entries(inp.settings.prefs || {})) if (p?.comm) comm[k] = p.comm;
  return realProfit({
    from, to, today: inp.today, lines: fin.profit_lines,
    invoices: inp.sales.map(d => ({ id: d.id, date: d.date, due_days: d.due_days || 0, owed: Math.max(0, d.total - d.refund), unpaid: d.unpaid })),
    payments: pays.rows,
    samples: [...handed.rows.map(h => ({ product_id: h.product_id, cost: h.cost, client_id: null })), ...outside.rows],
    sample_shares: shares.rows,
    deals: deals.rows.map<PDeal>(d => ({ client_ids: (d.client_ids || []).map(Number), start: d.start, months: d.months, cost: d.cost })),
    promo: promo.rows,
    owners: Object.fromEntries(owners.rows.map(o => [`p${o.product_id}`, o.rep])),
    names: Object.fromEntries(inp.products.map(p => [`p${p.id}`, p.name])),
    comm,
    money_pct: rate.rows[0]?.pct ?? 10,
    opex_pct: fin.kpi.sales > 0 ? fin.kpi.opex / fin.kpi.sales * 100 : 0,
  });
}
