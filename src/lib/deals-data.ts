import { UserError } from "@/lib/request-ids";
import { pool, query } from "@/lib/db";
import { riyadhToday } from "@/lib/riyadh-day";
import { addMonthsDate, assessDeal, CASH_PCTS, dealRuleBreaks, DEVICES, INCENTIVE_KINDS, itemsValue, ruleBase, REWARD_KINDS, type Deal, type DealItem, type DealLine } from "@/lib/deals";

/** A Daftra invoice line counts net of the returns made on its invoice (a fully returned invoice counts as nothing). */
const FACTOR = `CASE WHEN i.payment_status = 3 OR (i.total > 0 AND i.refund >= i.total) THEN 0
                     WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END::numeric`;

const n = (v: unknown) => Number(v) || 0;

/** Every agreement with its follow-up as of today, newest first. */
export async function loadDeals(today = riyadhToday()) {
  const deals = (await query<Record<string, unknown>>(
    `SELECT id, title, client_ids, client_name, start_date::text, months, incentive_kind, incentive_desc, incentive_cost, reward_kind, reward_desc,
            reward_value, reward_paid, sales_target, status, notes, incentive_device, cash_pct, exception_at::text FROM clinic_deals ORDER BY start_date DESC, id DESC`)).rows.map(r => ({
    ...r, id: n(r.id), months: n(r.months), client_ids: ((r.client_ids as string[]) || []).map(Number), incentive_cost: n(r.incentive_cost),
    reward_value: n(r.reward_value), sales_target: r.sales_target == null ? null : n(r.sales_target), cash_pct: r.cash_pct == null ? null : n(r.cash_pct),
  })) as Deal[];
  if (!deals.length) return [];
  const items = (await query<{ deal_id: number; product_id: string; product_name: string | null; total_qty: string; plan: string[] }>(
    `SELECT d.deal_id, d.product_id, p.name product_name, d.total_qty, d.plan FROM clinic_deal_items d LEFT JOIN daftra_products p ON p.id = d.product_id
     ORDER BY d.deal_id, p.name`)).rows;
  const costs = Object.fromEntries((await query<{ id: string; c: string }>("SELECT id, average_cost c FROM daftra_products")).rows.map(r => [Number(r.id), n(r.c)]));
  const out = [];
  for (const d of deals) {
    const its: DealItem[] = items.filter(i => i.deal_id === d.id).map(i => ({
      product_id: Number(i.product_id), product_name: i.product_name || `صنف ${i.product_id}`, total_qty: n(i.total_qty), plan: (i.plan || []).map(Number) }));
    const from = addMonthsDate(d.start_date, -d.months), to = addMonthsDate(d.start_date, d.months);
    const lines: DealLine[] = d.client_ids.length ? (await query<{ date: string; product_id: string | null; qty: string; net: string }>(
      `SELECT i.invoice_date::text date, it.product_id, it.quantity * k.f qty, it.net * k.f net
       FROM daftra_invoice_items it JOIN daftra_invoices i ON i.id = it.invoice_id CROSS JOIN LATERAL (SELECT ${FACTOR} f) k
       WHERE i.client_id = ANY($1::bigint[]) AND i.invoice_date >= $2 AND i.invoice_date < $3`, [d.client_ids, from, to])).rows
      .map(l => ({ date: l.date, product_id: l.product_id == null ? null : Number(l.product_id), qty: n(l.qty), net: n(l.net) })) : [];
    out.push({ deal: d, items: its, ...assessDeal(d, its, lines, costs, today) });
  }
  return out;
}

/** The Daftra customers and products the agreement form picks from. */
export async function dealChoices() {
  // Several Daftra customers can share a name, so each comes with its number, invoice count and last invoice date.
  const clients = (await query(
    `SELECT client_id::text id, (array_agg(client_name ORDER BY invoice_date DESC))[1] name,
            string_agg(DISTINCT client_name, ' | ') names, count(*)::int invoices, max(invoice_date)::text last
     FROM daftra_invoices WHERE client_id IS NOT NULL GROUP BY client_id ORDER BY count(*) DESC`)).rows;
  const products = (await query("SELECT id::text, name, list_price::float8 price FROM daftra_products WHERE active ORDER BY name")).rows;
  return { clients, products, incentive_kinds: INCENTIVE_KINDS, reward_kinds: REWARD_KINDS, devices: DEVICES };
}

