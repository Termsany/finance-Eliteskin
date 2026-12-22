import { parseSpread, spreadEntries } from "@/lib/period-tools";
import { query } from "@/lib/db";
import { toFixed, type AppExpense } from "@/lib/app-expenses";

import { riyadhToday } from "@/lib/riyadh-day";
import { linkedTotals, parseStore } from "@/lib/opex-budget";
import { addDays, addMonths, r2, toHalalas } from "@/lib/fmt";
import { alignToBalance, NO_DOC } from "@/lib/fin-books";
import { ladder, neededMargin, type ProductPrefs } from "@/lib/pricing";
export { riyadhToday };

/* ───────────────────────── Types ───────────────────────── */
export type Line = { product_id: number | null; item: string; quantity: number; net: number; tax: number };
export type Doc = { id: number; no: string; date: string; due_days: number; party_id: number | null; party: string; city: string; branch: string;
  payment_status: number; net: number; tax: number; total: number; paid: number; unpaid: number; refund: number; lines: Line[];
  /** the document's currency when not riyals (amounts already converted with `fx`); `fx` null = no rate known, left unconverted */
  currency?: string; fx?: number | null };
export type Product = { id: number; name: string; code: string; list_price: number; buy_price: number; average_cost: number; min_price: number | null; stock: number; active: boolean };
/** One sold (or, negative, returned) invoice line with its cost at the sale date; `cogs` null = cost unknown. */
export type ProfitLine = { inv: number | null; date: string; client_id: number | null; client: string; key: string; product_id: number | null; item: string; net: number; cogs: number | null;
  /** units (negative on a return) */
  qty?: number };
export type Payment = { date: string; amount: number; client_id: number | null };
export type Entry = { id: number; kind: "expense" | "income"; date: string; amount: number; tax: number; account_id: number | null; vendor: string; note: string };
export type Account = { id: number; code: string; name: string };
export type Treatment = "opex" | "cogs" | "exclude";
export type Fixed = { id: string; name: string; category: string; monthly_amount: number; start_month: string; end_month: string | null; notes: string; type: "fixed" | "temp" };
export type Settings = { target_gross_margin: number; target_net_margin: number; books_start?: string | null;
  /** the owner's figure for the usual monthly operating expenses (saved with the cash forecast); null = Daftra's recent average */
  usual_opex?: number | null;
  /** the approved expense budget's total by month, when the owner links it to the plans: it replaces the usual expenses */
  budget_opex?: Record<string, number>;
  /** product data counts from this date: older products are only sold until their stock runs out (never reordered) */
  products_start?: string | null;
  /** per product: shipping/customs %, rep commission %, max customer discount %, pack size (saved from the products page) */
  prefs?: Record<string, ProductPrefs>;
  /** riyals per unit of a foreign currency, used when Daftra gave no rate on the document (the dollar is pegged at 3.75) */
  fx_rates?: Record<string, number> };
/** P&L and audits only count from the books start date; receivables/payables keep every open document. */
export function clampRange(inp: Pick<Input, "settings">, from: string, to: string): [string, string] {
  const st = inp.settings.books_start || "";
  return [st && from < st ? st : from, to];
}
/**
 * The balance on a party's own account in Daftra (debit − credit, as the journal mirror holds it): the account linked to a
 * customer or supplier (`entity_id`), or an unlinked account a party is matched to by its exact name, as its statement does.
 */
export type LedgerBalance = { kind: "client" | "supplier" | null; entity_id: number | null; name: string; net: number };
export type Input = { sales: Doc[]; purchases: Doc[]; products: Product[]; payments: Payment[]; returns?: Payment[]; supplier_returns?: Payment[]; openings?: Array<{ id: number; name: string; amount: number; date: string }>; ledger?: LedgerBalance[]; credits?: { sale: Credit[]; purchase: Credit[] }; entries: Entry[]; accounts: Account[]; overrides: Record<number, Treatment>; fixed: Fixed[]; settings: Settings; today: string };

/* ───────────────────────── helpers ───────────────────────── */
const month = (d: string) => d.slice(0, 7);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
export const norm = (s: string) => s.toLowerCase().replace(/[\s\-_()]+/g, " ").replace(/\s+/g, " ").trim();
/** Share of a document still standing after refunds (fully refunded → 0). */
const keep = (d: Doc) => d.payment_status === 3 ? 0 : d.total > 0 ? Math.max(0, 1 - d.refund / d.total) : 1;
export function monthsBetween(from: string, to: string) { const out: string[] = []; let [y, m] = from.slice(0, 7).split("-").map(Number); const [ty, tm] = to.slice(0, 7).split("-").map(Number); while ((y < ty || (y === ty && m <= tm)) && out.length < 120) { out.push(`${y}-${String(m).padStart(2, "0")}`); if (m === 12) { y++; m = 1; } else m++; } return out; }
export function bucket(daysPastDue: number) { return daysPastDue <= 0 ? "current" : daysPastDue <= 30 ? "1-30" : daysPastDue <= 60 ? "31-60" : daysPastDue <= 90 ? "61-90" : "90+"; }

/**
 * Per-customer credit that Daftra received but did not apply to any invoice (so the invoices still read unpaid):
 * total client payments minus the paid part Daftra recorded on the invoices. Positive only.
 * Keyed by `id:<customer id>` (see `partyKey`) so two customers sharing a name never share a credit.
 */
export const partyKey = (d: Pick<Doc, "party_id" | "party">) => d.party_id != null ? `id:${Number(d.party_id)}` : `n:${d.party}`;
export function unallocatedCredit(sales: Doc[], payments: Array<{ amount: number; client_id: number | string | null }>) {
  // client_id comes from Postgres as a string (bigint) while party_id is a number — coerce both so the keys match
  const ids = new Set<number>();
  for (const d of sales) if (d.party_id != null) ids.add(Number(d.party_id));
  const paid = new Map<number, number>(), alloc = new Map<number, number>();
  for (const p of payments) if (p.client_id != null && p.client_id !== "") { const id = Number(p.client_id); if (Number.isFinite(id)) paid.set(id, (paid.get(id) || 0) + p.amount); }
  for (const d of sales) if (d.party_id != null) alloc.set(Number(d.party_id), (alloc.get(Number(d.party_id)) || 0) + Math.max(0, d.total - d.refund - d.unpaid));
  const credit = new Map<string, number>();
  for (const id of ids) { const c = (paid.get(id) || 0) - (alloc.get(id) || 0); if (c > 0.01) credit.set(`id:${id}`, Math.round(c * 100) / 100); }
  return credit;
}
export const BUCKETS = ["current", "1-30", "31-60", "61-90", "90+"] as const;
/**
 * A document in a currency with no known rate (see `toRiyals`): its amounts are still in that currency, so it is left out of
 * every riyal figure — the period's totals, the moving-average cost and stock value, landed costs, receivables, payables and
 * the advisor's baseline — and listed for the owner (`fx.missing`) until a rate is entered. Its quantities still move stock.
 */
export const unconverted = (d: Pick<Doc, "currency" | "fx">) => !!d.currency && !d.fx;

/** Account treatment: explicit override, else chart-of-accounts code (51xx = cost of sales, 5xxx = operating expense, anything else — treasury, partner, VAT, custody, clients — is not a P&L expense). */
export function treatment(acc: Account | undefined, overrides: Record<number, Treatment>): Treatment {
  if (acc && overrides[acc.id]) return overrides[acc.id];
  if (!acc) return "opex";
  if (acc.code.startsWith("51")) return "cogs";
  if (acc.code.startsWith("5")) return "opex";
  return "exclude";
}

/** A return (credit note / refund receipt) with its own date and lines; `orig_id` is the invoice it returns when Daftra links it. */
export type Credit = { id: number; date: string; party_id: number | null; party: string; orig_id: number | null; net: number; tax: number; total: number; lines: Line[];
  /** as on `Doc`, after `creditsToRiyals`: undefined = riyals; `fx` null = unit or rate unknown — needs review, kept out of riyal totals */
  currency?: string; fx?: number | null };
type Returns = { f: (d: Doc) => number; credits: Credit[]; byDoc: (d: Pick<Doc, "party_id" | "party">) => boolean };

/**
 * Where a party's returns are taken from. When its return documents cover every refund Daftra recorded on its invoices, the
 * invoices count in full on their own date and each return comes off on its date, for the products actually returned
 * (returns not tied to an invoice included). Otherwise (a return document Daftra wouldn't give in detail) the older treatment
 * stays for that party: each invoice counts net of its refund share.
 */
export function returnsByDoc(docs: Doc[], credits: Credit[]): Returns {
  const refunds = new Map<string, number>(), back = new Map<string, number>();
  for (const d of docs) if (d.refund > 0) refunds.set(partyKey(d), (refunds.get(partyKey(d)) || 0) + d.refund);
  for (const c of credits) if (c.lines.length) back.set(partyKey(c), (back.get(partyKey(c)) || 0) + c.total);
  const use = new Set([...back].filter(([k, v]) => v >= (refunds.get(k) || 0) - 1).map(([k]) => k));
  return { f: d => use.has(partyKey(d)) ? 1 : keep(d), credits: credits.filter(c => use.has(partyKey(c))), byDoc: d => use.has(partyKey(d)) };
}
/**
 * The cost that comes back with a return Daftra gave without lines: the original invoice's cost, by the share returned
 * (0 when the return has lines, which carry their own cost, or no invoice to read it from).
 */
