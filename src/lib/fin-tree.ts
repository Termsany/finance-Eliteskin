/**
 * The figures of the home's tree: one fiscal year by month, from the same computeFinance the «الأرباح» section reads, with the
 * saved goal of that year as the plan and the approved expenses budget. Every list is closed with a remainder line where its
 * parts do not reach the total, so the tree adds up to the books. Read-only: nothing here writes.
 */
import { query } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { computeFinance, loadInput } from "@/lib/finance";
import { finSettings } from "@/lib/fin-settings";
import { loadGoal } from "@/lib/goal-data";
import { addMonth, fiscalMonths } from "@/lib/goal";
import { readStore } from "@/lib/opex-budget-data";
import { parseBudget } from "@/lib/expenses-data";
import { budgetOf, type MonthBudget } from "@/lib/opex-budget";
import { CATS, CAT_KEYS, isCat, suggestCategory, type CatKey } from "@/lib/expenses";
import { monthEnd, r2, riyadhToday } from "@/lib/fmt";
import type { Row, TreeData } from "@/lib/fin-tree-core";

type Fin = Pick<ReturnType<typeof computeFinance>, "monthly" | "profit_lines" | "entries">;
export type ShapeIn = { months: string[]; today: string; booksStart: string | null; fin: Fin | null;
  goal: { gm: number; opex: number; split: Array<{ m: string; sales: number | null; profit: number; opex?: number }> } | null;
  budgetOf: (m: string) => MonthBudget | null; catOf: (accountId: number | null, known: boolean, text: string) => CatKey };

const zero = () => Array.from({ length: 12 }, () => 0);
const total = (a: number[]) => a.reduce((x, y) => x + y, 0);
const daysIn = (m: string) => Number(monthEnd(m).slice(8, 10));
/** The largest `n` lines, and one line for the others. */
function top<T extends Row>(rows: T[], n: number, rest: string, make: (r: Row, of: T[]) => T): T[] {
  const s = [...rows].sort((x, y) => Math.abs(total(y.a)) - Math.abs(total(x.a)));
  if (s.length <= n + 1) return s;
  const others = s.slice(n);
  return [...s.slice(0, n), make({ id: "rest", n: rest, a: others.reduce((t, r) => t.map((v, i) => v + r.a[i]), zero()) }, others)];
}
const clean = (a: number[]) => a.map(r2);

/** What a booked expense is filed by: its account, or the words on it when it has none. Shared with «Status» (lib/status-data). */
export function headText(e: { account_id?: number | null; account: string }) {
  const known = e.account_id != null && e.account !== "بدون حساب", x = e as { note?: string; vendor?: string };
  return { known, text: known ? e.account : `${x.note || ""} ${x.vendor || ""}` };
}
export type CatOf = (accountId: number | null, text: string) => CatKey;
/** The owner's heading for an account, else the one its name suggests. */
export async function loadCatOf(): Promise<CatOf> {
  const r = await query<{ account_id: string; category: string }>("SELECT account_id, category FROM fin_account_categories");
  const chosen = new Map(r.rows.filter(c => isCat(c.category)).map(c => [Number(c.account_id), c.category as CatKey]));
  return (id, text) => id !== null && chosen.has(id) ? chosen.get(id)! : suggestCategory(text);
}

