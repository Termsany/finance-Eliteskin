/**
 * The purchase plan («خطة الشراء»), pure: when each product must be ordered and how much, over the next 12 months, by the
 * seasons. It reads the product rows of the finance engine (stock, selling pace since the products start date, cost, last
 * supplier) and what the rest of the app knows about demand month by month:
 *   - the season of the month (the lift of Ramadan, al-Adha and the turn of the year from «هدف السنة»), or the sales the owner
 *     typed for that month in the cash forecast,
 *   - the quantities clinics committed to in their agreements,
 *   - the samples planned for each product (when samples come out of the same stock).
 *
 *   demand in month m = max(pace × factor(m), clinic commitments in m) + planned samples
 *
 * Day by day: the stock runs out on the day the demand since today reaches it; the order goes out the supplier's lead time
 * before that, and covers `cover` months of the demand after it arrives (by those months' own seasons), rounded up to the
 * pack size. Then the next run-out, and so on. The month's order («طلب الشهر») is the plan's orders that go out this month.
 *
 * Old products (no movement since the products start date) and dead ones are never reordered: they are sold until their stock runs out.
 */
import type { ProductPrefs } from "@/lib/pricing";
import { addDays, daysBetween as days, r1, r2 } from "@/lib/fmt";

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
/** One order of the plan: the day it must go out, the day it arrives, the quantity, and the days without stock before it arrives. */
export type PlanOrder = { day: string; m: string; arrive: string; qty: number; total: number; short_days: number };
export type OrderLine = {
  key: string; product_id: number | null; name: string; supplier: string; stock: number; cls: Cls | null; move: Move;
  /** the pace, and next month's demand: the pace by its season, the clinics, the samples */
  pace: number; growth_qty: number; deal_qty: number; sample_qty: number; demand: number; cover_after: number | null;
  /** this month's order */
  need: number; qty: number; pack: number; unit: number | null; total: number; why: string;
  /** the day the stock runs out with no new order (null: not within the plan), the last day to order, and every order of the 12 months */
  run_out: string | null; order_by: string | null; plan: PlanOrder[];
};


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

/** A month's sales over the usual month, from what the owner typed for it (forecast ÷ the recent average), kept within ×0.5–×2 (1 when either is missing). */
export function growthFactor(forecast: number | null | undefined, actualAvg: number | null | undefined) {
  if (!forecast || !actualAvg || forecast <= 0 || actualAvg <= 0) return 1;
  return Math.min(2, Math.max(0.5, Math.round(forecast / actualAvg * 100) / 100));
}

const ceilTo = (n: number, pack: number) => n <= 0 ? 0 : Math.ceil(n / Math.max(1, pack)) * Math.max(1, pack);
const daysIn = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };
/** Days the plan looks at: orders go out within a year; the run-outs and covers they need reach further. */
export const PLAN_DAYS = 365;

export type PlanIn = {
  cfg: SupplyCfg; today: string;
  /** month → the month's sales over the pace's (1 = as usual) */
  factor: (m: string) => number;
  /** product id → month → the clinics' committed quantity */
  deals: Record<number, Record<string, number>>;
  /** product id → the samples planned a month */
  samples: Record<number, number>;
};

/** Every order of one product over the plan's year (see the head of this file). */
export function productPlan(stock: number, monthDemand: (m: string) => number, o: { today: string; lead: number; cover: number; pack: number; unit: number | null }) {
  const N = PLAN_DAYS + o.lead + Math.ceil(o.cover * 31) + 31, cum = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) { const m = addDays(o.today, i).slice(0, 7); cum[i + 1] = cum[i] + monthDemand(m) / daysIn(m); }
  // the days v units cover from today: the first day with nothing left is today + this (N: not within the plan)
  const covered = (v: number) => {
    if (v <= 1e-9) return 0; if (cum[N] < v - 1e-9) return N;
    let lo = 0, hi = N - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid + 1] >= v - 1e-9) hi = mid; else lo = mid + 1; }
    return lo + 1;
  };
  const first = covered(Math.max(0, stock));
  const orders: PlanOrder[] = [];
  let out = first;
  const coverDays = Math.round(o.cover * 30.4);
  while (out < N) {
    const p = Math.max(0, out - o.lead); if (p >= PLAN_DAYS) break;
    const a = Math.min(N, p + o.lead), qty = ceilTo(cum[Math.min(N, a + coverDays)] - cum[a], o.pack);
    if (qty <= 0) break;
    const day = addDays(o.today, p);
    orders.push({ day, m: day.slice(0, 7), arrive: addDays(o.today, a), qty, total: o.unit === null ? 0 : r2(qty * o.unit), short_days: Math.max(0, a - out) });
    out = covered(cum[a] + qty);
  }
  return { run_out: first < N ? addDays(o.today, first) : null, order_by: first < N ? addDays(o.today, Math.max(0, first - o.lead)) : null, orders };
}

