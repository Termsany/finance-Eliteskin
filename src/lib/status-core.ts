/**
 * «Status» (owner's request, 2 Jan 2027): the year and the month on one screen to show: the company's sales against its target, each
 * product line against its own, the profit, and what is left of the year's spending budget. The pure half: the owner's targets as
 * kept and checked, which Daftra product belongs to which line, and the figures put together. No db import: the page uses it too.
 */
import { CATS, CAT_KEYS, type CatKey } from "@/lib/expenses";
import { parseAmount } from "@/lib/amount";
import { daysBetween, MONTHS_AR, r2, whole } from "@/lib/fmt";
import { tiles, type DueMonth } from "@/lib/dues";

export type Line = { id: string; name: string; /** riyals for the year, before VAT; null: none set */ target: number | null };
export type StatusPlan = { /** the company's sales target; null: the lines' targets added up */ sales: number | null; lines: Line[];
  /** product key → line id ("" = other products), where the owner chose it himself */ assign: Record<string, string>;
  /** the year's budget by heading, where it is not the approved one of «الموازنة» */ budget: Partial<Record<CatKey, number>>;
  /** each calendar month's share of the year's sales target, in %: 12 numbers that make 100 */ split: number[] };

/** The owner's own split of the 2027 target over January…December (26 Dec 2026). */
export const SPLIT = [7, 10, 10, 8, 9, 9, 7, 6, 9, 8, 8, 9];
/** The 2027 lines, and how each is known in a Daftra product's name. */
const KNOWN: Array<[string, string, RegExp]> = [["arche", "ARCHE", /arche|ارش|آرش/i], ["dermomine", "Dermomine", /dermo?mine|ديرمو?ماين|درمو?ماين/i], ["prp", "PRP", /prp|t-?lab|بي ار بي/i],
  ["grow", "GROW", /\bgrow?\b/i], ["pdrn", "PDRN", /pdrn/i], ["lidocaine", "Lidocaine", /lidoca|ليدوك/i], ["spectra", "Spectra Lab", /spectra/i]];
/** Salaries and rent are fixed: they are not part of this budget. */
export const BUDGET_KEYS = CAT_KEYS.filter(k => k !== "salaries" && k !== "rent");
export const emptyPlan = (): StatusPlan => ({ sales: null, lines: KNOWN.map(([id, name]) => ({ id, name, target: null })), assign: {}, budget: {}, split: [...SPLIT] });

const squash = (s: string) => s.toLowerCase().replace(/[\s\-_.]+/g, "");
/** The line a product belongs to: the owner's choice, else the line its name speaks of; "" when none does. */
export function lineOf(p: { key: string; name: string }, plan: Pick<StatusPlan, "lines" | "assign">): string {
  const ids = new Set(plan.lines.map(l => l.id)), own = plan.assign[p.key];
  if (own !== undefined && (own === "" || ids.has(own))) return own;
  const k = KNOWN.find(([id, , re]) => ids.has(id) && re.test(p.name)); if (k) return k[0];
  return plan.lines.find(l => !KNOWN.some(x => x[0] === l.id) && squash(l.name).length > 1 && squash(p.name).includes(squash(l.name)))?.id ?? "";
}

