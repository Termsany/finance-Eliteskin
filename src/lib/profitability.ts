import { r2 } from "@/lib/fmt";
import type { ProfitLine } from "@/lib/finance";

/**
 * «الربح الحقيقي»: what each customer, product and rep really leaves the company after the costs that follow the sale,
 * not just the gross profit on the invoice:
 *
 *   real profit = net sales − cost of goods (moving average at the sale date, landed costs included)
 *               − samples (handed to reps / given outside visits, at cost)
 *               − clinic-deal incentives (the device / cash / goods and the paid reward, spread over the deal's months)
 *               − rep commission (what the rep earns by his target tiers, as a % of his sales: src/lib/commission.ts)
 *               − promo spending (PMS, lunches … recorded per rep)
 *               − cost of money (yearly % × each invoice's amount × the days from the invoice to its collection, or today)
 *
 * Fixed salaries and other overheads stay in the operating expenses: they are paid whatever is sold, so they are not
 * charged to a customer or a product here. Pure: the data comes from src/lib/profitability-data.ts.
 */

export type PInvoice = { id: number; date: string; due_days: number; owed: number; unpaid: number };
export type PPayment = { invoice_id: number; date: string; amount: number };
/** A sample's cost; `client_id` when it is known to have gone to a customer. */
export type PSample = { product_id: number; cost: number; client_id: number | null };
/** Units given to a customer's clinic in visits (from «الميدان»): shares a product's samples among customers. */
export type PSampleShare = { product_id: number; client_id: number; units: number };
export type PDeal = { client_ids: number[]; start: string; months: number; cost: number };
export type PPromo = { rep: string; amount: number };

export type ProfitInput = {
  from: string; to: string; today: string;
  lines: ProfitLine[]; invoices: PInvoice[]; payments: PPayment[];
  samples: PSample[]; sample_shares: PSampleShare[]; deals: PDeal[]; promo: PPromo[];
  /** product key (`p<id>`) → the rep who owns it in «الميدان» */
  owners: Record<string, string>;
  /** product key → product name, for products with samples but no sales in the period */
  names: Record<string, string>;
  /** product key → its rep's commission over the period, % of sales */
  comm: Record<string, number>;
  /** yearly cost of money, % */
  money_pct: number;
  /** operating expenses ÷ sales in the period, %: below it a line does not cover its share of the overheads */
  opex_pct: number;
};

export type Level = "ok" | "slow" | "weak" | "loss";
export const LEVELS: Record<Level, string> = { ok: "مربح", slow: "مربح لكنه بطيء الدفع", weak: "ضعيف", loss: "خاسر" };
/** Beyond this many days on average from invoice to collection, a profitable line is flagged as slow to pay. */
export const SLOW_DAYS = 90;

export type Costs = { cogs: number; samples: number; deals: number; comm: number; promo: number; money: number };
export type ProfitRow = Costs & {
  key: string; name: string; net: number; profit: number; margin: number | null;
  /** average days from invoice to collection, weighted by amount; null = nothing invoiced */
  days: number | null;
  cost_known: boolean; level: Level; why: string;
};
export type ProfitView = { rows: ProfitRow[]; total: ProfitRow; unassigned: Costs };

export const NO_REP = "بدون مندوب";
const COSTS: Array<keyof Costs> = ["cogs", "samples", "deals", "comm", "promo", "money"];
const zero = (): Costs => ({ cogs: 0, samples: 0, deals: 0, comm: 0, promo: 0, money: 0 });
const DAY = 864e5;
const days = (a: string, b: string) => Math.max(0, Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY));
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** the same day n months on; a day the month doesn't have becomes its last day (31 January + 1 month = 28 February) */
const addMonths = (d: string, n: number) => {
  const [y, m, day] = d.split("-").map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0));
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(day, last.getUTCDate()))).toISOString().slice(0, 10);
};
const pid = (key: string) => key.startsWith("p") ? Number(key.slice(1)) : null;

