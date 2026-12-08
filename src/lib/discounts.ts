/**
 * «أين تذهب الخصومات»: the discount on each sale line = (list price − the price sold at) × units, whether Daftra holds it as a
 * discount or the unit price was typed lower. The list price is the product's sale price in Daftra, else the app's suggested
 * list price. Pure: the loader gathers the inputs.
 */
import type { ProfitLine } from "@/lib/finance";
import { maxDiscount, type ProductPrefs } from "@/lib/pricing";
import type { Level } from "@/lib/profitability";

export type PriceRow = { key: string; name: string; list_price: number; list_suggested: number | null; floor_price: number | null };
export type DiscIn = {
  from: string; to: string;
  lines: ProfitLine[];
  pricing: PriceRow[];
  prefs: Record<string, ProductPrefs>;
  /** product key → its rep in «الميدان» */
  owners: Record<string, string>;
  /** customer key (`c<id>` or `n<name>`, as in the real profit) → how they pay, and their real-profit level */
  ratings?: Record<string, string>;
  levels?: Record<string, Level>;
};

/** Share of a product's discount limit a customer gets by how they pay; a losing customer gets none. */
export const RATING_SHARE: Record<string, number> = { "ممتاز": 1, "جيد": 0.75, "متأخر": 0.5, "متعثر": 0, "جديد": 0.75 };
/** Below this many points over the limit a line is not a breach (rounding of prices). */
const TOLERANCE = 0.5;

const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;
const pctOf = (d: number, v: number) => v > 0 ? r1(d / v * 100) : 0;
const clientKey = (l: { client_id: number | null; client: string }) => l.client_id !== null ? `c${l.client_id}` : `n${l.client}`;

/** The list price a line is measured against, and where it came from. */
export function refList(p: PriceRow | undefined): { list: number; source: "daftra" | "app" } | null {
  if (!p) return null;
  if (p.list_price > 0) return { list: p.list_price, source: "daftra" };
  if (p.list_suggested && p.list_suggested > 0) return { list: p.list_suggested, source: "app" };
  return null;
}
/** A product's discount limit, %: the one typed on the products page, else the biggest that keeps the price at the floor. */
export function limitOf(p: PriceRow | undefined, prefs: ProductPrefs | undefined, list: number | null) {
  if (prefs?.disc && prefs.disc > 0) return { pct: prefs.disc, typed: true };
  const m = maxDiscount(list, p?.floor_price ?? null);
  return m === null ? null : { pct: r1(m), typed: false };
}

type Acc = { list_value: number; net: number; discount: number; units: number };
const acc = (): Acc => ({ list_value: 0, net: 0, discount: 0, units: 0 });

