/**
 * «التزامات الشهر» in «Status» (owner's request, 2 Jan 2027): what the company has to pay in a month — the suppliers' invoices that fall
 * due in it (and what is late from before), and the fixed costs: the wages, the rent and what he wrote himself in «المصروفات». Pure.
 * The other spending is not here: it has its own yearly budget beside this.
 */
import type { CatKey } from "@/lib/expenses";
import { activeIn, type AppExpense } from "@/lib/app-expenses";
import { addMonths, monthEnd, monthLabel, r2 } from "@/lib/fmt";

/** v: the month's whole amount; paid: what Daftra already has of it this month; late: the part that was due before today. */
export type Due = { id: string; k: "sup" | "fix"; n: string; v: number; paid: number; left: number; /** the nearest day it is due, when it has one */ due: string | null; late: number; note: string };
export type DueMonth = { m: string; label: string; rows: Due[]; sup: number; fix: number; paid: number; left: number };
export type DuesIn = {
  today: string; booksStart: string | null;
  open: Array<{ no: string; party: string; party_id: number | null; unpaid: number; due: string }>;
  /** payments made to suppliers this month, each with the day its invoice was due */ paid: Array<{ party: string; party_id: number | null; amount: number; due: string }>;
  /** operating expenses of the last months, a payment spread over months left out (it is paid once) */ spent: Array<{ date: string; cat: CatKey; account: string; amount: number }>;
  app: AppExpense[];
  /** the wages of a month from the salary slips or the staff list; null when no staff are recorded */ wages: Record<string, { amount: number; n: number; slips: boolean } | null>;
};

const WAGE = /رواتب|راتب|أجور|اجور|أجر|بدل/i, GOSI = /تأمينات|تامينات|gosi/i;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mon = (d: string) => d.slice(0, 7);

/** The rent and wage accounts Daftra shows in most of the closed months it has (six at most), at their usual month. */
function usual(x: DuesIn) {
  const cur = mon(x.today), from = mon(x.booksStart ?? x.spent.reduce((a, e) => e.date < a ? e.date : a, x.today));
  const months = Array.from({ length: 6 }, (_, i) => addMonths(cur, i - 6)).filter(m => m >= from), by = new Map<string, { cat: CatKey; per: Map<string, number> }>();
  for (const e of x.spent) {
    if (e.cat !== "salaries" && e.cat !== "rent") continue;
    const m = mon(e.date), a = by.get(e.account) ?? by.set(e.account, { cat: e.cat, per: new Map() }).get(e.account)!; a.per.set(m, (a.per.get(m) ?? 0) + e.amount);
  }
  return [...by].map(([account, a]) => ({ account, cat: a.cat, now: r2(a.per.get(cur) ?? 0), had: months.filter(m => (a.per.get(m) ?? 0) > 0), per: a.per }))
    .map(a => ({ ...a, v: a.had.length && a.had.length >= Math.ceil(months.length * .75) ? r2(median(a.had.map(m => a.per.get(m)!))) : 0 }));
}

export function shapeDues(x: DuesIn): DueMonth[] {
  const cur = mon(x.today), seen = usual(x);
  return [cur, addMonths(cur, 1)].map(m => {
    const now = m === cur, end = monthEnd(m), rows: Due[] = [], sup = new Map<string, Due>();
    const at = (p: { party: string; party_id: number | null }) => { const id = p.party_id != null ? `s${p.party_id}` : `s:${p.party}`; return sup.get(id) ?? sup.set(id, { id, k: "sup", n: p.party, v: 0, paid: 0, left: 0, due: null, late: 0, note: "" }).get(id)!; };
    for (const o of x.open) {
      if (!(o.unpaid > 0) || o.due > end || (!now && mon(o.due) !== m)) continue;
      const r = at(o); r.v += o.unpaid; r.left += o.unpaid; if (o.due < x.today) r.late += o.unpaid; else if (!r.due || o.due < r.due) r.due = o.due;
    }
    if (now) for (const p of x.paid) if (p.amount > 0 && p.due <= end) { const r = at(p); r.v += p.amount; r.paid += p.amount; }
    rows.push(...[...sup.values()].sort((a, b) => b.v - a.v));

    const fix = (id: string, n: string, v: number, paid: number, note: string, due: string | null = null) => { if (v > 0) { const got = now ? Math.min(v, Math.max(0, paid)) : 0; rows.push({ id, k: "fix", n, v, paid: got, left: v - got, due, late: 0, note }); } };
    const w = x.wages[m] ?? null, pay = seen.filter(a => a.cat === "salaries" && WAGE.test(a.account) && !GOSI.test(a.account));
    if (w) fix("wages", "الرواتب", w.amount, pay.reduce((s, a) => s + a.now, 0), `${w.slips ? "من قسائم الشهر" : "من قائمة الموظفين"}، عدد الموظفين ${w.n}`);
    for (const a of seen) {
      // the slips say what the wages are: Daftra's wage accounts are then only what was paid of them, and a bonus or commission is not fixed
      if (a.cat === "salaries" && !GOSI.test(a.account) && (w || !WAGE.test(a.account))) continue;
      fix(`a:${a.account}`, a.account, a.v, a.now, "المعتاد كل شهر في دفترة");
    }
    // written in «المصروفات» because Daftra has none of them; his own wage line gives way to the slips
    for (const e of x.app) if (activeIn(e, m) && !(w && e.cat === "مرتبات")) fix(`e${e.id}`, e.name, e.amount, 0, e.type === "once" ? "مرة واحدة، من «المصروفات»" : "من «المصروفات»", e.type === "once" ? e.date : null);

    for (const r of rows) { r.v = r2(r.v); r.paid = r2(r.paid); r.left = r2(r.left); r.late = r2(r.late); }
    const sum = (f: (r: Due) => number) => r2(rows.reduce((s, r) => s + f(r), 0));
    return { m, label: monthLabel(m), rows, sup: sum(r => r.k === "sup" ? r.left : 0), fix: sum(r => r.k === "fix" ? r.left : 0), paid: sum(r => r.paid), left: sum(r => r.left) };
  });
}

/** At most `n` tiles: the biggest suppliers and fixed costs by name, the rest of each kind in one. */
export function tiles(rows: Due[], n = 4): Due[] {
  return (["sup", "fix"] as const).flatMap(k => {
    const all = rows.filter(r => r.k === k).sort((a, b) => b.v - a.v); if (all.length <= n) return all;
    const rest = all.slice(n - 1), sum = (f: (r: Due) => number) => r2(rest.reduce((s, r) => s + f(r), 0));
    return [...all.slice(0, n - 1), { id: `${k}-rest`, k, n: k === "sup" ? "باقي الموردين" : "باقي الثابتة", v: sum(r => r.v), paid: sum(r => r.paid), left: sum(r => r.left), late: sum(r => r.late), due: rest.map(r => r.due).filter((d): d is string => !!d).sort()[0] ?? null, note: rest.map(r => r.n).join("، ") }];
  });
}