/** The money tied up in one invoice: Σ amount × days outstanding, and the riyal-days over the amount (average days). */
export function invoiceDays(inv: PInvoice, pays: PPayment[], today: string) {
  let weighted = 0, amount = 0, left = Math.max(0, inv.owed);
  for (const p of [...pays].sort((a, b) => a.date.localeCompare(b.date))) {
    const a = Math.min(left, Math.max(0, p.amount)); if (a <= 0) continue;
    weighted += a * days(inv.date, p.date); amount += a; left -= a;
  }
  const unpaid = Math.min(left, Math.max(0, inv.unpaid));
  weighted += unpaid * days(inv.date, today); amount += unpaid; left -= unpaid;
  // paid in Daftra with no dated payment on the invoice (a customer credit applied, an old payment): taken as paid on its due date
  if (left > 0.005) { weighted += left * Math.max(0, inv.due_days); amount += left; }
  return { weighted, amount };
}

/** Days of a deal that fall inside [from, to], over the deal's whole length. */
function dealShare(d: PDeal, from: string, to: string) {
  const end = addDays(addMonths(d.start, d.months), -1), total = days(d.start, end) + 1;
  const a = d.start > from ? d.start : from, b = end < to ? end : to;
  return b < a ? 0 : (days(a, b) + 1) / total;
}

type Acc = Costs & { name: string; net: number; cost_known: boolean; weighted: number; amount: number };