function linelessCost(r: Credit, byId: Map<number, Doc>, costOn: (l: Line, date: string) => number | null) {
  const o = r.orig_id ? byId.get(r.orig_id) : undefined;
  if (r.lines.length || !o || !(o.net > 0)) return 0;
  let c = 0; for (const l of o.lines) { const u = costOn(l, o.date); if (u !== null) c += l.quantity * u; }
  return c * Math.max(0, Math.min(1, r.net / o.net));
}
const NO_RETURNS: Returns = { f: keep, credits: [], byDoc: () => false };

/** Costs of bringing goods in (freight, customs, clearance) booked to cost-of-sales accounts: they belong to the stock they came with. */
export const LANDED = /شحن|جمارك|جمرك|تخليص|نقل|رسوم استيراد|freight|customs|shipping|clearance/i;
/** VAT paid at customs on imported goods: input tax the company reclaims, not a cost. */
export const IMPORT_VAT = /ضريبة[^,،]*(استيراد|جمرك|جمارك)|(استيراد|جمرك|جمارك)[^,،]*ضريبة|import vat|vat[^,]*(import|customs)/i;
/**
 * Spreads each landed-cost payment over the purchases it most likely belongs to: those of the same month by value, else the
 * latest purchase in the 60 days before it. A payment with no purchase to go to stays a cost of the month it was paid.
 */
export function allocateLanded(inp: Pick<Input, "purchases" | "entries" | "accounts" | "overrides">) {
  const accById = new Map(inp.accounts.map(a => [a.id, a]));
  const byDoc = new Map<number, number>(), used = new Set<number>();
  const docs = inp.purchases.filter(d => d.net > 0 && !unconverted(d)).sort((a, b) => a.date.localeCompare(b.date));
  for (const e of inp.entries) {
    if (e.kind !== "expense" || !(e.amount > 0)) continue;
    const acc = e.account_id ? accById.get(e.account_id) : undefined;
    const text = acc ? acc.name + " " + (e.note || "") : "";
    if (!acc || treatment(acc, inp.overrides) !== "cogs" || !LANDED.test(text) || IMPORT_VAT.test(text)) continue;
    let to = docs.filter(d => d.date.slice(0, 7) === e.date.slice(0, 7));
    if (!to.length) { const prev = docs.filter(d => d.date <= e.date && d.date >= addDays(e.date, -60)); to = prev.length ? [prev[prev.length - 1]] : []; }
    if (!to.length) continue;
    const base = to.reduce((t, d) => t + d.net, 0);
    for (const d of to) byDoc.set(d.id, (byDoc.get(d.id) || 0) + e.amount * d.net / base);
    used.add(e.id);
  }
  return { byDoc, used };
}

/**
 * Cost per product (net of VAT, after discounts and returns, with landed costs), as a perpetual moving average like Daftra's:
 * each purchase is averaged with the stock still on hand, and each sale takes units out at the average of its day — so a
 * later purchase never changes the cost of earlier sales, and stock sold before a purchase doesn't dilute the new price.
 * A sale before the first recorded purchase (opening stock) takes the first purchase's cost; without purchases, the product card.
 * `costOn(line, day)` is the average on that day; `cost(line)` the average at `upTo` (pricing and stock value).
 * A purchase with no exchange rate (`unconverted`) is left out: its units are then stock no recorded purchase explains, valued
 * like opening stock at the cost already known (the first riyal purchase, else the product card), or unknown when there is none.
 */
export function costBasis(allPurchases: Doc[], products: Product[], upTo: string, R: Returns = NO_RETURNS,
  opt: { sales?: Doc[]; RS?: Returns; landed?: Map<number, number> } = {}) {
  const purchases = allPurchases.filter(d => !unconverted(d));
  const byKey = new Map<string, { qty: number; net: number; last?: { date: string; unit: number; supplier: string } }>();
  const hist = new Map<string, Array<{ date: string; avg: number }>>();
  const stock = new Map<string, { qty: number; avg: number }>();
  const nameToId = new Map<string, number>(); for (const p of products) nameToId.set(norm(p.name), p.id);
  const keyOf = (l: Line) => l.product_id ? `p${l.product_id}` : nameToId.has(norm(l.item)) ? `p${nameToId.get(norm(l.item))}` : `n${norm(l.item)}`;
  const RS = opt.RS || NO_RETURNS;
  type Ev = { date: string; o: number; run: () => void };
  const ev: Ev[] = [];
  const st = (k: string) => stock.get(k) || stock.set(k, { qty: 0, avg: 0 }).get(k)!;
  const mark = (k: string, date: string, avg: number) => {
    const h = hist.get(k) || hist.set(k, []).get(k)!;
    if (h.length && h[h.length - 1].date === date) h[h.length - 1].avg = avg; else h.push({ date, avg });
  };
  for (const d of purchases) ev.push({ date: d.date, o: 0, run: () => {
    const f = R.f(d), extra = opt.landed?.get(d.id) || 0, base = d.lines.reduce((t, l) => t + (l.quantity > 0 ? l.net : 0), 0);
    for (const l of d.lines) {
      if (!(l.quantity > 0)) continue;
      const k = keyOf(l), q = l.quantity * f, v = l.net * f + (base > 0 ? extra * l.net / base : 0);
      const b = byKey.get(k) || { qty: 0, net: 0 }; b.qty += q; b.net += l.net * f; b.last = { date: d.date, unit: l.net / l.quantity, supplier: d.party }; byKey.set(k, b);
      if (!(q > 0)) continue;
      const s = st(k);
      s.avg = s.qty > 0 ? (s.qty * s.avg + v) / (s.qty + q) : v / q; s.qty += q; mark(k, d.date, s.avg);
    }
  } });
  for (const c of R.credits) ev.push({ date: c.date, o: 1, run: () => {
    for (const l of c.lines) {
      const k = keyOf(l), s = stock.get(k); if (!s || !(l.quantity > 0)) continue;
      const left = s.qty - l.quantity;
      if (left > 0) s.avg = Math.max(0, (s.qty * s.avg - l.net) / left);
      s.qty = left; mark(k, c.date, s.avg);
    }
  } });
  for (const d of opt.sales || []) ev.push({ date: d.date, o: 2, run: () => { const f = RS.f(d); for (const l of d.lines) if (l.quantity > 0) st(keyOf(l)).qty -= l.quantity * f; } });
  for (const c of RS.credits) ev.push({ date: c.date, o: 3, run: () => { for (const l of c.lines) if (l.quantity > 0) st(keyOf(l)).qty += l.quantity; } });
  // Opening stock: units Daftra holds that no purchase on record explains (stock brought in before the books, or added by
  // an inventory adjustment). Without them the average restarts at each purchase's price once the recorded purchases are
  // sold. Opening quantity = stock today − every recorded movement; it enters at the first purchase's price (the closest
  // known cost), else the product card's.
  if (opt.sales) {
    const moved = new Map<string, number>(), first = new Map<string, { date: string; unit: number }>();
    const add = (k: string, q: number) => moved.set(k, (moved.get(k) || 0) + q);
    for (const d of purchases) { const f = R.f(d); for (const l of d.lines) if (l.quantity > 0) { const k = keyOf(l); add(k, l.quantity * f);
      if (l.net > 0 && (!first.has(k) || first.get(k)!.date > d.date)) first.set(k, { date: d.date, unit: l.net / l.quantity }); } }
    for (const c of R.credits) for (const l of c.lines) if (l.quantity > 0) add(keyOf(l), -l.quantity);
    for (const d of opt.sales) { const f = RS.f(d); for (const l of d.lines) if (l.quantity > 0) add(keyOf(l), -l.quantity * f); }
    for (const c of RS.credits) for (const l of c.lines) if (l.quantity > 0) add(keyOf(l), l.quantity);
    for (const p of products) {
      const k = `p${p.id}`, opening = (p.stock || 0) - (moved.get(k) || 0);
      const unit = first.get(k)?.unit ?? (p.average_cost > 0 ? p.average_cost : p.buy_price > 0 ? p.buy_price : 0);
      if (opening >= 0.5 && unit > 0) { stock.set(k, { qty: opening, avg: unit }); mark(k, "0000-00-00", unit); }
    }
  }
  for (const e of ev.filter(x => x.date <= upTo).sort((a, b) => a.date.localeCompare(b.date) || a.o - b.o)) e.run();

  const card = (l: Line): number | null => {
    const p = l.product_id ? products.find(q => q.id === l.product_id) : products.find(q => norm(q.name) === norm(l.item));
    if (p && p.average_cost > 0) return p.average_cost; if (p && p.buy_price > 0) return p.buy_price; return null;
  };
  const cost = (l: Line): number | null => { const h = hist.get(keyOf(l)); const x = h && [...h].reverse().find(p => p.avg > 0); return x ? x.avg : card(l); };
  const costOn = (l: Line, date: string): number | null => {
    const h = hist.get(keyOf(l)); if (!h?.length) return card(l);
    let lo = 0, hi = h.length - 1, at = 0;   // the last point on or before `date` (the first one when the sale came earlier)
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (h[mid].date <= date) { at = mid; lo = mid + 1; } else hi = mid - 1; }
    for (let i = at; i >= 0; i--) if (h[i].avg > 0) return h[i].avg;
    for (const x of h) if (x.avg > 0) return x.avg;
    return card(l);
  };
  return { byKey, keyOf, cost, costOn, onHand: (l: Line) => stock.get(keyOf(l))?.qty ?? 0 };
}

