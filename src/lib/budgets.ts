import { UserError } from "@/lib/request-ids";
import { pool, query } from "@/lib/db";
import { finSettings } from "@/lib/fin-settings";
import { prevMonth, r2, r3 } from "@/lib/fmt";
import { riyadhToday } from "@/lib/riyadh-day";

/**
 * Monthly sample and promotion budgets per product.
 * Budget for month M = the product's sales in M−1 × the owner's percentage (per product, else the general one in settings):
 * samples in units (units sold × sample %), promotion in riyals (net sales × promotion %).
 * Figures are worked out automatically after each Daftra sync and follow late invoices until the 7th of M, then stay fixed.
 * A figure the owner sets by hand always wins and is never recomputed.
 */
export const FREEZE_DAY = 7;
const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;

/** Whether month M's computed figures should stop following the previous month's invoices, as of `today` (YYYY-MM-DD). */
export const frozenBy = (month: string, today: string) => today.slice(0, 7) > month || (today.slice(0, 7) === month && Number(today.slice(8, 10)) >= FREEZE_DAY);
export const computeBudget = (prevUnits: number, prevSales: number, samplePct: number, promoPct: number) =>
  ({ sample_units: r3(prevUnits * samplePct / 100), promo_amount: r2(prevSales * promoPct / 100) });

export type ProductBudget = {
  month: string; product_id: number; product_name: string; prev_units: number; prev_sales: number; unit_cost: number;
  sample_pct: number; promo_pct: number; sample_units: number; promo_amount: number; sample_override: number | null; promo_override: number | null;
  note: string; frozen: boolean; reps: string[];
  sample_budget: number; promo_budget: number;          // effective: the owner's figure, else the computed one
  sample_used: number; sample_used_cost: number; promo_used: number;
  pct_is_custom: boolean;
};

async function globals() {
  const g = await finSettings();
  return { sample_pct: g?.sample_pct ?? 3, promo_pct: g?.promo_pct ?? 5 };
}

/**
 * Creates the month's rows for every product sold in the previous month or assigned to an active rep, and refreshes the
 * computed figures of rows not yet fixed (all rows when `force`). Manual figures are left as they are.
 */
export async function ensureBudgets(month: string, force = false) {
  if (!MONTH.test(month)) throw new Error("bad month");
  const today = riyadhToday(), freeze = frozenBy(month, today), prev = prevMonth(month), g = await globals();
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`budgets:${month}`]);
    const src = (await c.query<{ id: string; name: string; units: string; sales: string; cost: string; spct: string | null; ppct: string | null }>(
      `WITH sold AS (
         SELECT it.product_id, sum(it.quantity * k.f) units, sum(it.net * k.f) sales
         FROM daftra_invoice_items it JOIN daftra_invoices i ON i.id = it.invoice_id
         CROSS JOIN LATERAL (SELECT CASE WHEN i.payment_status = 3 OR (i.total > 0 AND i.refund >= i.total) THEN 0
                                         WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END::numeric f) k
         WHERE it.product_id IS NOT NULL AND to_char(i.invoice_date, 'YYYY-MM') = $1 GROUP BY 1),
       ids AS (SELECT product_id FROM sold WHERE units > 0
               UNION SELECT product_id FROM reps WHERE active AND product_id IS NOT NULL
               UNION SELECT product_id FROM product_budgets WHERE month = $2)
       SELECT p.id, p.name, COALESCE(s.units, 0) units, COALESCE(s.sales, 0) sales, p.average_cost cost, x.sample_pct spct, x.promo_pct ppct
       FROM ids JOIN daftra_products p ON p.id = ids.product_id
       LEFT JOIN sold s ON s.product_id = p.id LEFT JOIN product_budget_pct x ON x.product_id = p.id`, [prev, month])).rows;
    for (const s of src) {
      const sp = s.spct != null ? Number(s.spct) : g.sample_pct, pp = s.ppct != null ? Number(s.ppct) : g.promo_pct;
      const v = computeBudget(Number(s.units), Number(s.sales), sp, pp);
      await c.query(
        `INSERT INTO product_budgets(month, product_id, product_name, prev_units, prev_sales, unit_cost, sample_pct, promo_pct, sample_units, promo_amount, frozen_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, CASE WHEN $11 THEN now() END)
         ON CONFLICT (month, product_id) DO UPDATE SET product_name=EXCLUDED.product_name, prev_units=EXCLUDED.prev_units, prev_sales=EXCLUDED.prev_sales,
           unit_cost=EXCLUDED.unit_cost, sample_pct=EXCLUDED.sample_pct, promo_pct=EXCLUDED.promo_pct, sample_units=EXCLUDED.sample_units,
           promo_amount=EXCLUDED.promo_amount, computed_at=now(), frozen_at=CASE WHEN $11 THEN COALESCE(product_budgets.frozen_at, now()) END
         WHERE product_budgets.frozen_at IS NULL OR $12`,
        [month, Number(s.id), s.name, r3(Number(s.units)), r2(Number(s.sales)), Number(s.cost) || 0, sp, pp, v.sample_units, v.promo_amount, freeze, force]);
    }
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}

/** Run after every Daftra sync: the current month's budgets (computed from last month's now-complete sales). */
export async function budgetsAfterSync() {
  await ensureBudgets(riyadhToday().slice(0, 7));
}