export function buildOrder(rows: SupplyRow[], o: PlanIn) {
  const cls = classify(rows.filter(r => !r.legacy)), cur = o.today.slice(0, 7);
  const next = (() => { const [y, mo] = cur.split("-").map(Number); return new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7); })();
  const lines: OrderLine[] = rows.map(r => {
    const move = movement(r, o.today), pid = r.product_id;
    const supplier = r.last_supplier || "بدون مورد", lead = o.cfg.supplier_lead[supplier] ?? o.cfg.lead, pack = Math.max(1, o.cfg.prefs[r.key]?.pack || 1);
    const sample = pid !== null && o.cfg.samples ? o.samples[pid] || 0 : 0, deals = pid !== null ? o.deals[pid] || {} : {};
    const demandOf = (m: string) => Math.max(r.monthly_pace * o.factor(m), deals[m] || 0) + sample;
    const growthQty = r1(r.monthly_pace * o.factor(next)), deal = deals[next] || deals[cur] || 0, demand = r1(demandOf(next));
    const unit = r.last_cost ?? r.avg_cost;
    const reorder = !r.legacy && move !== "dead" && (r.monthly_pace > 0 || Object.values(deals).some(v => v > 0) || sample > 0);
    const pl = reorder ? productPlan(Math.max(0, r.stock), demandOf, { today: o.today, lead, cover: o.cfg.cover, pack, unit }) : { run_out: null, order_by: null, orders: [] };
    const now = pl.orders.filter(x => x.m === cur), qty = now.reduce((t, x) => t + x.qty, 0);
    const parts: string[] = [];
    if (r.legacy) parts.push("صنف قديم: يُباع حتى نفاد رصيده ولا يُطلب");
    else if (move === "dead") parts.push("لم يُبَع منذ أكثر من 60 يوماً: لا يُطلب حتى يتحرك");
    else if (reorder) {
      parts.push(`يُباع ${r1(r.monthly_pace)} شهرياً`);
      if (deal > growthQty) parts.push(`التزام العيادات ${deal}`);
      if (sample) parts.push(`عينات ${sample}`);
      parts.push(pl.run_out ? `الرصيد ${r.stock} ينفد ${pl.run_out}` : `الرصيد ${r.stock} يكفي السنة`);
      if (qty) parts.push(`يُطلب الآن ليصل بعد ${lead} يوماً ويغطي ${o.cfg.cover} شهر`);
      else if (pl.orders[0]) parts.push(`يُطلب في ${pl.orders[0].day}`);
      if (pack > 1) parts.push(`بعبوات ${pack}`);
    }
    return { key: r.key, product_id: pid, name: r.name, supplier, stock: r.stock, cls: r.legacy ? null : cls[r.key], move,
      pace: r1(r.monthly_pace), growth_qty: growthQty, deal_qty: deal, sample_qty: sample, demand,
      cover_after: demand > 0 ? r1((Math.max(0, r.stock) + qty) / demand) : null,
      need: qty, qty, pack, unit, total: unit === null ? 0 : r2(qty * unit), why: parts.join(" · "),
      run_out: pl.run_out, order_by: pl.order_by, plan: pl.orders };
  });
  return summarizeOrder(lines, o.cfg);
}

/** A number of orders in Arabic: «طلب واحد»، «طلبان»، «3 طلبات»، «11 طلباً». */
export const ordersAr = (n: number) => n === 1 ? "طلب واحد" : n === 2 ? "طلبان" : n <= 10 ? `${n} طلبات` : `${n} طلباً`;

/** The plan month by month: what goes out to each supplier in each month, and its value. */
export function planMonths(lines: OrderLine[], months: string[]) {
  return months.map(m => {
    const items = lines.flatMap(l => l.plan.filter(x => x.m === m).map(x => ({ key: l.key, name: l.name, supplier: l.supplier, cls: l.cls, qty: x.qty, total: x.total, day: x.day, arrive: x.arrive, short_days: x.short_days })));
    const by = new Map<string, number>(); for (const i of items) by.set(i.supplier, (by.get(i.supplier) || 0) + i.total);
    return { m, total: r2(items.reduce((t, i) => t + i.total, 0)), items: items.sort((a, b) => b.total - a.total),
      suppliers: [...by].map(([supplier, total]) => ({ supplier, total: r2(total) })).sort((a, b) => b.total - a.total),
      short: items.filter(i => i.short_days > 0).length };
  });
}

/** The weight of a month's sales from its seasons (1 + each season's lift × its share of the month's days), at least 0.1. */
export function seasonWeight(frac: Record<string, number>, lift: Record<string, number>) {
  return Math.max(0.1, 1 + Object.keys(lift).reduce((t, s) => t + (lift[s] || 0) * (frac[s] || 0), 0));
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

/**
 * What the plan's purchases add to the cash forecast. `paid`: the plan's purchases (with VAT) by the month they are paid;
 * `goods`: what the forecast already expects for goods each month. Only what the plan pays beyond that goes in: a month the
 * plan buys less is not counted as cash saved, since the plan leaves out products with no purchase price and old stock.
 */
export function planAdditions(months: string[], paid: Record<string, number>, goods: Record<string, number>) {
  return Object.fromEntries(months.map(m => [m, r2(Math.max(0, (paid[m] || 0) - (goods[m] || 0)))]));
}