export function discounts(x: DiscIn) {
  const price = new Map(x.pricing.map(p => [p.key, p]));
  const total = acc(), months = new Map<string, Acc>(), byClient = new Map<string, Acc & { name: string; allowed: number }>();
  const byRep = new Map<string, Acc>(), byProduct = new Map<string, Acc & { name: string; limit: number | null; typed: boolean; source: "daftra" | "app" }>();
  const breaches: Array<{ inv: number | null; date: string; client: string; key: string; item: string; qty: number; price: number; list: number; pct: number; limit: number; cost: number; rep: string | null }> = [];
  const noList = new Set<string>(), appList = new Set<string>();

  for (const l of x.lines) {
    const qty = l.qty || 0;
    if (!qty || l.date < x.from || l.date > x.to) continue;
    const p = price.get(l.key), ref = refList(p);
    if (!ref) { if (qty > 0) noList.add(l.key); continue; }
    if (ref.source === "app") appList.add(l.key);
    const lim = limitOf(p, x.prefs[l.key], ref.list);
    const sign = Math.sign(qty), q = Math.abs(qty), unit = Math.abs(l.net) / q;
    const disc = sign * Math.max(0, ref.list - unit) * q, value = qty * ref.list;
    const add = (a: Acc) => { a.list_value += value; a.net += l.net; a.discount += disc; a.units += qty; };
    add(total);
    const m = l.date.slice(0, 7); add(months.get(m) || months.set(m, acc()).get(m)!);
    const ck = clientKey(l), c = byClient.get(ck) || byClient.set(ck, { ...acc(), name: l.client, allowed: 0 }).get(ck)!; add(c);
    c.allowed += value * (lim?.pct ?? 0) / 100;
    const rep = x.owners[l.key] || null; add(byRep.get(rep || "") || byRep.set(rep || "", acc()).get(rep || "")!);
    const pr = byProduct.get(l.key) || byProduct.set(l.key, { ...acc(), name: p?.name || l.item, limit: lim?.pct ?? null, typed: !!lim?.typed, source: ref.source }).get(l.key)!; add(pr);
    // a sale beyond the product's limit
    const pct = (1 - unit / ref.list) * 100;
    if (sign > 0 && lim && pct > lim.pct + TOLERANCE)
      breaches.push({ inv: l.inv, date: l.date, client: l.client, key: l.key, item: l.item, qty: r2(q), price: r2(unit), list: ref.list, pct: r1(pct), limit: lim.pct,
        cost: r2((ref.list * (1 - lim.pct / 100) - unit) * q), rep });
  }

  const out = (a: Acc) => ({ list_value: r2(a.list_value), net: r2(a.net), discount: r2(a.discount), pct: pctOf(a.discount, a.list_value) });
  const customers = [...byClient.entries()].map(([key, c]) => {
    const rating = x.ratings?.[key] ?? null, level = x.levels?.[key] ?? null;
    const limitPct = c.list_value > 0 ? c.allowed / c.list_value * 100 : 0;
    const share = level === "loss" ? 0 : RATING_SHARE[rating ?? "جديد"] ?? 0.75;
    const suggested = r1(limitPct * share);
    return { key, name: c.name, ...out(c), rating, level, suggested,
      /** what keeping to the suggested limit would have saved */
      excess: r2(Math.max(0, c.discount - c.list_value * suggested / 100)) };
  }).filter(c => c.discount > 0.5).sort((a, b) => b.discount - a.discount);
  const reps = [...byRep.entries()].map(([rep, a]) => ({ rep: rep || null, ...out(a) })).filter(r => r.discount > 0.5).sort((a, b) => b.discount - a.discount);
  const products = [...byProduct.entries()].map(([key, a]) => ({ key, name: a.name, rep: x.owners[key] || null, limit: a.limit, typed: a.typed, source: a.source, ...out(a),
    over: a.limit !== null && pctOf(a.discount, a.list_value) > a.limit + TOLERANCE })).filter(p => p.list_value > 0).sort((a, b) => b.discount - a.discount);
  breaches.sort((a, b) => b.cost - a.cost);
  const nMonths = Math.max(1, months.size);
  return {
    from: x.from, to: x.to, total: { ...out(total), monthly: r2(total.discount / nMonths) },
    months: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([m, a]) => ({ m, ...out(a) })),
    customers, reps, products, breaches,
    breach_total: { count: breaches.length, cost: r2(breaches.reduce((s, b) => s + b.cost, 0)) },
    excess_total: r2(customers.reduce((s, c) => s + c.excess, 0)),
    sources: { no_list: noList.size, app_list: appList.size },
  };
}
export type Discounts = ReturnType<typeof discounts>;

/** The discount limits to send to the reps: each customer under the rep who owns most of what they buy. */
export function limitsText(d: Discounts, lines: ProfitLine[], owners: Record<string, string>, limit = 40) {
  const repOf = new Map<string, Map<string, number>>();
  for (const l of lines) {
    if (!(l.net > 0)) continue;
    const ck = clientKey(l), r = owners[l.key] || "بدون مندوب", m = repOf.get(ck) || repOf.set(ck, new Map()).get(ck)!;
    m.set(r, (m.get(r) || 0) + l.net);
  }
  const by = new Map<string, typeof d.customers>();
  for (const c of d.customers.slice(0, limit)) {
    const r = [...(repOf.get(c.key) || new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "بدون مندوب";
    (by.get(r) || by.set(r, []).get(r)!).push(c);
  }
  const out = [`حدود الخصم المقترحة — ${d.to}`];
  for (const [r, cs] of [...by.entries()].sort((a, b) => b[1].length - a[1].length)) {
    out.push("", `◆ ${r}`);
    cs.forEach((c, i) => out.push(`${i + 1}. ${c.name}: حتى ${c.suggested}% (خصمه الحالي ${c.pct}%)`));
  }
  return out.join("\n");
}
