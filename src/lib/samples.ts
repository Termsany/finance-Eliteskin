import { r2 } from "@/lib/fmt";
import { query } from "@/lib/db";
import { productBudget } from "@/lib/budgets";

/* ───────────── Types ───────────── */
export type Rep = { id: number; name: string; product_id: number | null; product_name: string | null; active: boolean; sample_pct: number | null; promo_pct: number | null };
export type RepBudget = { id: number; rep_id: number; month: string; prev_units: number; sample_budget: number; promo_budget: number; sample_pct: number; promo_pct: number; unit_cost: number; prev_sales: number };
export type SampleRecord = { id: number; rep_id: number; month: string; dispensed_at: string; total_units: number; total_cost: number; over_budget: boolean; override_reason: string | null; notes: string };
export type PromoExpense = { id: number; rep_id: number; month: string; expense_date: string; promo_type: PromoType; other_desc: string; amount: number; place: string; doctors: string[]; attendees: number; notes: string; over_budget: boolean; override_reason: string | null };
export type PromoType = "pms" | "lunch" | "rtd" | "other";
export const PROMO_LABELS: Record<PromoType, string> = { pms: "PMS", lunch: "دعوة غداء", rtd: "RTD", other: "أخرى" };

/* ───────────── Helpers ───────────── */

/** Units sold for a product in a given month, net of refunds. */
export async function productUnitsSold(productId: number, month: string): Promise<{ units: number; sales: number }> {
  const r = await query<{ units: string; sales: string }>(`
    SELECT COALESCE(SUM(
      it.quantity * CASE WHEN i.payment_status = 3 OR (i.total > 0 AND i.refund >= i.total) THEN 0
                        WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END
    ), 0) AS units,
    COALESCE(SUM(
      it.net * CASE WHEN i.payment_status = 3 OR (i.total > 0 AND i.refund >= i.total) THEN 0
                    WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END
    ), 0) AS sales
    FROM daftra_invoice_items it
    JOIN daftra_invoices i ON i.id = it.invoice_id
    WHERE it.product_id = $1
      AND to_char(i.invoice_date, 'YYYY-MM') = $2
  `, [productId, month]);
  return { units: Number(r.rows[0]?.units || 0), sales: r2(Number(r.rows[0]?.sales || 0)) };
}

/**
 * A rep's budget for a month: the monthly budget of the product assigned to the rep (see lib/budgets — computed per
 * product from the previous month's sales, editable by the owner). A rep without a product has no budget.
 */
export async function ensureBudget(repId: number, month: string): Promise<RepBudget> {
  const rep = (await query<{ id: number; product_id: string | null }>("SELECT id, product_id FROM reps WHERE id=$1", [repId])).rows[0];
  if (!rep) throw new Error("مندوب غير موجود");
  const b = rep.product_id ? await productBudget(Number(rep.product_id), month) : null;
  return { id: 0, rep_id: repId, month, prev_units: b?.prev_units ?? 0, sample_budget: b?.sample_budget ?? 0, promo_budget: b?.promo_budget ?? 0,
    sample_pct: b?.sample_pct ?? 0, promo_pct: b?.promo_pct ?? 0, unit_cost: b?.unit_cost ?? 0, prev_sales: b?.prev_sales ?? 0 };
}

/** Summary for a rep in a month: budget, used, remaining. */
export async function repMonthSummary(repId: number, month: string) {
  const budget = await ensureBudget(repId, month);
  const samplesUsed = (await query<{ total: string }>("SELECT COALESCE(SUM(total_units), 0) as total FROM sample_records WHERE rep_id=$1 AND month=$2", [repId, month])).rows[0];
  const samplesCost = (await query<{ total: string }>("SELECT COALESCE(SUM(total_cost), 0) as total FROM sample_records WHERE rep_id=$1 AND month=$2", [repId, month])).rows[0];
  const promoUsed = (await query<{ total: string }>("SELECT COALESCE(SUM(amount), 0) as total FROM promo_expenses WHERE rep_id=$1 AND month=$2", [repId, month])).rows[0];

  return {
    budget,
    samples: { budget_units: budget.sample_budget, used_units: Number(samplesUsed?.total || 0), used_cost: r2(Number(samplesCost?.total || 0)) },
    promo: { budget_amount: budget.promo_budget, used_amount: r2(Number(promoUsed?.total || 0)) },
  };
}