export type PlanCheck = { ok: true; plan: StatusPlan } | { ok: false; error: string };
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** A year's targets as sent by the page: every amount readable, the split makes 100%, or nothing is saved. */
export function checkPlan(v: unknown): PlanCheck {
  const no = (error: string): PlanCheck => ({ ok: false, error });
  if (!obj(v) || !Array.isArray(v.lines)) return no("بيانات غير صحيحة.");
  const amount = (raw: unknown, label: string) => parseAmount(raw ?? "", { label, max: 1e9, allowBlank: true });
  const sales = amount(v.sales, "هدف الشركة"); if (!sales.ok) return no(sales.error);
  if (v.lines.length > 12) return no("أقصى عدد للأصناف 12.");
  const lines: Line[] = [], names = new Set<string>();
  for (const [i, l] of v.lines.entries()) {
    if (!obj(l)) return no("صنف غير صحيح.");
    const name = String(l.name ?? "").trim().slice(0, 40), id = String(l.id ?? "").trim();
    if (!name) return no(`اكتب اسم الصنف رقم ${i + 1}.`);
    if (!/^[a-z0-9-]{1,40}$/.test(id) || lines.some(x => x.id === id)) return no(`صنف «${name}» غير صحيح.`);
    if (names.has(squash(name))) return no(`الصنف «${name}» مكتوب مرتين.`); names.add(squash(name));
    const t = amount(l.target, `هدف ${name}`); if (!t.ok) return no(t.error);
    lines.push({ id, name, target: t.value ? r2(t.value) : null });
  }
  const budget: StatusPlan["budget"] = {};
  for (const [k, raw] of Object.entries(obj(v.budget) ? v.budget : {})) {
    if (!(BUDGET_KEYS as string[]).includes(k)) return no("بند غير معروف في الميزانية.");
    const b = amount(raw, `ميزانية ${CATS[k as CatKey].label}`); if (!b.ok) return no(b.error);
    if (b.value !== null) budget[k as CatKey] = r2(b.value);
  }
  const split = Array.isArray(v.split) ? v.split.map(x => { const n = parseAmount(x, { max: 100, decimals: 2 }); return n.ok ? n.value ?? NaN : NaN; }) : [];
  if (split.length !== 12 || split.some(x => !Number.isFinite(x))) return no("اكتب نسبة كل شهر من الـ12.");
  const all = r2(split.reduce((a, b) => a + b, 0)); if (Math.abs(all - 100) > .01) return no(`مجموع نسب الأشهر ${all}%، ويجب أن يكون 100%.`);
  const ids = new Set(lines.map(l => l.id)), assign: Record<string, string> = {};
  for (const [k, id] of Object.entries(obj(v.assign) ? v.assign : {})) if (/^[pn]/.test(k) && k.length < 200 && (id === "" || ids.has(String(id)))) assign[k] = String(id);
  return { ok: true, plan: { sales: sales.value ? r2(sales.value) : null, lines, assign, budget, split } };
}

/** The year so far (`y`) and this month (`m`). */
export type Two = { y: number; m: number };
export type StatusLine = { id: string; name: string; t: Two | null; s: Two; /** sales less the cost of the goods */ g: Two; /** some of its cost is not known, so its profit reads high */ part: boolean; /** the target came from «الميدان» */ crm: boolean };
export type Bank = { v: number | null; floor: number | null; /** typed by hand on this day, as Daftra has none */ typed: string | null; /** some bank accounts have no figure in Daftra */ part: boolean };
export type StatusData = {
  today: string; /** the fiscal year's first month, and its name */ first: string; label: string; month: string;
  /** the share of the target that should be reached by today, and of the year gone by */ due: Two; gone: number; /** months left in the year, working days (Sun–Thu) left in the month */ left: { months: number; days: number };
  sync: { at: string | null; ok: boolean | null; running: boolean };
  /** what is in the bank now (the bank accounts only, no treasury); v null: not known. floor: the safe limit */ bank: Bank;
  /** what has to be paid this month and the next: suppliers and fixed costs */ dues: DueMonth[];
  sales: Two; target: Two | null; gross: Two; opex: Two; other: Two; net: Two; /** the saved profit goal */ goal: Two | null; lines: StatusLine[];
  budget: Array<{ id: CatKey; n: string; t: number | null; s: number }>;
  /** the last 30 days' sales, oldest first */ days: number[]; /** the newest invoices, each under the line that sold most in it */ fresh: Array<{ id: number; line: string; net: number }>;
  plan: StatusPlan; saved: boolean; products: Array<{ key: string; name: string; line: string }>; /** the year's target of each line in «الميدان», when all 12 months are there */ crm: Record<string, number>; /** the approved budget of «الموازنة» for the year */ approved: Partial<Record<CatKey, number>>;
};

export type StatusIn = { bank: Bank; dues: DueMonth[]; today: string; months: string[]; plan: StatusPlan; saved: boolean; sync: StatusData["sync"]; label: string; month: string;
  monthly: Array<{ m: string; sales: number; cogs: number; opex: number; other: number; net: number }>;
  /** the year's sold and returned product lines */ sold: Array<{ date: string; key: string; item: string; net: number; cogs: number | null }>;
  spent: Array<{ date: string; cat: CatKey; amount: number }>; goal: { total: number; month: number } | null;
  products: Array<{ key: string; name: string }>; crm: Array<{ key: string; name: string; m: string; target: number }>; approved: StatusData["approved"];
  invoices: Array<{ id: number; date: string; net: number; key: string; item: string }> };