/* ───────────────────────── Main engine ───────────────────────── */
/** a credit note whose unit or rate is unknown is not mixed into riyal figures (the invoice's own refund share stands in) */
const okC = (c: Credit) => c.fx !== null;
/**
 * Returns, landed costs and the moving-average cost up to `upTo`, from the documents that are in riyals: one definition for
 * the period's figures and the advisor's baseline, so both leave out the same unconverted documents and credit notes.
 */
function riyalBasis(inp: Input, upTo: string) {
  const RS = returnsByDoc(inp.sales.filter(d => !unconverted(d)), (inp.credits?.sale || []).filter(okC));
  const RP = returnsByDoc(inp.purchases.filter(d => !unconverted(d)), (inp.credits?.purchase || []).filter(okC));
  const landed = allocateLanded(inp);
  const cb = costBasis(inp.purchases, inp.products, upTo, RP, { sales: inp.sales, RS, landed: landed.byDoc });
  return { RS, RP, landed, cb };
}
export function computeFinance(inp: Input, from0: string, to: string) {
  const [from] = clampRange(inp, from0, to), booksStart = inp.settings.books_start || null;
  const inR = (d: string) => d >= from && d <= to;
  const months = monthsBetween(from, to);
  const accById = new Map(inp.accounts.map(a => [a.id, a]));
  const badC = [...(inp.credits?.sale || []), ...(inp.credits?.purchase || [])].filter(c => !okC(c) && inR(c.date));
  const { RS, RP, landed, cb } = riyalBasis(inp, to);
  const saleDate = new Map(inp.sales.map(d => [d.id, d.date]));
  const saleById = new Map(inp.sales.map(d => [d.id, d]));
  const M = new Map(months.map(m => [m, { m, sales: 0, cogs: 0, opex: 0, other: 0, purchases: 0, collected: 0, invoices: 0, vat_out: 0, vat_in: 0 }]));

  // ── sales & COGS
  const sales = inp.sales.filter(d => inR(d.date) && !unconverted(d));
  const prod = new Map<string, { key: string; name: string; qty: number; net: number; cogs: number; costKnown: boolean; invoices: Set<number> }>();
  const clients = new Map<string, { name: string; city: string; net: number; n: number; last: string }>();
  // every sold line and every returned line, with its cost at the sale date: the input of «الربح الحقيقي» (src/lib/profitability.ts)
  const profit_lines: ProfitLine[] = [];
  let salesNet = 0, salesTax = 0, salesTotal = 0, refunds = 0, cogs = 0, knownNet = 0, lineNet = 0;
  const sold: Array<{ id: number; no: string; date: string; party: string; key: string; item: string; qty: number; price: number; cost: number | null }> = [];
  const client = (party: string, city: string) => clients.get(party) || clients.set(party, { name: party, city, net: 0, n: 0, last: "" }).get(party)!;
  for (const d of sales) {
    const f = RS.f(d), mm = M.get(month(d.date));
    salesNet += d.net * f; salesTax += d.tax * f; salesTotal += d.total; if (!RS.byDoc(d)) refunds += d.refund;
    if (!d.lines.length) lineNet += d.net * f;   // no lines: its cost cannot be known, so it counts against the cost coverage
    if (mm) { mm.sales += d.net * f; mm.invoices++; mm.vat_out += d.tax * f; }
    const c = client(d.party, d.city); c.net += d.net * f; c.n++; if (d.date > c.last) c.last = d.date;
    for (const l of d.lines) {
      const k = cb.keyOf(l), unit = cb.costOn(l, d.date), q = l.quantity * f, n = l.net * f;
      const p = prod.get(k) || { key: k, name: l.item, qty: 0, net: 0, cogs: 0, costKnown: true, invoices: new Set<number>() };
      p.qty += q; p.net += n; p.invoices.add(d.id); lineNet += n;
      if (f > 0 && l.quantity > 0 && l.net > 0) sold.push({ id: d.id, no: d.no, date: d.date, party: d.party, key: k, item: l.item, qty: q, price: l.net / l.quantity, cost: unit });
      if (unit !== null) { p.cogs += q * unit; cogs += q * unit; knownNet += n; if (mm) mm.cogs += q * unit; } else if (q > 0) p.costKnown = false;
      if (n !== 0) profit_lines.push({ inv: d.id, date: d.date, client_id: d.party_id, client: d.party, key: k, product_id: l.product_id, item: l.item, net: n, cogs: unit === null ? null : q * unit, qty: q });
      prod.set(k, p);
    }
  }
  // returns: off the month they happened in, for the products returned, at the cost they were sold at
  for (const r of RS.credits) {
    if (!inR(r.date)) continue;
    const mm = M.get(month(r.date)), c = client(r.party, "");
    salesNet -= r.net; salesTax -= r.tax; refunds += r.total; c.net -= r.net;
    if (mm) { mm.sales -= r.net; mm.vat_out -= r.tax; }
    const at = (r.orig_id && saleDate.get(r.orig_id)) || r.date;
    const back = linelessCost(r, saleById, cb.costOn); if (back) { cogs -= back; if (mm) mm.cogs -= back; }
    for (const l of r.lines) {
      const k = cb.keyOf(l), unit = cb.costOn(l, at);
      const p = prod.get(k) || { key: k, name: l.item, qty: 0, net: 0, cogs: 0, costKnown: true, invoices: new Set<number>() };
      p.qty -= l.quantity; p.net -= l.net; lineNet -= l.net;
      if (unit !== null) { p.cogs -= l.quantity * unit; cogs -= l.quantity * unit; knownNet -= l.net; if (mm) mm.cogs -= l.quantity * unit; }
      if (l.net !== 0) profit_lines.push({ inv: r.orig_id, date: r.date, client_id: r.party_id, client: r.party, key: k, product_id: l.product_id, item: l.item, net: -l.net, cogs: unit === null ? null : -l.quantity * unit, qty: -l.quantity });
      prod.set(k, p);
    }
  }

  // ── purchases
  const purchases = inp.purchases.filter(d => inR(d.date) && !unconverted(d));
  const pprod = new Map<string, { key: string; name: string; qty: number; net: number }>();
  const suppliers = new Map<string, { name: string; net: number; total: number; n: number }>();
  let purNet = 0, purTax = 0, purTotal = 0;
  for (const d of purchases) {
    const f = RP.f(d); purNet += d.net * f; purTax += d.tax * f; purTotal += d.total * f;
    const mm = M.get(month(d.date)); if (mm) { mm.purchases += d.net * f; mm.vat_in += d.tax * f; }
    const s = suppliers.get(d.party) || { name: d.party, net: 0, total: 0, n: 0 }; s.net += d.net * f; s.total += d.total * f; s.n++; suppliers.set(d.party, s);
    for (const l of d.lines) { const k = cb.keyOf(l); const p = pprod.get(k) || { key: k, name: l.item, qty: 0, net: 0 }; p.qty += l.quantity * f; p.net += l.net * f; pprod.set(k, p); }
  }
  // purchase returns: off the month they happened in (and their input VAT with them)
  for (const r of RP.credits) {
    if (!inR(r.date)) continue;
    purNet -= r.net; purTax -= r.tax; purTotal -= r.total;
    const mm = M.get(month(r.date)); if (mm) { mm.purchases -= r.net; mm.vat_in -= r.tax; }
    const s = suppliers.get(r.party) || { name: r.party, net: 0, total: 0, n: 0 }; s.net -= r.net; s.total -= r.total; suppliers.set(r.party, s);
    for (const l of r.lines) { const k = cb.keyOf(l); const p = pprod.get(k) || { key: k, name: l.item, qty: 0, net: 0 }; p.qty -= l.quantity; p.net -= l.net; pprod.set(k, p); }
  }

  // ── expenses / other income (Daftra), classified by chart of accounts
  const accAgg = new Map<string, { account_id: number | null; code: string; name: string; treatment: Treatment; amount: number; n: number }>();
  let opex = 0, cogsExtra = 0, other = 0, expTax = 0, importVat = 0, expStd = 0, incTax = 0, incStd = 0;
  const entries = inp.entries.filter(e => inR(e.date)).map(e => {
    const acc = e.account_id ? accById.get(e.account_id) : undefined;
    if (e.kind === "income") {
      const isOther = !!acc && acc.code.startsWith("42");
      if (isOther) { other += e.amount; const mm = M.get(month(e.date)); if (mm) mm.other += e.amount; }
      // a taxed income voucher carries output VAT like a sale
      if (e.tax > 0) { incTax += e.tax; incStd += e.amount; const mm = M.get(month(e.date)); if (mm) mm.vat_out += e.tax; }
      return { ...e, account: acc?.name || "—", code: acc?.code || "", treatment: (isOther ? "other_income" : "exclude") as string };
    }
    const mm0 = M.get(month(e.date));
    if (IMPORT_VAT.test((acc?.name || "") + " " + (e.note || ""))) {
      importVat += e.amount + e.tax; if (mm0) mm0.vat_in += e.amount + e.tax;
      return { ...e, account: acc?.name || "بدون حساب", code: acc?.code || "", treatment: "import_vat" as string };
    }
    const t = treatment(acc, inp.overrides);
    if (e.tax > 0) expStd += (e as { whole?: number }).whole ?? e.amount;   // a spread payment's tax sits on its first part: the whole amount goes with it; every taxed payment is a standard-rated purchase on the return, an asset or a prepayment included
    const key = String(e.account_id ?? "none");
    const a = accAgg.get(key) || { account_id: e.account_id, code: acc?.code || "", name: acc?.name || "بدون حساب", treatment: t, amount: 0, n: 0 };
    a.amount += e.amount; a.n++; accAgg.set(key, a);
    const mm = M.get(month(e.date));
    if (t === "opex") { opex += e.amount; expTax += e.tax; if (mm) { mm.opex += e.amount; mm.vat_in += e.tax; } }
    // landed costs went into the stock they came with (cost of goods follows the sale); the rest is a cost of this month
    if (t === "cogs" && !landed.used.has(e.id)) { cogsExtra += e.amount; if (mm) mm.cogs += e.amount; }
    if (t === "cogs") { expTax += e.tax; if (mm) mm.vat_in += e.tax; }
    // a taxed payment kept out of the P&L (an asset bought, a prepayment…) still carries input VAT the company reclaims
    if (t === "exclude" && e.tax > 0) { expTax += e.tax; if (mm) mm.vat_in += e.tax; }
    return { ...e, account: acc?.name || "بدون حساب", code: acc?.code || "", treatment: t as string };
  });
  cogs += cogsExtra;
  const isMkt = (name: string) => /تسويق|دعاي|إعلان|اعلان|فعالي|معارض|marketing/i.test(name);
  const marketing = [...accAgg.values()].filter(a => a.treatment === "opex" && isMkt(a.name)).reduce((s, a) => s + a.amount, 0);

  // ── cash collected (customer payments)
  let collected = 0;
  for (const p of inp.payments) if (inR(p.date)) { collected += p.amount; const mm = M.get(month(p.date)); if (mm) mm.collected += p.amount; }

  // customers' unapplied credit: money received (client_payments) beyond what Daftra applied to their invoices.
  // Daftra leaves such a payment off the invoice's `unpaid`, so without this the balance stays overstated.
  // a customer's opening balance in Daftra counts as their oldest open item; a credit opening as credit
  const openDocs: Doc[] = (inp.openings || []).filter(o => o.amount > 0).map(o => ({ id: -o.id, no: "رصيد افتتاحي", date: o.date, due_days: 0, party_id: o.id, party: o.name, city: "", branch: "",
    payment_status: 0, net: o.amount, tax: 0, total: o.amount, paid: 0, unpaid: o.amount, refund: 0, lines: [] }));
  const arDocs = [...openDocs, ...inp.sales];
  const creditByParty = unallocatedCredit(arDocs, [...inp.payments, ...(inp.returns || []), ...(inp.openings || []).filter(o => o.amount < 0).map(o => ({ amount: -o.amount, client_id: o.id }))]);   // returns not tied to an invoice count as credit, not cash

  // ── receivables / payables (as of today, all open documents). `credit` (by party) is netted oldest-invoice-first.
  // each party's balance on its own account in Daftra, as its statement shows it (customer: debit − credit; supplier: credit − debit)
  const norm = (x: string) => x.replace(/\s+/g, " ").trim();
  const ledgerOf = (kind: "client" | "supplier") => {
    const sign = kind === "client" ? 1 : -1, byId = new Map<number, { name: string; net: number }>(), named = new Map<string, number[]>();
    for (const a of inp.ledger || []) {
      if (a.kind === kind && a.entity_id != null) { const o = byId.get(a.entity_id); byId.set(a.entity_id, { name: o?.name || a.name, net: r2((o?.net || 0) + sign * a.net) }); }
      else if (a.kind === null && a.entity_id == null && a.name.trim()) (named.get(norm(a.name)) || named.set(norm(a.name), []).get(norm(a.name))!).push(sign * a.net);
    }
    return { byId, get: (id: number | null, name: string) => (id != null ? byId.get(id)?.net : undefined) ?? (named.get(norm(name))?.length === 1 ? named.get(norm(name))![0] : undefined) };
  };
  const ageBook = (docs: Doc[], credit: Map<string, number> | undefined, kind: "client" | "supplier") => {
    const ledger = ledgerOf(kind);
    const parties = new Map<string, { id: number | null; name: string; unpaid: number; overdue: number; n: number; oldestDue: number; b: Record<string, number> }>();
    const totals: Record<string, number> = Object.fromEntries(BUCKETS.map(b => [b, 0]));
    const open: Array<{ id: number; no: string; date: string; party: string; party_id: number | null; unpaid: number; due: string; days: number }> = [];
    // group each party's open invoices, then subtract their credit oldest-due first
    // Group by party_id when available, fall back to party name
    const used = new Map<string, number>(), ledgerLeft = new Map<string, number>();
    const byParty = new Map<string, { name: string; id: number | null; list: Array<{ d: Doc; due: string; days: number }> }>();
    for (const d of docs) {
      if (unconverted(d)) continue;   // its open amount is not in riyals; the party's own account in Daftra (below) still has the last word
      if (!(d.unpaid > 0) || !(d.payment_status === 0 || d.payment_status === 1)) continue;
      const due = addDays(d.date, d.due_days), days = daysBetween(due, inp.today);
      const key = partyKey(d);
      const entry = byParty.get(key) || byParty.set(key, { name: d.party, id: d.party_id != null ? Number(d.party_id) : null, list: [] }).get(key)!;
      if (!entry.list.some(x => x.d.date > d.date)) entry.name = d.party; // the name on the newest invoice
      entry.list.push({ d, due, days });
    }
    // a party whose account carries a balance but no open document (an opening balance or a manual entry) is owed all the same
    for (const [id, a] of ledger.byId) if (a.net >= 0.01 && !byParty.has(`id:${id}`)) byParty.set(`id:${id}`, { name: a.name, id, list: [] });
    for (const [key, { name, id, list }] of byParty) {
      list.sort((a, b) => a.d.date.localeCompare(b.d.date) || a.due.localeCompare(b.due));   // oldest invoice date first
      let c = credit?.get(key) || 0; const c0 = c;
      let items: Array<{ id: number; no: string; date: string; due: string; days: number; unpaid: number }> = [];
      for (const { d, due, days } of list) {
        let u = d.unpaid;
        if (c > 0) { const used = Math.min(c, u); u = r2(u - used); c = r2(c - used); }
        if (u > 0) items.push({ id: d.id, no: d.no, date: d.date, due, days, unpaid: u });   // else fully covered by the party's credit
      }
      used.set(key, r2(c0 - c));
      // the party's own account in Daftra has the last word, as on its statement: what it holds beyond the open invoices
      // (a payment, return or debit note not applied to one) comes off the oldest; a balance beyond them is one more line
      const bal = ledger.get(id, name);
      if (bal !== undefined) {
        items = alignToBalance(items, bal, amount => ({ id: 0, no: NO_DOC, date: items[0]?.date ?? inp.today, due: inp.today, days: 0, unpaid: amount }));
        ledgerLeft.set(key, r2(Math.max(0, -bal)));
      }
      for (const it of items) {
        const u = it.unpaid, days = it.days, bk = bucket(days);
        totals[bk] += u; open.push({ id: it.id, no: it.no, date: it.date, party: name, party_id: id, unpaid: u, due: it.due, days });
        // one line per customer id: two customers sharing a name stay apart
        const p = parties.get(key) || { id, name, unpaid: 0, overdue: 0, n: 0, oldestDue: 0, b: Object.fromEntries(BUCKETS.map(b => [b, 0])) };
        p.unpaid += u; p.n++; p.b[bk] += u; if (days > 0) p.overdue += u; p.oldestDue = Math.max(p.oldestDue, days); parties.set(key, p);
      }
    }
    const total = Object.values(totals).reduce((s, v) => s + v, 0);
    // credit beyond every open item: the party is in credit (a customer who paid ahead, a supplier who owes a return back);
    // where the party's account is known, its credit balance there
    const credit_left = [...(credit || new Map<string, number>())].filter(([k]) => !ledgerLeft.has(k)).map(([k, c]) => ({ key: k, amount: r2(c - (used.get(k) || 0)) }))
      .concat([...ledgerLeft].map(([key, amount]) => ({ key, amount }))).filter(x => x.amount >= 0.01);
    return { credit_left, total: r2(total), overdue: r2(total - totals.current), buckets: totals, parties: [...parties.values()].map(p => ({ ...p, unpaid: r2(p.unpaid), overdue: r2(p.overdue), b: Object.fromEntries(Object.entries(p.b).map(([k, v]) => [k, r2(v as number)])) as typeof p.b })).sort((a, b) => b.unpaid - a.unpaid), open: open.sort((a, b) => b.days - a.days) };
  };
  // a supplier's returns not tied to a purchase are owed back by them: off their oldest open purchases, as in their statement
  const supCredit = new Map<string, number>();
  for (const r of inp.supplier_returns || []) if (r.client_id != null && r.amount > 0) supCredit.set(`id:${Number(r.client_id)}`, r2((supCredit.get(`id:${Number(r.client_id)}`) || 0) + r.amount));
  const ar = ageBook(arDocs, creditByParty, "client"), ap = ageBook(inp.purchases, supCredit, "supplier");

  // ── month series
  const monthly = [...M.values()].map(m => ({ ...m, gross: m.sales - m.cogs, net: m.sales - m.cogs - m.opex + m.other }));
  // the months as shown and exported: each money column in halalas adding up exactly to the period (largest remainder),
  // and each month's gross and net worked from its own rounded lines, so every row and every column adds up
  const MONEY = ["sales", "cogs", "opex", "other", "purchases", "collected", "vat_out", "vat_in"] as const;
  const dist = Object.fromEntries(MONEY.map(k => [k, toHalalas(monthly.map(m => m[k]))])) as Record<(typeof MONEY)[number], number[]>;
  const monthlyOut = monthly.map((m, i) => {
    const o = { ...m }; for (const k of MONEY) o[k] = dist[k][i];
    o.gross = r2(o.sales - o.cogs); o.net = r2(o.gross - o.opex + o.other); return o;
  });

  // ── advisor baseline: last 12 complete months (sales are lumpy B2B — 6 months swings too much),
  //    trimmed to the first month the business has sales (stable regardless of the page filter)
  const curM = month(inp.today);
  const firstSale = inp.sales.reduce((m, d) => d.date && month(d.date) < m ? month(d.date) : m, curM);
  const firstM = booksStart && month(booksStart) > firstSale ? month(booksStart) : firstSale;
  let base = monthsBetween(addMonths(curM, -12), addMonths(curM, -1)).filter(m => m >= firstM);
  const baseFrom = `${base[0]}-01`, baseTo = addDays(`${curM}-01`, -1);
  // with a books start date one closed month is enough; before that, a provisional month-to-date average (≥ 7 days)
  let B = base.length >= (booksStart ? 1 : 3) && baseFrom <= baseTo ? computeCore(inp, baseFrom < (booksStart || "") ? booksStart! : baseFrom, baseTo) : null;
  let provisional = false;
  if (!B && booksStart && booksStart <= inp.today) {
    const days = daysBetween(booksStart, inp.today) + 1;
    if (days >= 7) { B = computeCore(inp, booksStart, inp.today, days / 30.44); base = [curM]; provisional = true; }
  }

  // ── planning first: the expected monthly expenses set every product's share of them
  const additions = inp.fixed.filter(f => `${curM}-01` >= f.start_month.slice(0, 10) && (!f.end_month || `${curM}-01` <= f.end_month.slice(0, 10))).reduce((s, f) => s + f.monthly_amount, 0);
  const plan = planning(B, additions, inp.settings, curM);

  // ── products & pricing. Product data counts from the products start date: a product with no sale or purchase since then is
  //    old — kept only while it still has stock (sold off, never reordered) and dropped once it runs out.
  const pStart = inp.settings.products_start || null;
  const lastSale = new Map<string, string>(), firstMove = new Map<string, string>();
  const since = new Map<string, { qty: number; gross: number }>();
  const mark = (k: string, d: string) => { if (!firstMove.has(k) || firstMove.get(k)! > d) firstMove.set(k, d); };
  for (const d of inp.sales) for (const l of d.lines) {
    const k = cb.keyOf(l); if (!lastSale.has(k) || lastSale.get(k)! < d.date) lastSale.set(k, d.date);
    if (pStart && d.date < pStart) continue;
    mark(k, d.date); if (unconverted(d)) continue;
    const f = RS.f(d), u = cb.costOn(l, d.date), x = since.get(k) || { qty: 0, gross: 0 };
    x.qty += l.quantity * f; x.gross += l.net * f - (u ?? 0) * l.quantity * f; since.set(k, x);
  }
  for (const r of RS.credits) if (!pStart || r.date >= pStart) for (const l of r.lines) {
    const k = cb.keyOf(l), u = cb.costOn(l, (r.orig_id && saleDate.get(r.orig_id)) || r.date), x = since.get(k) || { qty: 0, gross: 0 };
    x.qty -= l.quantity; x.gross -= l.net - (u ?? 0) * l.quantity; since.set(k, x);
  }
  for (const d of inp.purchases) if (!pStart || d.date >= pStart) for (const l of d.lines) if (l.quantity > 0) mark(cb.keyOf(l), d.date);
  // the expenses share of each sale: expected monthly expenses ÷ usual monthly sales
  const opexRatio = B && B.sales > 0 ? Math.min(0.6, plan.monthly_fixed / B.sales) : 0;
  const targets = { gross: inp.settings.target_gross_margin, net: inp.settings.target_net_margin };
  const { needed } = neededMargin(opexRatio, targets);
  const keys = new Set<string>([...inp.products.filter(p => p.active).map(p => `p${p.id}`), ...prod.keys(), ...pprod.keys()]);
  // selling pace over the last 90 days, or since the products start when that is more recent
  const paceFrom = pStart && pStart > addDays(inp.today, -90) ? pStart : addDays(inp.today, -90);
  const paceDays = Math.max(1, daysBetween(paceFrom, inp.today) + 1), sold90 = new Map<string, number>();
  for (const d of inp.sales) if (d.date >= paceFrom && d.date <= inp.today) { const f = RS.f(d); for (const l of d.lines) if (l.quantity > 0) { const k = cb.keyOf(l); sold90.set(k, (sold90.get(k) || 0) + l.quantity * f); } }
  for (const r of RS.credits) if (r.date >= paceFrom && r.date <= inp.today) for (const l of r.lines) { const k = cb.keyOf(l); sold90.set(k, Math.max(0, (sold90.get(k) || 0) - l.quantity)); }
  const pricing = [...keys].map(k => {
    const pid = k.startsWith("p") ? Number(k.slice(1)) : null; const p = pid ? inp.products.find(x => x.id === pid) : undefined;
    const s = prod.get(k), pu = pprod.get(k), pc = cb.byKey.get(k);
    const unit = cb.cost({ product_id: pid, item: p?.name || s?.name || pu?.name || "", quantity: 1, net: 0, tax: 0 });
    const stock = p?.stock || 0, legacy = !!pStart && !firstMove.has(k);
    if (legacy && stock <= 0) return null;   // an old product whose stock ran out is no longer worked with
    const realized = s && s.qty > 0 ? s.net / s.qty : null;
    const L = unit === null ? null : ladder(unit, opexRatio, targets, inp.settings.prefs?.[k]);
    const margin = s && s.net > 0 && s.costKnown ? (s.net - s.cogs) / s.net : null;
    const last = lastSale.get(k) || null;
    const status = legacy ? "legacy" : unit === null ? "no_cost" : realized !== null && realized < L!.landed ? "loss" : realized !== null && L!.breakeven !== null && realized < L!.breakeven ? "below_breakeven"
      : realized !== null && L!.target !== null && realized >= L!.target - 0.005 ? "healthy" : realized !== null ? "thin" : stock > 0 && (!last || daysBetween(last, inp.today) > 90) ? "dead_stock" : "no_sales";
    const lastCost = pc?.last ? r2(pc.last.unit) : null;
    return { key: k, product_id: pid, name: p?.name || s?.name || pu?.name || "", code: p?.code || "", list_price: p?.list_price || 0, min_price: p?.min_price ?? null,
      avg_cost: unit === null ? null : r2(unit), last_cost: lastCost, last_cost_date: pc?.last?.date || null, last_supplier: pc?.last?.supplier || "",
      cost_rise: lastCost !== null && unit ? r2((lastCost / unit - 1) * 100) : null,
      qty_sold: r2(s?.qty || 0), revenue: r2(s?.net || 0), cogs: r2(s?.cogs || 0), gross: r2((s?.net || 0) - (s?.cogs || 0)), margin: margin === null ? null : r2(margin * 100),
      realized_price: realized === null ? null : r2(realized), landed_cost: L?.landed ?? null, breakeven_price: L?.breakeven ?? null, floor_price: L?.floor ?? null,
      suggested_price: L?.target ?? null, list_suggested: L?.list ?? null,
      qty_purchased: r2(pu?.qty || 0), purchased_value: r2(pu?.net || 0), stock, stock_value: unit === null ? null : r2(stock * unit), last_sale: last, status,
      legacy, first_move: firstMove.get(k) || null, qty_since: r2(since.get(k)?.qty || 0), gross_since: r2(since.get(k)?.gross || 0),
      ...stockCover(stock, sold90.get(k) || 0, p?.active !== false && !legacy, paceDays) };
  }).filter((x): x is NonNullable<typeof x> => !!x && !!x.name).sort((a, b) => b.revenue - a.revenue || b.purchased_value - a.purchased_value);

  // ── price guard: sales below the floor price (the target gross margin) / below cost, since the products start date
  const floorM = Math.min(0.9, Math.max(0, inp.settings.target_gross_margin / 100));
  // the floor is the product table's «أقل سعر مسموح»: the cost with its shipping %, the target gross margin and the rep's commission
  const floorOf = (x: { key: string; cost: number | null }) => ladder(x.cost!, 0, targets, inp.settings.prefs?.[x.key]).floor ?? x.cost! / (1 - floorM);
  const guard = sold.filter(x => x.cost !== null && x.cost > 0 && (!pStart || x.date >= pStart) && x.price < floorOf(x) - 0.005).map(x => {
    const be = floorOf(x);
    return { id: x.id, no: x.no, date: x.date, party: x.party, key: x.key, item: x.item, qty: r2(x.qty), price: r2(x.price), cost: r2(x.cost!), breakeven: r2(be),
      below_cost: x.price < x.cost!, gap: r2(be - x.price), lost: r2((be - x.price) * x.qty) };
  }).sort((a, b) => b.date.localeCompare(a.date) || b.lost - a.lost);
  const real_loss = r2(guard.filter(g => g.below_cost).reduce((s, g) => s + (g.cost - g.price) * g.qty, 0));
  const price_guard = { lines: guard, below_cost: guard.filter(g => g.below_cost).length, below_breakeven: guard.filter(g => !g.below_cost).length, lost: r2(guard.reduce((s, g) => s + g.lost, 0)), real_loss, floor_margin: r2(floorM * 100) };

  const gross = salesNet - cogs, net = gross - opex + other;

  // ── the VAT return as ZATCA lays it out: sales at the standard rate vs zero-rated/exempt, purchases local vs imported
  const split = (d: { lines: Line[]; net: number; tax: number }, f: number) => d.lines.length
    ? d.lines.reduce((a, l) => { if (l.tax > 0) a.std += l.net * f; else a.zero += l.net * f; return a; }, { std: 0, zero: 0 })
    : d.tax > 0 ? { std: d.net * f, zero: 0 } : { std: 0, zero: d.net * f };
  const vr = { sales_std: 0, sales_zero: 0, pur_std: expStd, pur_import: 0, pur_zero: 0 };
  // what rests on a rule the owner has not confirmed is counted as before but listed for review (see the PR's owner decisions)
  const rv = { import_by_currency: { n: 0, amount: 0 }, zero_by_no_tax: { n: 0, amount: 0 }, returns_unlinked: { n: 0, amount: 0 }, returns_unconverted: { n: badC.length, amount: r2(badC.reduce((t, c) => t + c.net, 0)) } };
  const note = (k: "import_by_currency" | "zero_by_no_tax" | "returns_unlinked", v: number) => { if (Math.abs(v) >= 0.005) { rv[k].n++; rv[k].amount += v; } };
  // a return takes its invoice's classification where Daftra links it: imported stays imported; a return without lines
  // takes its invoice's standard/zero split; one with lines keeps its own lines' VAT
  const purById = new Map(inp.purchases.map(d => [d.id, d]));
  const back = (r: Credit, o: Doc | undefined) => {
    if (r.lines.length || !o || !(o.net > 0)) { if (!o) note("returns_unlinked", r.net); return split(r, 1); }
    const x = split(o, 1), k = r.net / o.net; return { std: x.std * k, zero: x.zero * k };
  };
  for (const d of sales) { const x = split(d, RS.f(d)); vr.sales_std += x.std; vr.sales_zero += x.zero; note("zero_by_no_tax", x.zero); }
  for (const r of RS.credits) if (inR(r.date)) { const x = back(r, r.orig_id ? saleById.get(r.orig_id) : undefined); vr.sales_std -= x.std; vr.sales_zero -= x.zero; }
  for (const d of purchases) { const f = RP.f(d); if (d.currency) { vr.pur_import += d.net * f; note("import_by_currency", d.net * f); } else { const x = split(d, f); vr.pur_std += x.std; vr.pur_zero += x.zero; note("zero_by_no_tax", x.zero); } }
  for (const r of RP.credits) if (inR(r.date)) {
    const o = r.orig_id ? purById.get(r.orig_id) : undefined;
    if (o?.currency) { vr.pur_import -= r.net; continue; }
    const x = back(r, o); vr.pur_std -= x.std; vr.pur_zero -= x.zero;
  }
  const review = Object.fromEntries(Object.entries(rv).map(([k, v]) => [k, { n: v.n, amount: r2(v.amount) }])) as typeof rv;
  const vatIn = purTax + expTax + importVat, vatOut = salesTax + incTax;
  vr.sales_std += incStd;
  const vat_return = { sales_standard: r2(vr.sales_std), sales_zero: r2(vr.sales_zero), vat_out: r2(vatOut),
    purchases_standard: r2(vr.pur_std), imports: r2(vr.pur_import), import_vat: r2(importVat), purchases_zero: r2(vr.pur_zero), vat_in: r2(vatIn), net: r2(vatOut - vatIn), review };
  // documents in a foreign currency, and those Daftra gave no rate for (left unconverted until the owner sets one)
  const foreign = [...inp.sales, ...inp.purchases].filter(d => d.currency);
  const fxInfo = { foreign: foreign.length, missing: Object.entries(foreign.filter(d => !d.fx).reduce((a, d) => { a[d.currency!] = (a[d.currency!] || 0) + 1; return a; }, {} as Record<string, number>)).map(([currency, n]) => ({ currency, n })),
    rates: inp.settings.fx_rates || {},
    /** in-period documents left out of the riyal totals for want of a rate, in their own currency */
    excluded: Object.values([...inp.sales, ...inp.purchases].filter(d => inR(d.date) && unconverted(d)).reduce((a, d) => {
      const x = a[d.currency!] || (a[d.currency!] = { currency: d.currency!, n: 0, amount: 0 }); x.n++; x.amount = r2(x.amount + d.net); return a; }, {} as Record<string, { currency: string; n: number; amount: number }>)) };
  return {
    vat_return, fx: fxInfo,
    period: { from, to, months },
    kpi: { sales: r2(salesNet), sales_tax: r2(salesTax), sales_total: r2(salesTotal), refunds: r2(refunds), invoices: sales.length, clients: clients.size,
      // gross and net from the rounded lines above them, so the summary adds up as printed (sales − cost = gross…)
      cogs: r2(cogs), gross: r2(r2(salesNet) - r2(cogs)), gross_margin: salesNet ? r2(gross / salesNet * 100) : null, opex: r2(opex), marketing: r2(marketing), net_before_marketing: r2(net + marketing), other_income: r2(other), net: r2(r2(r2(salesNet) - r2(cogs)) - r2(opex) + r2(other)), net_margin: salesNet ? r2(net / salesNet * 100) : null,
      purchases: r2(purNet), purchases_tax: r2(purTax), purchases_total: r2(purTotal), purchase_invoices: purchases.length, collected: r2(collected),
      ar: ar.total, ar_overdue: ar.overdue, ap: ap.total, ap_overdue: ap.overdue,
      vat_out: r2(vatOut), vat_in: r2(vatIn), vat_payable: r2(vatOut - vatIn), cost_coverage: lineNet ? r2(knownNet / lineNet * 100) : 100 },
    monthly: monthlyOut,
    salesByProduct: [...prod.values()].map(p => ({ name: p.name, qty: r2(p.qty), net: r2(p.net), cogs: r2(p.cogs), gross: r2(p.net - p.cogs), margin: p.net > 0 && p.costKnown ? r2((p.net - p.cogs) / p.net * 100) : null, invoices: p.invoices.size, cost_known: p.costKnown })).sort((a, b) => b.net - a.net),
    salesByClient: [...clients.values()].map(c => ({ name: c.name, city: c.city, n: c.n, last: c.last, net: r2(c.net), share: salesNet ? r2(c.net / salesNet * 100) : 0 })).sort((a, b) => b.net - a.net),
    profit_lines,
    purchasesByProduct: [...pprod.values()].map(p => { const pc = cb.byKey.get(p.key); return { name: p.name, qty: r2(p.qty), net: r2(p.net), avg_unit: p.qty ? r2(p.net / p.qty) : null, last_unit: pc?.last ? r2(pc.last.unit) : null, last_date: pc?.last?.date || null, supplier: pc?.last?.supplier || "" }; }).sort((a, b) => b.net - a.net),
    purchasesBySupplier: [...suppliers.values()].map(s => ({ ...s, net: r2(s.net), total: r2(s.total), unpaid: r2(ap.parties.find(p => p.name === s.name)?.unpaid || 0) })).sort((a, b) => b.net - a.net),
    ar, ap,
    expensesByAccount: [...accAgg.values()].map(a => ({ ...a, amount: r2(a.amount) })).sort((a, b) => b.amount - a.amount),
    entries: entries.sort((a, b) => b.date.localeCompare(a.date)),
    sales: sales.map(d => ({ id: d.id, no: d.no, date: d.date, party: d.party, city: d.city, branch: d.branch, status: d.payment_status, net: r2(d.net * RS.f(d)), tax: r2(d.tax * RS.f(d)), total: d.total, paid: d.paid, unpaid: d.unpaid, refund: d.refund })).sort((a, b) => b.date.localeCompare(a.date)),
    purchases: purchases.map(d => ({ id: d.id, no: d.no, date: d.date, party: d.party, status: d.payment_status, net: r2(d.net * RP.f(d)), tax: r2(d.tax * RP.f(d)), total: d.total, paid: d.paid, unpaid: d.unpaid })).sort((a, b) => b.date.localeCompare(a.date)),
    pricing, price_guard, pricing_basis: { expense_share: r2(opexRatio * 100), needed: r2(needed * 100), products_start: pStart, pace_from: paceFrom, pace_days: paceDays }, fixed: inp.fixed, fixed_monthly: plan.monthly_fixed, settings: inp.settings, baseline: B && { ...B, months: base, provisional }, books_start: booksStart, plan,
  };
}