export type DealInput = {
  title?: string; client_ids?: number[]; start_date?: string; months?: number; incentive_kind?: string; incentive_desc?: string; incentive_cost?: number;
  reward_kind?: string; reward_desc?: string; reward_value?: number; reward_paid?: boolean; sales_target?: number | null; status?: string; notes?: string;
  incentive_device?: string | null; cash_pct?: number | null; exception_ok?: boolean;
  /** Set by the server (priceItems), never taken from the form. */
  items_value?: number | null;
  items?: Array<{ product_id: number; total_qty: number; plan?: number[] }>;
};

/** Puts the committed products' value at Daftra's selling prices on the agreement, replacing whatever the browser sent. */
export async function priceItems<T extends DealInput | null>(b: T): Promise<T> {
  if (b !== null && (typeof b !== "object" || (b.items !== undefined && !Array.isArray(b.items)))) return null as T; // not an agreement at all
  if (!b) return b;
  const items = (b.items || []).filter(i => Number(i.product_id) > 0);
  const prices = items.length ? Object.fromEntries((await query<{ id: string; price: number }>(
    "SELECT id::text, list_price::float8 price FROM daftra_products WHERE id = ANY($1::bigint[])", [items.map(i => Number(i.product_id))])).rows.map(r => [Number(r.id), Number(r.price) || 0])) : {};
  b.items_value = itemsValue(items.map(i => ({ product_id: Number(i.product_id), total_qty: Number(i.total_qty) })), prices).value || null;
  return b;
}

/** Checks an agreement as sent by the form (after priceItems); returns the error to show, or null. */
export function dealError(b: DealInput | null): string | null {
  if (!b?.title?.trim()) return "يُرجى كتابة اسم الاتفاقية.";
  if (!b.client_ids?.length) return "يُرجى اختيار العيادة من عملاء دفترة.";
  if (!b.start_date || !/^\d{4}-\d\d-\d\d$/.test(b.start_date)) return "يُرجى تحديد تاريخ بداية الاتفاقية.";
  if (!(Number(b.months) >= 1 && Number(b.months) <= 36)) return "مدة الاتفاقية بين شهر و36 شهراً.";
  if (!b.incentive_kind || !(b.incentive_kind in INCENTIVE_KINDS)) return "يُرجى اختيار نوع الحافز.";
  if (b.reward_kind && !(b.reward_kind in REWARD_KINDS)) return "نوع المكافأة غير صحيح.";
  if (b.incentive_kind === "device" && b.incentive_device && !(b.incentive_device in DEVICES)) return "الجهاز غير صحيح.";
  if (b.incentive_kind === "cash") {
    if (!CASH_PCTS.includes(Number(b.cash_pct) as typeof CASH_PCTS[number])) return "يُرجى اختيار نسبة المبلغ المالي: 10% أو 15% أو 20%.";
    if (!ruleBase(b).value) return "المبلغ المالي يُحسب من قيمة الأصناف بأسعار دفترة أو من التزام قيمة المبيعات: يُرجى إضافة الأصناف أو تحديد الالتزام.";
  }
  const breaks = dealRuleBreaks(b as Parameters<typeof dealRuleBreaks>[0]);
  if (breaks.length && !b.exception_ok) return `${breaks.join(" ")} حفظ الاتفاقية يحتاج موافقتك الاستثنائية.`;
  const items = b.items || [];
  if (!items.length && !(Number(b.sales_target) > 0)) return "يُرجى إضافة صنف واحد على الأقل بالكمية الملتزم بها، أو تحديد التزام بقيمة المبيعات.";
  if (items.some(i => !i.product_id || !(Number(i.total_qty) > 0))) return "يُرجى إدخال الكمية الملتزم بها لكل صنف.";
  if (new Set(items.map(i => Number(i.product_id))).size !== items.length) return "الصنف مكرر في الاتفاقية.";
  for (const i of items) if (i.plan?.length && (i.plan.length !== Number(b.months) || i.plan.some(p => !(Number(p) >= 0))))
    return "التوزيع الشهري يجب أن يغطي كل أشهر الاتفاقية بأرقام صحيحة.";
  return null;
}