const two = (): Two => ({ y: 0, m: 0 });
const round = (t: Two): Two => ({ y: r2(t.y), m: r2(t.m) });
const day = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const daysIn = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();

export function shapeStatus(x: StatusIn): StatusData {
  const { today, months, plan } = x, cur = today.slice(0, 7), td = months.indexOf(cur), frac = Number(today.slice(8, 10)) / daysIn(cur);
  const share = (m: string) => plan.split[Number(m.slice(5, 7)) - 1] / 100, mShare = share(cur);
  const due: Two = { y: months.slice(0, td).reduce((s, m) => s + share(m), 0) + mShare * frac, m: frac };
  const sum = (f: (m: StatusIn["monthly"][number]) => number) => x.monthly.reduce((t, m) => months.includes(m.m) ? { y: t.y + f(m), m: t.m + (m.m === cur ? f(m) : 0) } : t, two());
  const spread = (t: number | null | undefined): Two | null => t ? { y: r2(t), m: r2(t * mShare) } : null;

  // «الميدان» keeps a target per product and month: it is the line's year only when none of the months is missing
  const by = new Map<string, Map<string, number>>();
  for (const c of x.crm) { const id = lineOf(c, plan); if (!id || !months.includes(c.m)) continue; const l = by.get(id) ?? by.set(id, new Map()).get(id)!; l.set(c.m, (l.get(c.m) ?? 0) + c.target); }
  const crm = Object.fromEntries([...by].filter(([, m]) => months.every(k => (m.get(k) ?? 0) > 0)).map(([id, m]) => [id, r2([...m.values()].reduce((a, b) => a + b, 0))]));

  const acc = new Map<string, { s: Two; g: Two; part: boolean }>(), at = (id: string) => acc.get(id) ?? acc.set(id, { s: two(), g: two(), part: false }).get(id)!;
  for (const l of x.sold) {
    const m = l.date.slice(0, 7); if (!months.includes(m)) continue;
    const a = at(lineOf({ key: l.key, name: l.item }, plan)), g = l.net - (l.cogs ?? 0);
    a.s.y += l.net; a.g.y += g; if (m === cur) { a.s.m += l.net; a.g.m += g; } if (l.cogs === null) a.part = true;
  }
  const lines: StatusLine[] = plan.lines.map(l => { const a = acc.get(l.id), t = l.target ?? crm[l.id] ?? null; return { id: l.id, name: l.name, t: spread(t), s: round(a?.s ?? two()), g: round(a?.g ?? two()), part: !!a?.part, crm: l.target === null && t !== null }; });
  const sales = sum(m => m.sales), rest = acc.get("") ?? { s: two(), g: two(), part: false };
  // what the lines do not explain (products of no line, an invoice with no items) is its own card, so the cards add up to the company's sales
  const gap = round({ y: sales.y - lines.reduce((s, l) => s + l.s.y, 0), m: sales.m - lines.reduce((s, l) => s + l.s.m, 0) });
  if (Math.abs(gap.y) > .5 || Math.abs(gap.m) > .5) lines.push({ id: "", name: "أصناف أخرى", t: null, s: gap, g: round(rest.g), part: rest.part || Math.abs(gap.y - rest.s.y) > .5, crm: false });

  const spent = new Map<CatKey, number>(); for (const e of x.spent) if (months.includes(e.date.slice(0, 7))) spent.set(e.cat, (spent.get(e.cat) ?? 0) + e.amount);
  const budget = BUDGET_KEYS.map(id => ({ id, n: CATS[id].label, t: plan.budget[id] ?? x.approved[id] ?? null, s: r2(spent.get(id) ?? 0) })).filter(b => (b.t ?? 0) > 0 || Math.abs(b.s) > .5);

  const perDay = new Map<string, number>(); for (const i of x.invoices) perDay.set(i.date, (perDay.get(i.date) ?? 0) + i.net);
  let workdays = 0; for (let d = today; d.slice(0, 7) === cur; d = iso(day(d, 1))) if (![5, 6].includes(day(d, 0).getUTCDay())) workdays++;
  const added = lines.reduce((s, l) => s + (l.t?.y ?? 0), 0);
  return { today, first: months[0], label: x.label, month: x.month, due, gone: (td + frac) / 12, left: { months: 11 - td + 1 - frac, days: workdays }, sync: x.sync, bank: x.bank, dues: x.dues,
    sales: round(sales), target: spread(plan.sales ?? added), gross: round(sum(m => m.sales - m.cogs)), opex: round(sum(m => m.opex)), other: round(sum(m => m.other)), net: round(sum(m => m.net)),
    goal: x.goal && x.goal.total > 0 ? { y: r2(x.goal.total), m: r2(x.goal.month) } : null, lines, budget,
    days: Array.from({ length: 30 }, (_, i) => Math.max(0, r2(perDay.get(iso(day(today, i - 29))) ?? 0))),
    fresh: [...x.invoices].filter(i => i.net > 0).sort((a, b) => b.id - a.id).slice(0, 12).map(i => ({ id: i.id, line: lineOf({ key: i.key, name: i.item }, plan), net: r2(i.net) })),
    plan, saved: x.saved, products: x.products.map(p => ({ ...p, line: lineOf(p, plan) })), crm, approved: x.approved };
}

