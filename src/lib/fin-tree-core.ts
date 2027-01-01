/**
 * The pure half of the home's tree (owner's request, 1 Jan 2027, the tree of «الميدان» on the company's books): the fiscal year as
 * one heart, its branches and their branches, each with what happened and what was planned in every month. No db import: the
 * page builds its views from it. The figures come from lib/fin-tree (the same computeFinance the «الأرباح» section reads).
 */
export type Tab = "profit" | "clients" | "products" | "expenses";
export const TABS: Array<[Tab, string]> = [["profit", "الربح"], ["clients", "العملاء"], ["products", "المنتجات"], ["expenses", "المصروفات"]];

/** One line of a list: its name and its riyals in each of the year's 12 months. */
export type Row = { id: string; n: string; a: number[] };
/** Every array has one value per month of the fiscal year (`months`). */
export type TreeData = {
  today: string; months: string[]; /** index of this month in the year: 11 when the year is over, −1 when it has not started */ td: number;
  /** the share of this month gone by (1 for a finished year) */ frac: number; /** the first month the books count */ b0: number;
  /** the year's first month of each year that can be shown, and whether this one was picked because the current year is still empty */ years: string[]; auto: boolean;
  sales: number[]; cogs: number[]; opex: number[]; other: number[];
  /** from the saved goal of the year: null when none is saved */ plan: { sales: number[]; cogs: number[]; opex: number[]; profit: number[] } | null;
  /** the approved expenses budget by month: null when none */ budget: number[] | null;
  products: Array<Row & { /** its cost of goods */ c: number[]; clients: Row[] }>; /** cost of goods on no product: costs recorded on the cost accounts */ cogsRest: number[];
  clients: Array<Row & { products: Row[] }>;
  cats: Array<Row & { /** its budget */ p: number[] | null; accounts: Row[] }>;
};

export type TreeNode = { id: string; n: string; sub: string; /** a cost: less than the plan is the good side */ low: boolean;
  /** done per month, the months (and the rest of this one) still to come, and the plan per month */ am: number[]; fu: number[]; pm: number[];
  /** a customer whose statement can be opened */ party?: string;
  /** its branches are added and taken away (net profit), so none of them is a share of it */ mix?: boolean; kids: TreeNode[] };
export type Trees = Record<Tab, TreeNode> & { /** whether the year's end can be forecast */ fc: boolean };

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const zero = () => Array.from({ length: 12 }, () => 0);
const addAll = (rows: number[][], sg?: number[]) => rows.reduce((t, r, j) => t.map((v, i) => v + (sg ? sg[j] : 1) * (r[i] ?? 0)), zero());

/** The average month to go by: the year's closed months, else this month at its pace once a good part of it has passed. */
function usual(a: number[], d: TreeData): number | null {
  const closed = a.slice(Math.max(0, d.b0), Math.max(0, d.td));
  if (closed.length) return sum(closed) / closed.length;
  return d.td >= 0 && d.frac >= .3 ? a[d.td] / d.frac : null;
}
export const canForecast = (d: TreeData) => d.td >= 0 && (d.td < 11 || d.frac < 1) && usual(d.sales, d) !== null;
/** The rest of this month and the months after it at the usual month × `pace`. */
function ahead(a: number[], d: TreeData, pace: number): number[] {
  const u = usual(a, d);
  if (u === null || !canForecast(d)) return zero();
  return a.map((_, i) => i < d.td ? 0 : i === d.td ? u * (1 - d.frac) * pace : u * pace);
}

