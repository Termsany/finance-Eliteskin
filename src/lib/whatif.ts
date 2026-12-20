import { addMonths, monthLabel, r0, VAT_RATE } from "@/lib/fmt";
import { forecast, forecastMonths, MONTHS_AHEAD, vatDue, type CashBasis, type Injection, type Opts } from "@/lib/forecast";

/**
 * «ماذا لو»: a spending decision tried before it is taken — a new rep, a campaign, a new product, a new fixed cost, an
 * asset — run through the cash forecast itself (src/lib/forecast.ts) against the current plan, over 12 months.
 * Its costs go in as expected expenses of their months, its extra sales as forecast sales (collected, paid for and
 * taxed by the forecast's own rules). Pure.
 */

export type WKind = "rep" | "campaign" | "product" | "fixed" | "asset";
export type Decision = {
  id: string; kind: WKind; name: string; start: string;
  /** a cost every month from `start` (salary, rent, samples …), for `months` months (0 = ongoing) */
  monthly: number; months: number;
  /** one payment in `start`: an expense (campaign), an asset (car, device: spread over `life` months in the profit) or stock (paid now, sold later) */
  once: number; once_kind: "expense" | "asset" | "stock"; life: number;
  /** extra net sales a month at full speed, reached over `ramp` months, for `sales_months` (0 = ongoing) */
  sales: number; ramp: number; sales_months: number;
  /** gross margin of the extra sales, %; null = the usual one */
  gm: number | null;
  /** commission on the extra sales, % */
  comm: number;
  approved?: string | null;
};
export const H = 12;
export const KIND_LABEL: Record<WKind, string> = { rep: "مندوب جديد", campaign: "حملة أو مؤتمر", product: "صنف جديد", fixed: "مصروف ثابت جديد", asset: "شراء أصل" };

/** A starting decision of each kind; every figure is the owner's to change. */
export function template(kind: WKind, start: string, comm: number): Decision {
  const base: Decision = { id: Math.random().toString(36).slice(2, 10), kind, name: KIND_LABEL[kind], start, monthly: 0, months: 0, once: 0, once_kind: "expense", life: 60,
    sales: 0, ramp: 1, sales_months: 0, gm: null, comm: 0, approved: null };
  if (kind === "rep") return { ...base, ramp: 4, comm };
  if (kind === "campaign") return { ...base, sales_months: 3 };
  if (kind === "product") return { ...base, once_kind: "stock", ramp: 3 };
  if (kind === "asset") return { ...base, once_kind: "asset" };
  return base;
}

const clean = (v: unknown, lo: number, hi: number, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export function cleanDecision(x: Record<string, unknown>): Decision | null {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(String(x.start)) || !(String(x.kind) in KIND_LABEL)) return null;
  const gm = x.gm === null || x.gm === "" || x.gm === undefined ? null : clean(x.gm, 1, 95);
  return { id: String(x.id || "").replace(/[^\w-]/g, "").slice(0, 20) || Math.random().toString(36).slice(2, 10), kind: x.kind as WKind,
    name: String(x.name || "").trim().slice(0, 80) || KIND_LABEL[x.kind as WKind], start: String(x.start),
    monthly: clean(x.monthly, 0, 1e8), months: Math.round(clean(x.months, 0, 120)), once: clean(x.once, 0, 1e9),
    once_kind: x.once_kind === "asset" || x.once_kind === "stock" ? x.once_kind : "expense", life: Math.round(clean(x.life, 1, 240, 60)),
    sales: clean(x.sales, 0, 1e9), ramp: Math.round(clean(x.ramp, 1, 24, 1)), sales_months: Math.round(clean(x.sales_months, 0, 120)),
    gm, comm: clean(x.comm, 0, 50), approved: typeof x.approved === "string" ? x.approved.slice(0, 10) : null };
}

/** The decision month by month over the forecast's 12 months: its extra sales, cash out, and effect on profit. */
export function decisionMonths(d: Decision, ms: string[], usualGm: number) {
  const gm = d.gm === null ? usualGm : d.gm / 100;
  return ms.map(m => {
    const k = (Number(m.slice(0, 4)) - Number(d.start.slice(0, 4))) * 12 + Number(m.slice(5, 7)) - Number(d.start.slice(5, 7));
    const on = k >= 0;
    const sales = on && (!d.sales_months || k < d.sales_months) ? d.sales * Math.min(1, (k + 1) / Math.max(1, d.ramp)) : 0;
    const monthly = on && (!d.months || k < d.months) ? d.monthly : 0, once = k === 0 ? d.once : 0;
    const comm = sales * d.comm / 100;
    // profit: the sales' margin less the commission and the costs; an asset only by its share of the month; stock is not a cost until sold
    const profit = sales * gm - comm - monthly - (d.once_kind === "expense" ? once : 0) - (d.once_kind === "asset" && on && k < d.life ? d.once / d.life : 0);
    return { m, k, sales, monthly, once, comm, profit, gm };
  });
}

export type Sim = {
  id: string; name: string; kind: WKind;
  rows: Array<{ m: string; label: string; base: number; balance: number; diff: number; sales: number; profit: number }>;
  lowest: { label: string; balance: number }; below: { label: string; balance: number } | null;
  /** the capital injection that keeps every month at the floor, in the first month under it (0: none) */
  inject: number;
  /** the profit it adds (negative: takes) in the fiscal year's remaining months, and over 12 months */
  profit_year: number; profit_12: number;
  /** the month the balance is back to where it would have been without it (null: not within 12 months) */
  payback: string | null;
  /** the extra sales a month that cover its monthly cost (null: no monthly cost, or the margin left after commission is nil) */
  breakeven: number | null;
};

