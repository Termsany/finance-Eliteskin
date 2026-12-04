/**
 * The month's purchase order («طلب الشهر»), pure. It reads the product rows of the finance engine (stock, selling pace since the
 * products start date, cost, last supplier) and adds what the rest of the app knows about next month's demand:
 *   - the sales growth the owner entered in the cash forecast,
 *   - the quantities clinics committed to in their agreements,
 *   - the samples planned for each product (when samples come out of the same stock).
 *
 *   demand / month = max(pace × growth, clinic commitments) + planned samples
 *   order          = demand × (cover months + supplier lead days ÷ 30) − stock, rounded up to the pack size
 *
 * Old products (no movement since the products start date) are never reordered: they are sold until their stock runs out.
 */
import type { ProductPrefs } from "@/lib/pricing";

export type SupplyCfg = {
  cover: number;                              // months of stock to hold after the order arrives
  lead: number;                               // default supplier lead time, days
  samples: boolean;                           // samples come out of the same stock
  supplier_lead: Record<string, number>;      // lead days per supplier name
  prefs: Record<string, ProductPrefs>;        // per product key
};
export const DEFAULT_CFG: SupplyCfg = { cover: 2, lead: 14, samples: true, supplier_lead: {}, prefs: {} };

export type SupplyRow = {
  key: string; product_id: number | null; name: string; stock: number; legacy: boolean; monthly_pace: number; pace_days: number;
  avg_cost: number | null; last_cost: number | null; last_supplier: string; gross_since: number; first_move: string | null; last_sale: string | null;
};
export type Move = "legacy" | "new" | "dead" | "slow" | "active" | "idle";
export type Cls = "A" | "B" | "C";
export type OrderLine = {
  key: string; product_id: number | null; name: string; supplier: string; stock: number; cls: Cls | null; move: Move;
  pace: number; growth_qty: number; deal_qty: number; sample_qty: number; demand: number; cover_after: number | null;
  need: number; qty: number; pack: number; unit: number | null; total: number; why: string;
};

const DAY = 864e5;
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const r1 = (n: number) => Math.round(n * 10) / 10, r2 = (n: number) => Math.round(n * 100) / 100;

/** A/B/C by gross profit since the products start: A = the products making the first 80%, B the next 15%, C the rest. */
export function classify(rows: Array<{ key: string; gross_since: number }>): Record<string, Cls> {
  const pos = rows.filter(r => r.gross_since > 0).sort((a, b) => b.gross_since - a.gross_since), total = pos.reduce((s, r) => s + r.gross_since, 0);
  const out: Record<string, Cls> = {}; let run = 0;
  for (const r of pos) { const before = run / total; run += r.gross_since; out[r.key] = before < 0.8 ? "A" : before < 0.95 ? "B" : "C"; }
  for (const r of rows) if (!out[r.key]) out[r.key] = "C";
  return out;
}

/** How a product moves. */
export function movement(r: Pick<SupplyRow, "legacy" | "stock" | "monthly_pace" | "first_move" | "last_sale">, today: string): Move {
  if (r.legacy) return "legacy";
  const isNew = !!r.first_move && days(r.first_move, today) <= 45;
  if (r.monthly_pace <= 0) return r.stock > 0 && !isNew ? "dead" : isNew ? "new" : "idle";
  if (r.stock > 0 && r.last_sale && days(r.last_sale, today) > 60) return "dead";
  if (isNew) return "new";
  return r.stock / r.monthly_pace > 4 ? "slow" : "active";
}

/** Next month's sales growth from the cash forecast: forecast ÷ the recent monthly average (1 when either is missing), kept within ×0.5–×2. */
export function growthFactor(forecast: number | null | undefined, actualAvg: number | null | undefined) {
  if (!forecast || !actualAvg || forecast <= 0 || actualAvg <= 0) return 1;
  return Math.min(2, Math.max(0.5, Math.round(forecast / actualAvg * 100) / 100));
}

const ceilTo = (n: number, pack: number) => n <= 0 ? 0 : Math.ceil(n / Math.max(1, pack)) * Math.max(1, pack);