export const PRODUCTS_START = "2026-11-01";
function readSettings(r: (Settings & { forecast?: string | null; pstart?: string | null; supply?: string | null; fx?: string | null; crates?: string | null; obudget?: string | null }) | undefined): Settings {
  if (!r) return { target_gross_margin: 45, target_net_margin: 15, products_start: PRODUCTS_START, prefs: {}, fx_rates: parseFx(null) };
  let prefs: Record<string, ProductPrefs> = {};
  try { const v = r.supply ? JSON.parse(r.supply)?.prefs : null; if (v && typeof v === "object") prefs = v; } catch { /* none saved */ }
  // the rep commission is not typed per product: it is what the product's rep earned by his tiers (src/lib/commission-data.ts)
  let rates: Record<string, number> = {};
  try { const v = r.crates ? JSON.parse(r.crates) : null; if (v && typeof v === "object") rates = v; } catch { /* none yet */ }
  prefs = Object.fromEntries([...new Set([...Object.keys(prefs), ...Object.keys(rates)])].map(k => [k, { ...prefs[k], comm: Number(rates[k]) || 0 }]));
  const pstart = r.pstart === undefined || r.pstart === null ? PRODUCTS_START : /^\d{4}-\d{2}-\d{2}$/.test(r.pstart) ? r.pstart : null;
  let usual: number | null = null;
  try { const v = r.forecast ? JSON.parse(r.forecast)?.opex : null; usual = typeof v === "number" && v >= 0 ? v : null; } catch { /* no saved forecast */ }
  return { target_gross_margin: r.target_gross_margin, target_net_margin: r.target_net_margin, books_start: r.books_start, usual_opex: usual, products_start: pstart, prefs, fx_rates: parseFx(r.fx ?? null),
    budget_opex: linkedTotals(parseStore(r.obudget)) };
}