export function realProfit(x: ProfitInput) {
  const rate = Math.max(0, x.money_pct) / 100 / 365;
  const inPeriod = x.lines.filter(l => l.date >= x.from && l.date <= x.to);

  // ── cost of money per invoice, shared over its lines by their value
  const paysBy = new Map<number, PPayment[]>(); for (const p of x.payments) (paysBy.get(p.invoice_id) || paysBy.set(p.invoice_id, []).get(p.invoice_id)!).push(p);
  const invById = new Map(x.invoices.map(i => [i.id, i]));
  const invNet = new Map<number, number>();
  for (const l of inPeriod) if (l.inv !== null && l.net > 0) invNet.set(l.inv, (invNet.get(l.inv) || 0) + l.net);
  const invMoney = new Map<number, { cost: number; weighted: number; amount: number }>();
  for (const id of invNet.keys()) {
    const inv = invById.get(id); if (!inv) continue;
    const t = invoiceDays(inv, paysBy.get(id) || [], x.today);
    invMoney.set(id, { cost: t.weighted * rate, weighted: t.weighted, amount: t.amount });
  }

  // ── per line: its share of everything
  type Cell = Costs & { net: number; cost_known: boolean; weighted: number; amount: number; client: string; client_key: string; key: string; item: string; rep: string };
  const cells: Cell[] = inPeriod.map(l => {
    const share = l.inv !== null && l.net > 0 ? l.net / (invNet.get(l.inv) || 1) : 0, m = l.inv !== null ? invMoney.get(l.inv) : undefined;
    return { ...zero(), net: l.net, cogs: l.cogs ?? 0, cost_known: l.cogs !== null || l.net <= 0, comm: l.net * (x.comm[l.key] || 0) / 100,
      money: m ? m.cost * share : 0, weighted: m ? m.weighted * share : 0, amount: m ? m.amount * share : 0,
      client: l.client, client_key: l.client_id !== null ? `c${l.client_id}` : `n${l.client}`, key: l.key, item: l.item, rep: x.owners[l.key] || NO_REP };
  });

  // ── deals: to the deal's customers by their sales in the period, and within a customer to its products the same way
  const unassigned = zero();
  const byClient = new Map<string, Cell[]>(); for (const c of cells) (byClient.get(c.client_key) || byClient.set(c.client_key, []).get(c.client_key)!).push(c);
  const spread = (target: Cell[], amount: number, field: "deals" | "samples" | "promo") => {
    const pos = target.filter(c => c.net > 0), sum = pos.reduce((t, c) => t + c.net, 0);
    if (!(sum > 0)) return false;
    for (const c of pos) c[field] += amount * c.net / sum;
    return true;
  };
  for (const d of x.deals) {
    const cost = d.cost * dealShare(d, x.from, x.to); if (!(cost > 0)) continue;
    if (!spread(d.client_ids.flatMap(id => byClient.get(`c${id}`) || []), cost, "deals")) unassigned.deals += cost;
  }

  // ── samples: to the customer when known, else among the customers who received that product in visits, else to the product only
  const byProduct = new Map<number, Cell[]>(); for (const c of cells) { const p = pid(c.key); if (p !== null) (byProduct.get(p) || byProduct.set(p, []).get(p)!).push(c); }
  const shares = new Map<number, Map<number, number>>();
  for (const s of x.sample_shares) { const m = shares.get(s.product_id) || shares.set(s.product_id, new Map()).get(s.product_id)!; m.set(s.client_id, (m.get(s.client_id) || 0) + s.units); }
  const productOnly = new Map<number, number>();
  const toClient = (product: number, client: number, cost: number) => {
    const own = (byClient.get(`c${client}`) || []).filter(c => pid(c.key) === product);
    if (spread(own, cost, "samples") || spread(byClient.get(`c${client}`) || [], cost, "samples")) return;
    productOnly.set(product, (productOnly.get(product) || 0) + cost);
  };
  for (const s of x.samples) {
    if (!(s.cost > 0)) continue;
    if (s.client_id !== null) { toClient(s.product_id, s.client_id, s.cost); continue; }
    const sh = shares.get(s.product_id), units = sh ? [...sh.values()].reduce((t, u) => t + u, 0) : 0;
    if (sh && units > 0) for (const [client, u] of sh) toClient(s.product_id, client, s.cost * u / units);
    else productOnly.set(s.product_id, (productOnly.get(s.product_id) || 0) + s.cost);
  }

  // ── promo: the rep's spending over the rep's products by their sales
  const promoProduct = new Map<string, number>(); let promoNoSales = 0;
  const repPromo = new Map<string, number>(); for (const p of x.promo) repPromo.set(p.rep, (repPromo.get(p.rep) || 0) + p.amount);
  for (const [rep, amount] of repPromo) {
    const own = cells.filter(c => c.rep === rep && c.net > 0), sum = own.reduce((t, c) => t + c.net, 0);
    if (!(sum > 0)) { promoNoSales += amount; continue; }
    const by = new Map<string, number>(); for (const c of own) by.set(c.key, (by.get(c.key) || 0) + c.net);
    for (const [k, n] of by) promoProduct.set(k, (promoProduct.get(k) || 0) + amount * n / sum);
  }

  // ── group
  const group = (keyOf: (c: Cell) => string, nameOf: (c: Cell) => string) => {
    const m = new Map<string, Acc>();
    for (const c of cells) {
      const k = keyOf(c), a = m.get(k) || m.set(k, { ...zero(), name: nameOf(c), net: 0, cost_known: true, weighted: 0, amount: 0 }).get(k)!;
      a.net += c.net; a.weighted += c.weighted; a.amount += c.amount; if (!c.cost_known) a.cost_known = false;
      for (const f of COSTS) a[f] += c[f];
    }
    return m;
  };
  const clients = group(c => c.client_key, c => c.client);
  unassigned.samples += [...productOnly.values()].reduce((t, v) => t + v, 0);
  unassigned.promo += [...promoProduct.values()].reduce((t, v) => t + v, 0) + promoNoSales;

  const products = group(c => c.key, c => c.item);
  const addProduct = (k: string, name: string) => products.get(k) || products.set(k, { ...zero(), name, net: 0, cost_known: true, weighted: 0, amount: 0 }).get(k)!;
  for (const [p, cost] of productOnly) addProduct(`p${p}`, x.names[`p${p}`] || `صنف ${p}`).samples += cost;
  for (const [k, cost] of promoProduct) addProduct(k, k).promo += cost;

  const reps = new Map<string, Acc>();
  const ownerOf = (k: string) => x.owners[k] || NO_REP;
  for (const [k, a] of products) {
    const r = reps.get(ownerOf(k)) || reps.set(ownerOf(k), { ...zero(), name: ownerOf(k), net: 0, cost_known: true, weighted: 0, amount: 0 }).get(ownerOf(k))!;
    r.net += a.net; r.weighted += a.weighted; r.amount += a.amount; if (!a.cost_known) r.cost_known = false;
    for (const f of COSTS) r[f] += a[f];
  }
  if (promoNoSales > 0) for (const [rep, amount] of repPromo) if (!cells.some(c => c.rep === rep && c.net > 0)) {
    const r = reps.get(rep) || reps.set(rep, { ...zero(), name: rep, net: 0, cost_known: true, weighted: 0, amount: 0 }).get(rep)!; r.promo += amount;
  }

  const finish = (m: Map<string, Acc>, unassignedCosts: Costs): ProfitView => {
    const rows = [...m.entries()].map(([key, a]) => row(key, a, x.opex_pct)).filter(r => r.net !== 0 || COSTS.some(f => r[f] !== 0)).sort((a, b) => b.profit - a.profit);
    const t: Acc = { ...zero(), name: "الإجمالي", net: 0, cost_known: true, weighted: 0, amount: 0 };
    for (const a of m.values()) { t.net += a.net; t.weighted += a.weighted; t.amount += a.amount; if (!a.cost_known) t.cost_known = false; for (const f of COSTS) t[f] += a[f]; }
    for (const f of COSTS) t[f] += unassignedCosts[f];
    return { rows, total: row("total", t, x.opex_pct), unassigned: round(unassignedCosts) };
  };
  // a deal whose customers bought nothing in the period is a cost of no product either: the same line in every view, so the totals agree
  const dealsOnly = { ...zero(), deals: unassigned.deals };
  return { clients: finish(clients, unassigned), products: finish(products, { ...dealsOnly, promo: promoNoSales }), reps: finish(reps, dealsOnly),
    money_pct: x.money_pct, opex_pct: r2(x.opex_pct), slow_days: SLOW_DAYS };
}
export type RealProfit = ReturnType<typeof realProfit>;