/* ───────────── what the screen says ───────────── */
export type Per = "y" | "m";
/** Reached what was due by today, within 3% of it. */
export const onTrack = (s: number, t: number, due: number) => s / t >= due * .97;
/** «480 ألف»، «1.46 مليون»: short enough to read from across the room. */
export function say(v: number): string {
  const a = Math.abs(v), s = v <= -.5 ? "\u200e−" : "";
  if (a >= 999_500) return `${s}${Number((a / 1e6).toFixed(2))}\u00a0مليون`;
  return a >= 1000 ? `${s}${Number((a / 1e3).toFixed(a >= 1e5 ? 0 : 1))}\u00a0ألف` : `${s}${Math.round(a)}`;
}
export const pct = (v: number) => `${v <= -.005 ? "\u200e−" : ""}${Math.abs(Math.round(v * 100))}%`;
export const leftOf = (t: number, s: number) => s >= t ? "اكتمل" : say(t - s);
/** Spending is ahead of the year by more than 5 points, or over its budget. */
export const overPace = (b: { t: number | null; s: number }, gone: number) => b.t !== null && b.s > 0 && (b.t <= 0 || b.s / b.t > gone + .05);

export function headline(d: StatusData, per: Per): string {
  const w = per === "y" ? "السنة" : "الشهر", s = d.sales[per], t = d.target?.[per];
  return !t ? `مبيعات ${w}: ${say(s)} ريال` : s >= t ? `تحقق هدف ${w}` : `وصلنا ${pct(s / t)} من هدف ${w}، والباقي ${say(t - s)} ريال`;
}
/** Where the bank stands against the safe limit. */
export const bankNote = (b: Bank) => b.v === null ? "غير معروف الآن" : b.floor === null || b.floor <= 0 ? "رصيد البنك اليوم" : b.v >= b.floor ? `أعلى من الحد الآمن بـ ${say(b.v - b.floor)} ريال` : `أقل من الحد الآمن بـ ${say(b.floor - b.v)} ريال`;
/** «15 يناير»، with how near it is. */
export function dayOf(d: string, today: string): string {
  const n = daysBetween(today, d), on = `${Number(d.slice(8, 10))} ${MONTHS_AR[Number(d.slice(5, 7)) - 1]}`;
  return n === 0 ? "اليوم" : n === 1 ? "غدًا" : on;
}
/** What the bank keeps after everything still to be paid this month; collections to come are not counted. */
export function afterDues(d: Pick<StatusData, "bank" | "dues">): { ok: boolean; text: string } | null {
  const left = d.dues[0]?.left ?? 0; if (d.bank.v === null || left <= 0) return null;
  const v = d.bank.v - left; return v >= 0 ? { ok: true, text: `يبقى في البنك بعدها ${say(v)} ريال` } : { ok: false, text: `البنك لا يكفي، ينقصه ${say(-v)} ريال` };
}
/** The month's dues open by themselves in its first ten days; the spending budget after that. */
export const duesFirst = (today: string) => Number(today.slice(8, 10)) <= 10;
const name = (n: string) => `\u2068${n}\u2069`;
const need = (d: StatusData, per: Per, t: number, s: number) => s >= t ? "تحقق الهدف." :
  per === "y" ? d.left.months >= 1 ? `الوصول للهدف يحتاج ${say((t - s) / d.left.months)} ريال كل شهر.` : `الباقي ${say(t - s)} ريال هذا الشهر.` : d.left.days ? `الوصول للهدف يحتاج ${say((t - s) / d.left.days)} ريال كل يوم عمل.` : `الباقي ${say(t - s)} ريال.`;