/** Creates (no id) or replaces an agreement and its products. */
export async function saveDeal(b: DealInput, id?: number) {
  const ids = [...new Set((b.client_ids || []).map(Number).filter(Boolean))];
  const name = (await query<{ name: string }>(
    "SELECT DISTINCT ON (client_id) client_name name FROM daftra_invoices WHERE client_id = ANY($1::bigint[]) ORDER BY client_id, invoice_date DESC", [ids])).rows.map(r => r.name).join("، ");
  const vals = [b.title!.trim().slice(0, 200), ids, name, b.start_date, Number(b.months), b.incentive_kind, (b.incentive_desc || "").trim().slice(0, 300),
    Math.max(0, Number(b.incentive_cost) || 0), b.reward_kind || "none", (b.reward_desc || "").trim().slice(0, 300), Math.max(0, Number(b.reward_value) || 0),
    !!b.reward_paid, Number(b.sales_target) > 0 ? Number(b.sales_target) : null,
    ["active", "closed", "cancelled"].includes(b.status || "") ? b.status : "active", (b.notes || "").trim().slice(0, 1000),
    b.incentive_kind === "device" && b.incentive_device && b.incentive_device in DEVICES ? b.incentive_device : null,
    b.incentive_kind === "cash" ? Number(b.cash_pct) : null,
    // an agreement that breaks a rule keeps the date the owner approved it (the first time); one that keeps them has none
    dealRuleBreaks(b as Parameters<typeof dealRuleBreaks>[0]).length > 0];
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    let dealId = id;
    if (dealId) {
      const r = await c.query(`UPDATE clinic_deals SET title=$1, client_ids=$2, client_name=$3, start_date=$4, months=$5, incentive_kind=$6, incentive_desc=$7,
        incentive_cost=$8, reward_kind=$9, reward_desc=$10, reward_value=$11, reward_paid=$12, sales_target=$13, status=$14, notes=$15,
        incentive_device=$16, cash_pct=$17, exception_at=CASE WHEN $18 THEN COALESCE(exception_at, now()) END WHERE id=$19`, [...vals, dealId]);
      if (!r.rowCount) throw new UserError("الاتفاقية غير موجودة.");
      await c.query("DELETE FROM clinic_deal_items WHERE deal_id=$1", [dealId]);
    } else {
      dealId = (await c.query<{ id: number }>(`INSERT INTO clinic_deals(title, client_ids, client_name, start_date, months, incentive_kind, incentive_desc,
        incentive_cost, reward_kind, reward_desc, reward_value, reward_paid, sales_target, status, notes, incentive_device, cash_pct, exception_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,CASE WHEN $18 THEN now() END) RETURNING id`, vals)).rows[0].id;
    }
    for (const it of b.items || [])
      await c.query("INSERT INTO clinic_deal_items(deal_id, product_id, total_qty, plan) VALUES($1,$2,$3,$4)",
        [dealId, Number(it.product_id), Number(it.total_qty), it.plan?.length === Number(b.months) ? it.plan.map(Number) : []]);
    await c.query("COMMIT");
    return dealId;
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}

/** Quick changes from the list: status, reward paid. */
export async function patchDeal(id: number, p: { status?: string; reward_paid?: boolean }) {
  if ((p.status !== undefined && !["active", "closed", "cancelled"].includes(p.status)) || (p.reward_paid !== undefined && typeof p.reward_paid !== "boolean")) throw new UserError("حالة غير صحيحة.");
  await query(`UPDATE clinic_deals SET status=COALESCE($2, status), reward_paid=COALESCE($3, reward_paid) WHERE id=$1`,
    [id, p.status ?? null, p.reward_paid ?? null]);
}