const round = (c: Costs): Costs => Object.fromEntries(COSTS.map(f => [f, r2(c[f])])) as Costs;

function row(key: string, a: Acc, opexPct: number): ProfitRow {
  const c = round(a), profit = r2(a.net - COSTS.reduce((t, f) => t + a[f], 0));
  const margin = a.net > 0 ? r2(profit / a.net * 100) : null, d = a.amount > 0 ? Math.round(a.weighted / a.amount) : null;
  let level: Level = "ok", why = "";
  if (profit < 0) { level = "loss"; why = `${biggest(a)} أكبر مما يتركه البيع.`; }
  else if (margin !== null && margin < opexPct) { level = "weak"; why = `يربح ${margin}% من مبيعاته، وهذا أقل من نصيبه من المصروفات العامة (${r2(opexPct)}% من المبيعات).`; }
  else if (d !== null && d > SLOW_DAYS) { level = "slow"; why = `يُحصَّل بعد ${d} يوماً في المتوسط، وكلّف ذلك ${Math.round(a.money).toLocaleString("en-US")} ر.س من تكلفة الأموال.`; }
  if (!a.cost_known) why = `${why ? why + " " : ""}تكلفة بعض الأصناف غير معروفة، فيظهر الربح أعلى من حقيقته.`.trim();
  return { key, name: a.name, net: r2(a.net), ...c, profit, margin, days: d, cost_known: a.cost_known, level, why };
}

const LABEL: Record<keyof Costs, string> = { cogs: "تكلفة البضاعة", samples: "العينات", deals: "حوافز الاتفاقيات", comm: "العمولة", promo: "الصرف الترويجي", money: "تكلفة الأموال" };
/** The cost that weighs most on a losing line, to say why it loses. */
function biggest(a: Costs) {
  const extra = COSTS.filter(f => f !== "cogs").sort((x, y) => a[y] - a[x])[0];
  return a[extra] > 0 ? `تكلفة البضاعة مع ${LABEL[extra]}` : LABEL.cogs;
}