/** The tree's figures from one year's books (pure: tests/fin-tree.test.ts). */
export function shapeTree(x: ShapeIn): Omit<TreeData, "years" | "auto"> {
  const { months, today } = x, at = new Map(months.map((m, i) => [m, i])), cur = today.slice(0, 7), i0 = months.indexOf(cur);
  const td = i0 >= 0 ? i0 : cur > months[11] ? 11 : -1, frac = i0 >= 0 ? Number(today.slice(8, 10)) / daysIn(cur) : td === 11 ? 1 : 0;
  const bs = x.booksStart?.slice(0, 7) || "", b0 = !bs || bs <= months[0] ? 0 : bs > months[11] ? 12 : months.indexOf(bs);
  const sales = zero(), cogs = zero(), opex = zero(), other = zero();
  for (const m of x.fin?.monthly ?? []) { const i = at.get(String(m.m)); if (i === undefined) continue; sales[i] = m.sales; cogs[i] = m.cogs; opex[i] = m.opex; other[i] = m.other; }

  // products and customers, from the invoice lines the profit is worked from
  type Deep = Row & { c: number[]; in: Map<string, Row> };
  const prods = new Map<string, Deep>(), clients = new Map<string, Deep>();
  const put = (map: Map<string, Deep>, id: string, n: string, i: number, net: number, cost: number, inId: string, inName: string) => {
    const r = map.get(id) ?? map.set(id, { id, n, a: zero(), c: zero(), in: new Map() }).get(id)!; r.a[i] += net; r.c[i] += cost;
    const k = r.in.get(inId) ?? r.in.set(inId, { id: inId, n: inName, a: zero() }).get(inId)!; k.a[i] += net;
  };
  for (const l of x.fin?.profit_lines ?? []) {
    const i = at.get(l.date.slice(0, 7)); if (i === undefined) continue;
    const pid = `p${l.key}`, cid = `c${l.client_id ?? l.client}`, pn = l.item || "منتج بلا اسم", cn = l.client || "عميل بلا اسم";
    put(prods, pid, pn, i, l.net, l.cogs ?? 0, cid, cn); put(clients, cid, cn, i, l.net, 0, pid, pn);
  }
  const inside = (r: Deep, rest: string) => top([...r.in.values()].map(k => ({ ...k, a: clean(k.a) })).filter(k => k.a.some(v => v)), 5, rest, y => y);
  // sales the lines do not explain (an invoice with no lines): kept as its own line, so the branches reach the total
  const gap = sales.map((v, i) => r2(v - [...prods.values()].reduce((s, p) => s + p.a[i], 0))), loose = gap.some(v => Math.abs(v) > .5);
  const products = top([...prods.values()].map(p => ({ id: p.id, n: p.n, a: clean(p.a), c: clean(p.c), clients: inside(p, "باقي العملاء") })), 7, "باقي المنتجات",
    (r, of) => ({ ...r, c: of.reduce((t, p) => t.map((v, i) => r2(v + p.c[i])), zero()), clients: [] }));
  if (loose) products.push({ id: "none", n: "مبيعات بلا بنود", a: gap, c: zero(), clients: [] });
  const custs = top([...clients.values()].map(c => ({ id: c.id, n: c.n, a: clean(c.a), products: inside(c, "باقي المنتجات") })), 7, "باقي العملاء", r => ({ ...r, products: [] }));
  if (loose) custs.push({ id: "none", n: "مبيعات بلا بنود", a: gap, products: [] });
  const cogsRest = cogs.map((v, i) => r2(v - products.reduce((s, p) => s + p.c[i], 0)));

  // expenses by heading, then by account
  const heads = new Map<string, Row & { in: Map<string, Row> }>();
  for (const e of x.fin?.entries ?? []) {
    if (e.treatment !== "opex") continue;
    const i = at.get(e.date.slice(0, 7)); if (i === undefined) continue;
    const { known, text } = headText(e), cat = x.catOf(e.account_id ?? null, known, text);
    const h = heads.get(cat) ?? heads.set(cat, { id: cat, n: CATS[cat].label, a: zero(), in: new Map() }).get(cat)!; h.a[i] += e.amount;
    const aid = `a${e.account_id ?? "none"}`, a = h.in.get(aid) ?? h.in.set(aid, { id: aid, n: e.account, a: zero() }).get(aid)!; a.a[i] += e.amount;
  }
  const budgets = months.map((m, i) => i < b0 ? null : x.budgetOf(m)), hasBudget = budgets.some(b => b);
  const cats: TreeData["cats"] = CAT_KEYS.filter(k => heads.has(k) || budgets.some(b => (b?.[k] ?? 0) > 0)).map(k => {
    const h = heads.get(k);
    return { id: k, n: CATS[k].label, a: clean(h?.a ?? zero()), p: hasBudget ? budgets.map(b => b?.[k] ?? 0) : null,
      accounts: h ? top([...h.in.values()].map(a => ({ ...a, a: clean(a.a) })), 5, "باقي الحسابات", r => r) : [] };
  });
  const miss = opex.map((v, i) => r2(v - cats.reduce((s, c) => s + c.a[i], 0)));
  if (miss.some(v => Math.abs(v) > .5)) cats.push({ id: "x", n: "غير مصنف", a: miss, p: hasBudget ? zero() : null, accounts: [] });

  const g = x.goal, by = new Map((g?.split ?? []).map(s => [s.m, s]));
  const planned = (f: (s: { sales: number | null; profit: number; opex?: number }) => number) => months.map((m, i) => { const s = by.get(m); return s && i >= b0 ? r2(f(s)) : 0; });
  return { today, months, td, frac, b0, sales, cogs, opex, other, products, clients: custs, cogsRest, cats,
    plan: g && by.size ? { sales: planned(s => s.sales ?? 0), cogs: planned(s => (s.sales ?? 0) * (1 - g.gm)), opex: planned(s => s.opex ?? g.opex), profit: planned(s => s.profit) } : null,
    budget: hasBudget ? months.map((_, i) => r2(cats.reduce((s, c) => s + (c.p?.[i] ?? 0), 0))) : null };
}

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
/** The tree for the fiscal year starting `from`; with none, this year, or last year while this one has nothing recorded yet. */
export async function loadFinTree(from?: string | null): Promise<TreeData> {
  const today = riyadhToday();
  const [inp, st, store, flatRaw, catOf] = await Promise.all([loadInput(today), finSettings(), readStore(), getSetting("opex_budget"), loadCatOf()]);
  const fy = Number(st?.fiscal_year_start) || 1, cur = fiscalMonths(today, fy), prev = fiscalMonths(`${addMonth(cur[0], -1)}-01`, fy);
  const booksStart = inp.settings.books_start || null;
  const years = [prev[0], cur[0]].filter(y => !booksStart || monthEnd(addMonth(y, 11)) >= booksStart);
  const flat = parseBudget(flatRaw);
  const build = async (first: string) => {
    const months = fiscalMonths(`${first}-01`, fy), start = `${months[0]}-01`, end = monthEnd(months[11]), to = today < end ? today : end;
    const fin = start <= to && (!booksStart || booksStart <= to) ? computeFinance(inp, start, to) : null;
    const goal = await loadGoal(inp, today, months[0]).catch(() => null);
    const own = months.some(m => budgetOf(store, {}, m).source === "plan");
    return shapeTree({ months, today, booksStart, fin, goal: goal?.saved ? goal.plan : null,
      budgetOf: m => { const b = budgetOf(store, own ? {} : flat, m); return b.source ? b.b : null; },
      catOf: (id, _known, text) => catOf(id, text) });
  };
  const empty = (t: { sales: number[]; opex: number[] }) => !t.sales.some(v => v) && !t.opex.some(v => v);
  const pick = from && MONTH.test(from) && years.includes(from) ? from : cur[0], t = await build(pick);
  if (!from && empty(t) && years.includes(prev[0]) && pick !== prev[0]) { const p = await build(prev[0]); if (!empty(p)) return { ...p, years, auto: true }; }
  return { ...t, years, auto: false };
}