/** The month's budgets with what has been used against them: samples handed over to reps (custody in «الميدان») or given straight from the warehouse, and promotion spend. */
export async function loadBudgets(month: string): Promise<ProductBudget[]> {
  await ensureBudgets(month);
  const today = riyadhToday();
  const rows = (await query<Record<string, string | null>>(
    `SELECT b.*, b.frozen_at IS NOT NULL OR $2 frozen, x.product_id IS NOT NULL pct_is_custom,
       COALESCE((SELECT sum(units) FROM sample_handovers r WHERE r.product_id = b.product_id AND r.month = b.month), 0)
         + COALESCE((SELECT sum(quantity) FROM sample_outside o WHERE o.product_id = b.product_id AND o.rep_id IS NULL AND to_char(o.sample_date, 'YYYY-MM') = b.month), 0) sample_used,
       COALESCE((SELECT sum(cost) FROM sample_handovers r WHERE r.product_id = b.product_id AND r.month = b.month), 0)
         + COALESCE((SELECT sum(quantity * unit_cost) FROM sample_outside o WHERE o.product_id = b.product_id AND o.rep_id IS NULL AND to_char(o.sample_date, 'YYYY-MM') = b.month), 0) sample_used_cost,
       COALESCE((SELECT sum(amount) FROM promo_expenses e WHERE e.product_id = b.product_id AND e.month = b.month), 0) promo_used,
       COALESCE((SELECT string_agg(DISTINCT o.rep_name, '، ' ORDER BY o.rep_name) FROM field_product_owners o
         JOIN sample_product_map m ON m.crm_product_id = o.crm_product_id WHERE m.product_id = b.product_id),
       (SELECT string_agg(name, '، ' ORDER BY name) FROM reps WHERE active AND product_id = b.product_id)) reps
     FROM product_budgets b LEFT JOIN product_budget_pct x ON x.product_id = b.product_id
     WHERE b.month = $1 ORDER BY b.prev_sales DESC, b.product_name`, [month, frozenBy(month, today)])).rows;
  const n = (v: unknown) => Number(v) || 0, nn = (v: unknown) => v == null ? null : Number(v);
  return rows.map(r => {
    const so = nn(r.sample_override), po = nn(r.promo_override);
    return {
      month: String(r.month), product_id: n(r.product_id), product_name: String(r.product_name), prev_units: n(r.prev_units), prev_sales: n(r.prev_sales),
      unit_cost: n(r.unit_cost), sample_pct: n(r.sample_pct), promo_pct: n(r.promo_pct), sample_units: n(r.sample_units), promo_amount: n(r.promo_amount),
      sample_override: so, promo_override: po, note: String(r.note || ""), frozen: !!r.frozen, reps: r.reps ? String(r.reps).split("، ") : [],
      sample_budget: so ?? n(r.sample_units), promo_budget: po ?? n(r.promo_amount),
      sample_used: r3(n(r.sample_used)), sample_used_cost: r2(n(r.sample_used_cost)), promo_used: r2(n(r.promo_used)), pct_is_custom: !!r.pct_is_custom,
    };
  });
}

/** One product's budget for a month (created when missing), for the over-budget checks. */
export async function productBudget(productId: number, month: string) {
  const all = await loadBudgets(month);
  return all.find(b => b.product_id === productId) ?? null;
}

/**
 * The owner's edit of one product's month: new percentages (recomputed at once; with `as_default`, also kept for the
 * coming months) and/or fixed figures (null returns to the computed one).
 */
export async function editBudget(month: string, productId: number, e: { sample_pct?: number | null; promo_pct?: number | null; as_default?: boolean;
  sample_override?: number | null; promo_override?: number | null; note?: string }) {
  await ensureBudgets(month);
  const row = (await query<{ prev_units: string; prev_sales: string; sample_pct: string; promo_pct: string }>(
    "SELECT prev_units, prev_sales, sample_pct, promo_pct FROM product_budgets WHERE month=$1 AND product_id=$2", [month, productId])).rows[0];
  if (!row) throw new UserError("لا توجد ميزانية لهذا الصنف في هذا الشهر.");
  const ok = (v: unknown) => v != null && Number.isFinite(Number(v)) && Number(v) >= 0;
  const sp = e.sample_pct !== undefined && ok(e.sample_pct) && Number(e.sample_pct) <= 100 ? Number(e.sample_pct) : Number(row.sample_pct);
  const pp = e.promo_pct !== undefined && ok(e.promo_pct) && Number(e.promo_pct) <= 100 ? Number(e.promo_pct) : Number(row.promo_pct);
  const v = computeBudget(Number(row.prev_units), Number(row.prev_sales), sp, pp);
  const sets = ["sample_pct=$3", "promo_pct=$4", "sample_units=$5", "promo_amount=$6"], vals: unknown[] = [month, productId, sp, pp, v.sample_units, v.promo_amount];
  if (e.sample_override !== undefined) { vals.push(ok(e.sample_override) ? r3(Number(e.sample_override)) : null); sets.push(`sample_override=$${vals.length}`); }
  if (e.promo_override !== undefined) { vals.push(ok(e.promo_override) ? r2(Number(e.promo_override)) : null); sets.push(`promo_override=$${vals.length}`); }
  if (e.note !== undefined) { vals.push(String(e.note).trim().slice(0, 300)); sets.push(`note=$${vals.length}`); }
  await query(`UPDATE product_budgets SET ${sets.join(", ")} WHERE month=$1 AND product_id=$2`, vals);
  if (e.as_default && (e.sample_pct !== undefined || e.promo_pct !== undefined))
    await query(`INSERT INTO product_budget_pct(product_id, sample_pct, promo_pct) VALUES($1,$2,$3)
      ON CONFLICT (product_id) DO UPDATE SET sample_pct=$2, promo_pct=$3, updated_at=now()`, [productId, sp, pp]);
}

/** Back to the general percentages for a product (coming months). */
export async function resetProductPct(productId: number) {
  await query("DELETE FROM product_budget_pct WHERE product_id=$1", [productId]);
}