/** Monthly averages over a window (used for the advisor baseline). */
function computeCore(inp: Input, from: string, to: string, monthsOverride?: number) {
  const inR = (d: string) => d >= from && d <= to; // a window that starts inside a month (the books' start date) counts that month by its share of days
  const dim = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0)).getUTCDate(), day = Number(from.slice(8, 10));
  const n = monthsOverride || (monthsBetween(from, to).length - (day > 1 ? (day - 1) / dim : 0)) || 1;
  const { RS, landed, cb } = riyalBasis(inp, to); const accById = new Map(inp.accounts.map(a => [a.id, a]));   // the same documents left out as in computeFinance
  const saleDate = new Map(inp.sales.map(d => [d.id, d.date]));
  let sales = 0, salesGross = 0, cogs = 0, opex = 0, other = 0;
  for (const d of inp.sales) if (inR(d.date) && !unconverted(d)) { const f = RS.f(d); sales += d.net * f; salesGross += d.total * f; for (const l of d.lines) { const u = cb.costOn(l, d.date); if (u !== null) cogs += l.quantity * f * u; } }
  for (const r of RS.credits) if (inR(r.date)) { sales -= r.net; salesGross -= r.total; cogs -= linelessCost(r, new Map(inp.sales.map(d => [d.id, d])), cb.costOn); for (const l of r.lines) { const u = cb.costOn(l, (r.orig_id && saleDate.get(r.orig_id)) || r.date); if (u !== null) cogs -= l.quantity * u; } }
  for (const e of inp.entries) if (inR(e.date)) {
    const acc = e.account_id ? accById.get(e.account_id) : undefined;
    if (e.kind === "income") { if (acc?.code.startsWith("42")) other += e.amount; continue; }
    if (IMPORT_VAT.test((acc?.name || "") + " " + (e.note || ""))) continue;   // reclaimable input VAT, not a cost (as in computeFinance)
    const t = treatment(acc, inp.overrides); if (t === "opex") opex += e.amount; if (t === "cogs" && !landed.used.has(e.id)) cogs += e.amount;
  }
  return { months_count: n, sales: r2(sales / n), sales_gross: r2(salesGross / n), cogs: r2(cogs / n), gross: r2((sales - cogs) / n), opex: r2(opex / n), other: r2(other / n), net: r2((sales - cogs - opex + other) / n),
    gm: sales ? (sales - cogs) / sales : 0 };
}