/** The four views. `pace` is the what-if: the sales still to come (and their cost) as a share of the usual month. */
export function buildTrees(d: TreeData, pace = 1): Trees {
  const leaf = (id: string, n: string, a: number[], pm: number[] | null, low = false, scales = true, kids: TreeNode[] = [], sub = ""): TreeNode =>
    ({ id, n, sub, low, am: a, fu: ahead(a, d, scales ? pace : 1), pm: pm ?? zero(), kids });
  const rows = (rs: Row[], low = false, scales = true) => rs.map(r => leaf(r.id, r.n, r.a, null, low, scales));
  const P = d.plan, opexPlan = P?.opex ?? d.budget, budget = d.budget ?? P?.opex ?? null;
  const cats = () => d.cats.map(c => leaf(c.id, c.n, c.a, c.p, true, false, rows(c.accounts, true, false)));
  const sales = leaf("sales", "المبيعات", d.sales, P?.sales ?? null, false, true, rows(d.products));
  const costKids = [...d.products.filter(p => p.c.some(v => v)).map(p => leaf(p.id, p.n, p.c, null, true)), ...(d.cogsRest.some(v => Math.abs(v) > .005) ? [leaf("rest", "تكاليف أخرى على البضاعة", d.cogsRest, null, true)] : [])];
  const cogs = leaf("cogs", "تكلفة البضاعة", d.cogs, P?.cogs ?? null, true, true, costKids);
  const opex = leaf("opex", "المصروفات", d.opex, opexPlan, true, false, cats());
  const other = d.other.some(v => Math.abs(v) > .005) ? [leaf("other", "إيرادات أخرى", d.other, null)] : [];
  const kids = [sales, cogs, opex, ...other], sg = [1, -1, -1, 1];
  const profit: TreeNode = { id: "r", n: "صافي الربح", sub: "", low: false, mix: true, kids, am: addAll(kids.map(k => k.am), sg), fu: addAll(kids.map(k => k.fu), sg), pm: P?.profit ?? zero() };
  return {
    fc: canForecast(d), profit,
    clients: { ...leaf("r", "المبيعات", d.sales, P?.sales ?? null, false, true, d.clients.map(c => ({ ...leaf(c.id, c.n, c.a, null, false, true, rows(c.products)), ...(c.id.startsWith("c") ? { party: c.n } : {}) }))) },
    products: leaf("r", "المبيعات", d.sales, P?.sales ?? null, false, true, d.products.map(p => leaf(p.id, p.n, p.a, null, false, true, rows(p.clients)))),
    expenses: leaf("r", "المصروفات", d.opex, budget, true, false, cats()),
  };
}

/* ───────────── reading a node ───────────── */

/** What is asked of the tree: one month (`m`), or the year so far, or its end (`f`). */
export type Lens = { m: number | null; f: boolean; td: number; frac: number };
/** A month that has not come yet and is not being forecast. */
export const notYet = (l: Lens) => l.m !== null && l.m > l.td && !l.f;
export function done(n: TreeNode, l: Lens): number {
  if (l.m !== null) return l.m < l.td ? n.am[l.m] : l.m === l.td ? n.am[l.m] + (l.f ? n.fu[l.m] : 0) : l.f ? n.fu[l.m] : 0;
  return sum(n.am.slice(0, Math.max(l.td, -1) + 1)) + (l.f ? sum(n.fu) : 0);
}
/** The plan for the same stretch: this month counts by the share of it gone by, unless its end is asked for. */
export function plan(n: TreeNode, l: Lens): number {
  const part = (i: number) => n.pm[i] * (i === l.td && !l.f ? l.frac : 1);
  if (l.m !== null) return part(l.m);
  return l.f ? sum(n.pm) : n.pm.slice(0, Math.max(l.td, -1) + 1).reduce((s, _, i) => s + part(i), 0);
}
/** Done ÷ plan; null when there is no plan to measure against or the month has not come. */
export const ratio = (n: TreeNode, l: Lens) => { const b = plan(n, l); return notYet(l) || b < 1e-6 ? null : done(n, l) / b; };
/** Within 1% of the plan reads as on plan; for a cost the good side is below it. */
export const onPlan = (n: TreeNode, l: Lens) => { const p = ratio(n, l); return p === null || (n.low ? p <= 1.01 : p >= .99); };
export const yearTarget = (n: TreeNode) => sum(n.pm);
/** What each month left must bring to reach the year's target (this month counts by what is left of it). */
export function perMonth(n: TreeNode, l: Lens): number | null {
  const left = 11 - l.td + (l.td >= 0 ? 1 - l.frac : 0);
  return left > .05 && yearTarget(n) > 0 ? Math.max(0, yearTarget(n) - done(n, { ...l, m: null, f: false })) / left : null;
}

/** Net profit ÷ sales for the same stretch: what the heart shows while the year has no goal. Null with no sales. */
export function margin(root: TreeNode, l: Lens): number | null {
  const s = root.mix ? root.kids.find(k => k.id === "sales") : undefined, v = s ? done(s, l) : 0;
  return !s || notYet(l) || v < 1 ? null : done(root, l) / v;
}

/** A node by its path («r», «sales», «sales/p3»); the root when it is gone from the fresh figures. */
export function nodeAt(root: TreeNode, path: string): TreeNode {
  if (path === "r") return root;
  let n: TreeNode | undefined = root;
  for (const id of path.split("/")) n = n?.kids.find(k => k.id === id);
  return n ?? root;
}

/** «8 آلاف»، «18 ألف»، «1.2 مليون»، «900»: a rounded amount the way it is said, as on the home of «الميدان». */
export function amountAr(n: number): string {
  const a = Math.abs(n);
  if (a >= 999_500) return `${Number((a / 1e6).toFixed(2))}\u00a0مليون`;
  if (a < 1000) return String(Math.round(a));
  const v = Number((a / 1000).toFixed(1));
  return v === 1 ? "ألف" : v === 2 ? "ألفين" : `${v}\u00a0${Number.isInteger(v) && v >= 3 && v <= 10 ? "آلاف" : "ألف"}`;
}
export const amount = (v: number) => `${v < -.5 ? "\u200e−" : ""}${amountAr(v)}`;
export const pctText = (p: number | null) => p === null ? "-" : `${p < 0 ? "\u200e−" : ""}${Math.abs(Math.round(p * 100))}%`;
/** What a node is measured against, in words. */
export const planWord = (n: TreeNode) => n.low ? "الميزانية" : "الهدف";