export function buildOrder(rows: SupplyRow[], o: { cfg: SupplyCfg; growth: number; deals: Record<number, number>; samples: Record<number, number>; today: string }) {
  const cls = classify(rows.filter(r => !r.legacy));
  const lines: OrderLine[] = rows.map(r => {
    const move = movement(r, o.today), pid = r.product_id;
    const supplier = r.last_supplier || "بدون مورد", lead = o.cfg.supplier_lead[supplier] ?? o.cfg.lead, pack = Math.max(1, o.cfg.prefs[r.key]?.pack || 1);
    const growthQty = r1(r.monthly_pace * o.growth), deal = pid !== null ? o.deals[pid] || 0 : 0, sample = pid !== null && o.cfg.samples ? o.samples[pid] || 0 : 0;
    const demand = r1(Math.max(growthQty, deal) + sample);
    const horizon = o.cfg.cover + lead / 30, need = Math.ceil(demand * horizon);
    const reorder = !r.legacy && move !== "dead" && demand > 0;
    const qty = reorder ? ceilTo(need - Math.max(0, r.stock), pack) : 0;
    const unit = r.last_cost ?? r.avg_cost;
    const parts: string[] = [];
    if (r.legacy) parts.push("صنف قديم: يُباع حتى نفاد رصيده ولا يُطلب");
    else if (move === "dead") parts.push("لم يُبَع منذ أكثر من 60 يوماً: لا يُطلب حتى يتحرك");
    else if (demand > 0) {
      parts.push(`يُباع ${r1(r.monthly_pace)} شهرياً${o.growth !== 1 ? ` × نمو ${o.growth}` : ""}`);
      if (deal > growthQty) parts.push(`التزام العيادات ${deal}`);
      if (sample) parts.push(`عينات ${sample}`);
      parts.push(`تغطية ${o.cfg.cover} شهر + توريد ${lead} يوماً = ${need}`, `الرصيد ${r.stock}`);
      if (pack > 1) parts.push(`بعبوات ${pack}`);
    }
    return { key: r.key, product_id: pid, name: r.name, supplier, stock: r.stock, cls: r.legacy ? null : cls[r.key], move,
      pace: r1(r.monthly_pace), growth_qty: growthQty, deal_qty: deal, sample_qty: sample, demand,
      cover_after: demand > 0 ? r1((Math.max(0, r.stock) + qty) / demand) : null,
      need, qty, pack, unit, total: unit === null ? 0 : r2(qty * unit), why: parts.join(" · ") };
  });
  return summarizeOrder(lines, o.cfg);
}

/** Supplier groups and totals of a list of lines (also after the owner edits quantities). */
export function summarizeOrder(lines: OrderLine[], cfg: SupplyCfg) {
  const order = lines.filter(l => l.qty > 0);
  const by = new Map<string, OrderLine[]>();
  for (const l of order) (by.get(l.supplier) || by.set(l.supplier, []).get(l.supplier)!).push(l);
  const suppliers = [...by.entries()].map(([supplier, ls]) => ({ supplier, lead: cfg.supplier_lead[supplier] ?? cfg.lead, lines: ls.sort((a, b) => b.total - a.total),
    total: r2(ls.reduce((s, l) => s + l.total, 0)), units: ls.reduce((s, l) => s + l.qty, 0) })).sort((a, b) => b.total - a.total);
  return { lines, suppliers, total: r2(order.reduce((s, l) => s + l.total, 0)), count: order.length, no_cost: order.filter(l => l.unit === null).length };
}

/** The approved order against what was actually bought since its approval. */
export function received<T extends { key: string; qty: number }>(lines: T[], bought: Record<string, number>) {
  return lines.map(l => { const got = r2(bought[l.key] || 0); return { ...l, got, left: r2(Math.max(0, l.qty - got)), done: got >= l.qty }; });
}

/** Cash effect: the order beyond the goods the cash forecast already expects in the month it is paid, against the projected balance and floor. */
export function cashEffect(order: number, payMonth: { label: string; goods: number; balance: number } | null, floor: number) {
  if (!payMonth) return null;
  const extra = r2(Math.max(0, order - payMonth.goods)), after = r2(payMonth.balance - extra);
  return { month: payMonth.label, expected_goods: r2(payMonth.goods), extra, balance: r2(payMonth.balance), after, floor: r2(floor), ok: after >= floor };
}