/**
 * The company's expected monthly expenses — ONE definition used by break-even, the sales targets, the cash forecast and its safe floor:
 * the usual operating expenses from Daftra (the recent monthly average, or the owner's own figure) + the expenses the owner records in
 * this app because they are not in Daftra (those active this month). Plus break-even and target sales. Pure.
 */
export function planning(B: ReturnType<typeof computeCore> | null, additions: number, s: Settings, month?: string) {
  const gm = B?.gm || 0, nm = s.target_net_margin / 100;
  const budget = month ? s.budget_opex?.[month] : undefined;
  const ownUsual = s.usual_opex !== null && s.usual_opex !== undefined && s.usual_opex >= 0;
  const usual = budget !== undefined ? budget : ownUsual ? s.usual_opex! : B?.opex || 0;
  const monthlyFixed = usual + additions;
  const breakEven = gm > 0 ? monthlyFixed / gm : null;
  const target = gm > nm ? monthlyFixed / (gm - nm) : null;
  const allowedOpex = B ? Math.max(0, B.sales * (gm - nm)) : null;
  return { gm: r2(gm * 100), monthly_fixed: r2(monthlyFixed), usual_opex: r2(usual), usual_source: budget !== undefined ? "budget" as const : ownUsual ? "owner" as const : "daftra" as const, additions: r2(additions), break_even_sales: breakEven === null ? null : r2(breakEven),
    target_sales: target === null ? null : r2(target), target_annual: target === null ? null : r2(target * 12), allowed_opex: allowedOpex === null ? null : r2(allowedOpex),
    current_sales: B?.sales ?? null, current_opex: B?.opex ?? null, gap: target !== null && B ? r2(target - B.sales) : null };
}