/** The page's title. */
export function treeTitle(r: TreeNode, l: Lens): string {
  if (l.td < 0 && !l.f) return yearTarget(r) > 0 ? `السنة لم تبدأ بعد، و${planWord(r) === "الهدف" ? "هدفها" : "ميزانيتها"} ${amount(yearTarget(r))} ريال` : "السنة لم تبدأ بعد";
  if (notYet(l)) return "هذا الشهر لم يأتِ بعد";
  const a = done(r, l), b = plan(r, l), g = a - b, w = planWord(r);
  if (b < 1e-6) return `${r.n}: ${amount(a)} ريال، ولا ${r.low ? "ميزانية مسجلة" : "هدف مسجل"}`;
  if (Math.abs(a / b - 1) < .01) return `${r.n} على ${w}`;
  const end = l.f && l.m === null;
  return `${end ? "المتوقع آخر السنة: " : ""}${r.n} ${g > 0 ? "أعلى من" : "أقل من"} ${w} بـ\u00a0${amount(Math.abs(g))} ريال`;
}

/** The sentence beside a chosen node: how far from the plan, its best and weakest branch, and what each month left must bring. */
export function explain(n: TreeNode, l: Lens): string {
  if (notYet(l)) return n.pm[l.m!] > 0 ? `هذا الشهر لم يأتِ بعد. ${planWord(n)} فيه ${amount(n.pm[l.m!])} ريال.` : "هذا الشهر لم يأتِ بعد.";
  const p = ratio(n, l), a = done(n, l), out: string[] = [];
  if (p === null) out.push(l.td < 0 && l.m === null ? "السنة لم تبدأ بعد." : `${n.n}: ${amount(a)} ريال، ولا ${n.low ? "ميزانية" : "هدف"} للمقارنة.`);
  else { const d = Math.round(Math.abs(p - 1) * 100); out.push(`${n.n} ${d < 1 ? `على ${planWord(n)}` : `${p > 1 ? "أعلى من" : "أقل من"} ${planWord(n)} بـ\u00a0${d}%`}${d >= 1 ? (onPlan(n, l) ? "، وهذا جيد" : "، ويحتاج متابعة") : ""}.`); }
  const measured = n.kids.filter(k => ratio(k, l) !== null);
  if (measured.length > 1) {
    const late = measured.filter(k => !onPlan(k, l)).sort((x, y) => Math.abs(done(y, l) - plan(y, l)) - Math.abs(done(x, l) - plan(x, l)))[0];
    if (late) out.push(`الأكثر حاجة للمتابعة: ${late.n}.`);
  } else if (n.mix) {
    const m = margin(n, l); if (m !== null) out.push(`${n.kids.map(k => `${k.n} ${amount(done(k, l))}`).join("، ")}. الهامش الصافي ${pctText(m)}.`);
  } else if (n.kids.length > 1 && Math.abs(a) > 1) {
    const top = [...n.kids].sort((x, y) => done(y, l) - done(x, l))[0], s = done(top, l) / a;
    if (s > 0) out.push(`الأكبر: ${top.n}، بحصة ${Math.round(s * 100)}%.`);
  }
  const need = !n.low && !l.f && l.m === null && p !== null && p < .99 ? perMonth(n, l) : null;
  if (need) out.push(`الوصول لهدف السنة يحتاج ${amount(need)} ريال في كل شهر باقٍ.`);
  return out.join(" ");
}

export type Hit = { t: Tab; path: string; n: string; where: string };
/** Everything in the four views whose name has the words typed. */
export function findIn(trees: Trees, q: string): Hit[] {
  const s = q.trim().toLowerCase(); if (!s) return [];
  return TABS.flatMap(([t, label]) => trees[t].kids.flatMap(k => [
    ...(k.n.toLowerCase().includes(s) ? [{ t, path: k.id, n: k.n, where: label }] : []),
    ...k.kids.filter(x => x.n.toLowerCase().includes(s)).map(x => ({ t, path: `${k.id}/${x.id}`, n: x.n, where: `${label}، ${k.n}` }))]))
    // the name itself before the places it appears under, and each place once
    .sort((x, y) => Number(x.path.includes("/")) - Number(y.path.includes("/"))).filter((h, i, all) => all.findIndex(o => o.t === h.t && o.n === h.n) === i).slice(0, 8);
}