/**
 * The current plan and each decision on top of it. b, o, sales, inj: the forecast as the page runs it (the sales of
 * months past the seventh repeat the last one, as the forecast does). `yearEnd`: the last month of the fiscal year.
 */
export function simulate(b: CashBasis, o: Opts, sales: Record<string, number>, inj: Injection[], floor: number, decisions: Decision[], yearEnd: string) {
  const ms = forecastMonths(b.today, H - 1);
  const full = Object.fromEntries(ms.map((m, t) => [m, sales[m] ?? sales[ms[Math.min(t, MONTHS_AHEAD)]] ?? 0]));
  const base = forecast(b, o, full, inj, H).rows;
  const baseLow = base.reduce((a, r) => r.balance < a.balance ? r : a, base[0]);
  const sims: Sim[] = decisions.map(d => {
    const dm = decisionMonths(d, ms, o.gm);
    const additions = { ...b.additions };
    const add = (m: string, v: number) => { additions[m] = (additions[m] || 0) + v; };
    let stock = d.once_kind === "stock" ? d.once : 0;
    dm.forEach((x, t) => {
      add(x.m, x.monthly + x.comm + x.once);
      // the forecast books the VAT of these sales at its usual margin: correct it to this decision's, in the month the return is paid
      if (x.sales > 0) add(vatDue(x.m, b.vat_filing), x.sales * VAT_RATE * (x.gm - o.gm));
      // the forecast pays the goods behind the sales at its usual margin: correct to this decision's margin, and take
      // them from the stock bought upfront until it is used up
      if (x.sales > 0 && t + b.lag_out < H) {
        const m2 = ms[t + b.lag_out];
        add(m2, x.sales * (o.gm - x.gm) * (1 + VAT_RATE));
        if (stock > 0) { const used = Math.min(stock, x.sales * (1 - x.gm) * (1 + VAT_RATE)); stock -= used; add(m2, -used); }
      }
    });
    const s2 = Object.fromEntries(ms.map((m, t) => [m, full[m] + dm[t].sales]));
    const run = forecast({ ...b, additions }, o, s2, inj, H).rows;
    const rows = run.map((r, t) => ({ m: r.m, label: r.label, base: base[t].balance, balance: r.balance, diff: r0(r.balance - base[t].balance), sales: r0(dm[t].sales), profit: r0(dm[t].profit) }));
    const low = rows.reduce((a, r) => r.balance < a.balance ? r : a, rows[0]);
    const firstBelow = rows.findIndex(r => r.balance < floor);
    const inject = firstBelow < 0 ? 0 : Math.ceil((floor - Math.min(...rows.slice(firstBelow).map(r => r.balance))) / 1000) * 1000;
    // payback: once the balance has gone under the plan, the first month it is back at or above it and stays there
    const spent = rows.findIndex(r => r.diff < -1);
    let payback: string | null = null;
    if (spent >= 0) { const back = rows.findIndex((r, t) => t > spent && rows.slice(t).every(x => x.diff >= -1)); payback = back >= 0 ? rows[back].label : null; }
    const margin = (d.gm === null ? o.gm : d.gm / 100) - d.comm / 100;
    return { id: d.id, name: d.name, kind: d.kind, rows, lowest: { label: low.label, balance: low.balance }, below: firstBelow >= 0 ? { label: rows[firstBelow].label, balance: rows[firstBelow].balance } : null,
      inject, profit_year: r0(dm.filter(x => x.m <= yearEnd).reduce((t, x) => t + x.profit, 0)), profit_12: r0(dm.reduce((t, x) => t + x.profit, 0)),
      payback: spent < 0 ? monthLabel(ms[0]) : payback, breakeven: d.monthly > 0 && margin > 0 ? r0(d.monthly / margin) : null };
  });
  const firstBelow = base.findIndex(r => r.balance < floor);
  return {
    months: ms.map(m => ({ m, label: monthLabel(m) })),
    base: { rows: base.map(r => ({ m: r.m, label: r.label, balance: r.balance })), lowest: { label: baseLow.label, balance: baseLow.balance },
      below: firstBelow >= 0 ? { label: base[firstBelow].label, balance: base[firstBelow].balance } : null,
      inject: firstBelow < 0 ? 0 : Math.ceil((floor - Math.min(...base.slice(firstBelow).map(r => r.balance))) / 1000) * 1000 },
    sims,
  };
}

/** What approving a decision writes: its costs as the app's expected expenses, and its extra sales added to the saved forecast. */
export function approval(d: Decision, today: string, ms: string[], usualGm: number) {
  const exps: Array<{ name: string; cat: string; amount: number; type: "fixed" | "temp" | "once"; start?: string; end?: string; date?: string; note: string }> = [];
  const cat = d.kind === "rep" ? "مرتبات" : d.kind === "campaign" ? "تسويق" : "أخرى";
  if (d.monthly > 0) exps.push(d.months ? { name: d.name, cat, amount: d.monthly, type: "temp", start: d.start, end: addMonths(d.start, d.months - 1), note: "من «ماذا لو»" }
    : { name: d.name, cat, amount: d.monthly, type: "fixed", start: d.start, note: "من «ماذا لو»" });
  if (d.once > 0 && d.once_kind === "expense") exps.push({ name: d.name, cat, amount: d.once, type: "once", date: d.start === today.slice(0, 7) ? today : `${d.start}-01`, note: "من «ماذا لو»" });
  const sales = Object.fromEntries(decisionMonths(d, ms, usualGm).filter(x => x.sales > 0).map(x => [x.m, r0(x.sales)]));
  return { exps, sales };
}