/** Months of stock left at the recent selling pace (`sold` over `days`); what to order and when is the purchase plan's (supply.ts). */
export function stockCover(stock: number, sold90: number, active = true, days = 90) {
  const monthly = sold90 / (days / 30);
  const months_cover = monthly > 0 ? Math.max(0, Math.round(stock / monthly * 10) / 10) : null;
  const stock_status = stock < 0 ? "negative" : !active || monthly <= 0 ? "idle" : stock === 0 ? "out" : months_cover! < 1 ? "low" : months_cover! < 2 ? "watch" : "ok";
  return { sold_90: Math.round(sold90 * 100) / 100, monthly_pace: Math.round(monthly * 10) / 10, months_cover, stock_status };
}

/* ───────────────────────── Loader ───────────────────────── */
/** The returns with their lines (see `returnsByDoc`); empty before the first sync that reads them. */
async function loadCredits(): Promise<{ sale: Credit[]; purchase: Credit[] }> {
  const [head, lines] = await Promise.all([
    query<{ kind: "sale" | "purchase"; id: string; date: string; party_id: string | null; party: string; orig_id: string | null; net: number; tax: number; total: number; currency: string | null; fx: number | null }>(
      "SELECT kind, id, doc_date::text date, party_id, party_name party, orig_id, net::float8, tax::float8, total::float8, currency, fx_rate::float8 fx FROM daftra_returns"),
    query<{ kind: string; doc: string; product_id: string | null; item: string; quantity: number; net: number; tax: number }>(
      "SELECT kind, doc_id doc, product_id, item, quantity::float8, net::float8, tax::float8 FROM daftra_return_items ORDER BY kind, doc_id, line"),
  ]);   // a failed read must not pass for "no returns": loadInput fails like any other read
  const by = new Map<string, Line[]>();
  for (const l of lines.rows) { const k = `${l.kind}:${l.doc}`; (by.get(k) || by.set(k, []).get(k)!).push({ product_id: l.product_id === null ? null : Number(l.product_id), item: l.item, quantity: l.quantity, net: l.net, tax: l.tax }); }
  const out = { sale: [] as Credit[], purchase: [] as Credit[] };
  for (const r of head.rows) out[r.kind].push({ id: Number(r.id), date: r.date, party_id: r.party_id === null ? null : Number(r.party_id), party: r.party, orig_id: r.orig_id === null ? null : Number(r.orig_id),
    net: r.net, tax: r.tax, total: r.total, lines: by.get(`${r.kind}:${r.id}`) || [], currency: r.currency ?? undefined, fx: r.fx ?? undefined });
  return out;
}
/** Riyals per unit: the owner's rates over the pegged defaults. */
export function parseFx(v: string | null): Record<string, number> {
  const out: Record<string, number> = { USD: 3.75 };
  try { const o = v ? JSON.parse(v) : null; if (o && typeof o === "object") for (const [k, x] of Object.entries(o)) if (/^[A-Z]{3}$/.test(k) && Number(x) > 0) out[k] = Number(x); } catch { /* none saved */ }
  return out;
}
/**
 * Converts credit notes to riyals, once, from the unit Daftra gave them in: riyals as they are; a foreign currency with the
 * note's own rate, else its invoice's rate for the same currency, else the owner's rate. A note with no currency on record
 * (synced before the currency was kept) against a foreign invoice has an unknown unit: `fx` null, for review. `docs` are
 * the invoices after `toRiyals`.
 */