export type Focus = { k: "all" | "net" | "bank" } | { k: "line" | "budget" | "due"; id: string };
export function explain(d: StatusData, per: Per, p: Focus): string {
  if (p.k === "bank") return d.bank.v === null ? "رصيد البنك غير معروف الآن: لم يصل من دفترة." : `${bankNote(d.bank)}.${d.bank.part ? " بعض الحسابات البنكية بلا رصيد في دفترة، فالرقم قد يكون ناقصًا." : ""}${d.bank.typed ? " الرقم مكتوب يدويًا وليس من دفترة." : " الرقم من حسابات البنك في دفترة، بدون الخزينة."}`;
  if (p.k === "due") {
    const r = tiles(d.dues[0]?.rows ?? []).find(x => x.id === p.id); if (!r) return "";
    return `${name(r.n)}: ${r.left <= 0 ? `سُدد بالكامل، ${whole(r.v)} ريال.` : `الباقي ${whole(r.left)} ريال${r.paid > 0 ? ` من ${whole(r.v)}` : ""}.`}${r.late > 0 ? r.late >= r.left ? " فات موعده." : ` منه ${whole(r.late)} ريال فات موعدها.` : ""}${r.due && r.left > r.late ? ` أقرب موعد: ${dayOf(r.due, d.today)}.` : ""}${r.note ? ` ${r.note}.` : ""}`;
  }
  if (p.k === "net") return `الربح قبل المصروفات ${say(d.gross[per])}${Math.abs(d.other[per]) > .5 ? `، وإيرادات أخرى ${say(d.other[per])}` : ""}، ناقص كل المصروفات الثابتة وغير الثابتة ${say(d.opex[per])}، فيبقى ${say(d.net[per])} ريال.${d.goal ? "" : " لا هدف ربح محفوظ لهذه السنة."}`;
  if (p.k === "budget") {
    const b = d.budget.find(x => x.id === p.id); if (!b) return "";
    if (b.t === null) return `صُرف ${say(b.s)} ريال، ولا ميزانية مكتوبة لهذا البند.`;
    if (b.s > b.t) return `تجاوز الميزانية بـ ${say(b.s - b.t)} ريال.`;
    return `مضى ${pct(d.gone)} من السنة وصُرف ${b.t > 0 ? pct(b.s / b.t) : "0%"} من الميزانية.${d.left.months >= 1 ? ` المتاح ${say((b.t - b.s) / d.left.months)} ريال كل شهر حتى آخر السنة.` : ""}${overPace(b, d.gone) ? " الصرف أسرع من المتوقع." : ""}`;
  }
  if (p.k === "line") {
    const l = d.lines.find(x => x.id === p.id); if (!l) return "";
    const part = l.part ? " تكلفة بعض مبيعاته غير معروفة، فربحه الحقيقي أقل." : l.s[per] > 0 ? ` كل 100 ريال بيع منه ربحها ${Math.round(l.g[per] / l.s[per] * 100)}.` : "";
    if (!l.t) return `${name(l.name)}: لا هدف مكتوب له.${part}`;
    const due = l.t[per] * d.due[per] - l.s[per];
    return `${name(l.name)} ${l.s[per] >= l.t[per] ? "حقق هدفه." : onTrack(l.s[per], l.t[per], d.due[per]) ? `على المسار. ${need(d, per, l.t[per], l.s[per])}` : `متأخر عن المتوقع بـ ${say(due)} ريال. ${need(d, per, l.t[per], l.s[per])}`}${part}`;
  }
  const t = d.target?.[per]; if (!t) return "اكتب أهداف السنة ليظهر الباقي والمسار.";
  const late = d.lines.filter(l => l.t && !onTrack(l.s[per], l.t[per], d.due[per])).map(l => name(l.name)), set = d.lines.some(l => l.t);
  return `${need(d, per, t, d.sales[per])}${late.length ? ` يحتاج دفعة: ${late.join("، ")}.` : set ? " كل الأصناف على المسار." : ""}`;
}