export function creditsToRiyals(credits: Credit[], docs: Doc[], rates: Record<string, number> = {}): Credit[] {
  const byId = new Map(docs.map(d => [d.id, d]));
  return credits.map(c => {
    const o = c.orig_id ? byId.get(c.orig_id) : undefined;
    const raw = c.currency === undefined || c.currency === null ? null : String(c.currency).toUpperCase();
    if (raw === null) return o?.currency ? { ...c, currency: o.currency, fx: null } : { ...c, currency: undefined, fx: undefined };
    if (raw === "SAR" || raw === "") return { ...c, currency: undefined, fx: undefined };
    const fx = (c.fx && c.fx > 0 ? c.fx : o?.currency === raw && o.fx ? o.fx : rates[raw]) || null;
    if (!fx) return { ...c, currency: raw, fx: null };
    const m = (n: number) => r2(n * fx);
    return { ...c, currency: raw, fx, net: m(c.net), tax: m(c.tax), total: m(c.total), lines: c.lines.map(l => ({ ...l, net: m(l.net), tax: m(l.tax) })) };
  });
}
/** Converts foreign-currency documents to riyals: Daftra's rate on the document, else the owner's rate for that currency. */
export function toRiyals(docs: Doc[], rates: Record<string, number> = {}): Doc[] {
  return docs.map(d => {
    const cur = String(d.currency || "SAR").toUpperCase();
    if (cur === "SAR" || cur === "") return { ...d, currency: undefined, fx: undefined };
    const fx = (d.fx && d.fx > 0 ? d.fx : rates[cur]) || null;
    if (!fx) return { ...d, currency: cur, fx: null };
    const m = (n: number) => r2(n * fx);
    return { ...d, currency: cur, fx, net: m(d.net), tax: m(d.tax), total: m(d.total), paid: m(d.paid), unpaid: m(d.unpaid), refund: m(d.refund),
      lines: d.lines.map(l => ({ ...l, net: m(l.net), tax: m(l.tax) })) };
  });
}

export async function loadInput(today: string): Promise<Input> {
  const docs = async (table: string, items: string, fk: string, party: string, city: string, branch: string) => {
    const head = await query(`SELECT id, no, invoice_date::text date, due_days, ${party}_id party_id, ${party}_name party, ${city} city, ${branch} branch, payment_status, net::float8, tax::float8, total::float8, paid::float8, unpaid::float8, refund::float8, currency, fx_rate::float8 fx FROM ${table}`);
    const lines = await query(`SELECT ${fk} doc, product_id, item, quantity::float8, net::float8, tax::float8 FROM ${items} ORDER BY ${fk}, line`);
    const by = new Map<number, Line[]>(); for (const l of lines.rows as Array<Line & { doc: string }>) { const k = Number(l.doc); (by.get(k) || by.set(k, []).get(k)!).push({ product_id: l.product_id === null ? null : Number(l.product_id), item: l.item, quantity: l.quantity, net: l.net, tax: l.tax }); }
    return (head.rows as Array<Omit<Doc, "lines">>).map(d => ({ ...d, id: Number(d.id), party_id: d.party_id === null ? null : Number(d.party_id), lines: by.get(Number(d.id)) || [] }));
  };
  const [sales, purchases, products, payments, entries, accounts, overrides, fixed, settings, returns, credits, supReturns, openings, ledger] = await Promise.all([
    docs("daftra_invoices", "daftra_invoice_items", "invoice_id", "client", "client_city", "branch"),
    docs("daftra_purchases", "daftra_purchase_items", "purchase_id", "supplier", "''", "''"),
    query("SELECT id, name, code, list_price::float8, buy_price::float8, average_cost::float8, min_price::float8, stock::float8, active FROM daftra_products"),
    query("SELECT pay_date::text date, amount::float8, client_id FROM daftra_payments_all"),
    query("SELECT id, kind, entry_date::text date, amount::float8, tax::float8, account_id, vendor, note FROM daftra_cash_entries"),
    query("SELECT id, code, name FROM daftra_accounts"),
    query("SELECT account_id, treatment FROM fin_account_overrides"),
    query("SELECT id, name, cat, amount::float8, type, start, \"end\", stop, date::text, note FROM app_expenses ORDER BY amount DESC"),
    query("SELECT target_gross_margin::float8, target_net_margin::float8, books_start::text, (SELECT value FROM app_settings WHERE key='cash_forecast') forecast, (SELECT value FROM app_settings WHERE key='products_start') pstart, (SELECT value FROM app_settings WHERE key='supply') supply, (SELECT value FROM app_settings WHERE key='fx_rates') fx, (SELECT value FROM app_settings WHERE key='commission_rates') crates, (SELECT value FROM app_settings WHERE key='prepaid_spread') spread, (SELECT value FROM app_settings WHERE key='opex_budget_plan') obudget FROM fin_settings WHERE id=1"),
    query("SELECT pay_date::text date, amount::float8, client_id FROM daftra_standalone_returns").catch(() => ({ rows: [] })),
    loadCredits(),
    query("SELECT pay_date::text date, amount::float8, supplier_id client_id FROM daftra_supplier_standalone_returns").catch(() => ({ rows: [] })),
    query(`SELECT p.id, p.name, p.opening::float8 amount, coalesce(p.opening_date, (SELECT min(invoice_date) FROM daftra_invoices i WHERE i.client_id = p.id), current_date)::text date
      FROM daftra_parties p WHERE p.kind='client' AND p.opening <> 0`).catch(() => ({ rows: [] })),
    // each customer's and supplier's own account in Daftra, with its balance (and unlinked accounts, matched to a party by name)
    query(`SELECT CASE WHEN a.entity_type ~* '(client|customer|عميل)' THEN 'client' WHEN a.entity_type ~* '(supplier|vendor|مورد)' THEN 'supplier' END kind,
        CASE WHEN coalesce(a.entity_type, '') = '' THEN NULL ELSE a.entity_id END entity_id, a.name, sum(j.debit - j.credit)::float8 net
      FROM daftra_accounts a JOIN daftra_journal_entries j ON j.account_id = a.id
      WHERE a.entity_type ~* '(client|customer|عميل|supplier|vendor|مورد)' OR a.entity_id IS NULL OR coalesce(a.entity_type, '') = ''
      GROUP BY a.id, a.entity_type, a.entity_id, a.name`).catch(() => ({ rows: [] })),
  ]);
  const app = (fixed.rows as AppExpense[]).map(e => ({ ...e, id: Number(e.id) }));
  const S = readSettings(settings.rows[0] as (Settings & { forecast?: string | null; pstart?: string | null; supply?: string | null; fx?: string | null; crates?: string | null; spread?: string | null; obudget?: string | null }) | undefined);
  const spread = parseSpread((settings.rows[0] as { spread?: string | null } | undefined)?.spread);
  const salesR = toRiyals(sales, S.fx_rates), purchasesR = toRiyals(purchases, S.fx_rates);
  return { sales: salesR, purchases: purchasesR,
    credits: { sale: creditsToRiyals(credits.sale, salesR, S.fx_rates), purchase: creditsToRiyals(credits.purchase, purchasesR, S.fx_rates) },
    products: (products.rows as Product[]).map(p => ({ ...p, id: Number(p.id) })),
    payments: payments.rows as Payment[], returns: returns.rows as Payment[], supplier_returns: supReturns.rows as Payment[],
    openings: (openings.rows as Array<{ id: string; name: string; amount: number; date: string }>).map(o => ({ ...o, id: Number(o.id) })),
    ledger: (ledger.rows as Array<{ kind: "client" | "supplier" | null; entity_id: string | null; name: string; net: number }>).map(a => ({ ...a, entity_id: a.entity_id === null ? null : Number(a.entity_id) })),
    // Only actual Daftra entries in P&L — app_expenses are for forecasting/planning, not actual opex
    // a payment the owner marked as covering several months (prepaid rent, insurance…) counts a part in each of them
    entries: spreadEntries((entries.rows as Entry[]).map(e => ({ ...e, id: Number(e.id), account_id: e.account_id === null ? null : Number(e.account_id) })), spread),
    accounts: (accounts.rows as Account[]).map(a => ({ ...a, id: Number(a.id) })),
    overrides: Object.fromEntries((overrides.rows as Array<{ account_id: string; treatment: Treatment }>).map(o => [Number(o.account_id), o.treatment])),
    fixed: toFixed(app) as Fixed[], settings: S, today };
}
