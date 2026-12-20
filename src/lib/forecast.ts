import { addMonths, monthLabel, r0, VAT_RATE } from "@/lib/fmt";

/**
 * The cash forecast — the ONLY cash projection in the app. Month by month for this month and the next six:
 *  in:  open customer invoices from Daftra (the collection rate of them, on their due date; overdue ones over this month and next)
 *       + the forecast sales, collected with VAT `lag_in` months after the sale
 *  out: open supplier invoices from Daftra less the open offsets each supplier still owes us
 *       + the goods behind the forecast sales: sales × (1 − gross margin) with VAT, `lag_out` months after the sale
 *       + the expected expenses: the usual monthly expenses + what the owner recorded in the app for that month
 *         (the same figure as break-even: finance `planning`); this month only what is not yet in Daftra
 *       + VAT: the net VAT of each month, paid the month after its filing period ends (monthly or quarterly)
 *       + financing instalments
 *  and the owner's injections (partner capital or financing).
 * Pure — the page runs it on every keystroke; the server only loads the basis (`cash-basis.ts`).
 */
export const MONTHS_AHEAD = 6;
const VAT = VAT_RATE;

export type Injection = { id: string; month: string; amount: number; kind: "capital" | "loan"; n: number; rate: number; grace: number };
/** opex: the owner's figure for the usual monthly expenses — also used by break-even and the targets (finance `planning`) */
export type Saved = { sales: Record<string, number>; floor: number | null; injections: Injection[]; opex: number | null };
export type Scenario = "low" | "base" | "high";
export const SCENARIOS: Record<Scenario, { label: string; sales: number; collect: number }> = {
  low: { label: "متحفظ", sales: 0.85, collect: -0.1 }, base: { label: "متوقع", sales: 1, collect: 0 }, high: { label: "متفائل", sales: 1.15, collect: 0.05 },
};

export type CashBasis = {
  today: string;
  opening: number;
  /** open customer invoices; `key` is the collections page's party key (`id:…` or `n:name`) */
  ar: Array<{ unpaid: number; due: string; key?: string }>;
  /** open promises to pay by party key: the amount still to come and its date (today or later) */
  promised?: Record<string, Array<{ amount: number; date: string }>>;
  ap: Array<{ key: string; party: string; unpaid: number; due: string }>;
  /** open offsets by supplier key (`id:…` or `n:name`, as on the suppliers page) */
  offsets: Record<string, number>;
  collect: number;              // share of the open customer invoices that gets collected (0–1)
  lag_in: number; lag_out: number;
  gm: number;                   // the usual gross margin (0–1) — the same one break-even uses
  usual_opex: number;           // the usual monthly operating expenses (Daftra's average, or the owner's figure)
  spent_this_month: number;     // operating expenses Daftra already has this month
  sold_this_month: number;      // net sales Daftra already has this month
  additions: Record<string, number>;   // expenses recorded in the app, by month
  /** the approved expense budget's total by month when linked to the plans: it replaces the usual expenses in its months */
  budget?: Record<string, number>;
  vat_filing: "monthly" | "quarterly";
  /** net VAT (output − input) of months whose return is not filed yet, from Daftra */
  vat_open: Record<string, number>;
};
export type Opts = { collect: number; gm: number; usual_opex: number };
export type FcRow = { m: string; label: string; sales: number; collections: number; suppliers: number; goods: number; expenses: number; vat: number;
  inject: number; installment: number; net: number; balance: number };

const diff = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
export const annuity = (ratePct: number, n: number) => { const i = ratePct / 100 / 12; return n <= 0 ? 0 : i > 0 ? i / (1 - Math.pow(1 + i, -n)) : 1 / n; };

/** This month and the next six. */
export const forecastMonths = (today: string, n = MONTHS_AHEAD) => Array.from({ length: n + 1 }, (_, i) => addMonths(today.slice(0, 7), i));
/** The month a month's VAT is paid: the month after its filing period (calendar quarters when quarterly). */
export const vatDue = (m: string, filing: CashBasis["vat_filing"]) => filing === "monthly" ? addMonths(m, 1) : addMonths(m, 3 - ((Number(m.slice(5, 7)) - 1) % 3));

/** Open offsets that can really come off: each supplier's are capped at what that supplier is owed. */
export function offsetsApplied(ap: Array<{ key: string; unpaid: number }>, offsets: Record<string, number>) {
  const owed: Record<string, number> = {};
  for (const x of ap) owed[x.key] = (owed[x.key] || 0) + x.unpaid;
  return Object.entries(offsets).reduce((s, [k, v]) => s + Math.max(0, Math.min(v, owed[k] || 0)), 0);
}

export function defaultOpts(b: CashBasis, saved?: Partial<Saved> | null): Opts {
  return { collect: b.collect, gm: b.gm, usual_opex: saved?.opex ?? b.usual_opex };
}
/**
 * The expected expenses of a month: the month's approved budget (when linked), else the usual expenses; + the app's for that month
 * (this month: only what Daftra doesn't have yet).
 */
export const expensesOf = (b: CashBasis, o: Opts, m: string) => {
  const usual = b.budget?.[m] ?? o.usual_opex;
  return (m === b.today.slice(0, 7) ? Math.max(0, usual - b.spent_this_month) : usual) + (b.additions[m] || 0);
};

/**
 * sales: expected net sales (before VAT) per month, this month's figure being the whole month (what Daftra has so far is taken off).
 * H > 7 extends the horizon (repeating the last month's sales) to follow a financing to its last instalment.
 */
/** The starting sales figure of a forecast month: the average of the last three closed months (rounded to a thousand). */
export function avgSales(actual: Record<string, number>, today: string) {
  const cur = today.slice(0, 7);
  const last = Object.entries(actual).filter(([m, v]) => m < cur && v > 0).sort().slice(-3).map(([, v]) => v);
  return last.length ? Math.round(last.reduce((s, v) => s + v, 0) / last.length / 1000) * 1000 : 0;
}
/** The safe floor unless the owner set one: one month of the expected expenses. */
export const defaultFloor = (b: CashBasis, o: Opts) => { const ms = forecastMonths(b.today); return Math.round(expensesOf(b, o, ms[1] || ms[0]) / 1000) * 1000; };
/** The owner's saved forecast as it runs on the page in the base scenario: typed months, the average elsewhere. */
export function savedRun(b: CashBasis, saved: Saved, actual: Record<string, number>) {
  const o = defaultOpts(b, saved), avg = avgSales(actual, b.today);
  const sales = Object.fromEntries(forecastMonths(b.today).map(m => [m, saved.sales[m] ?? avg]));
  const floor = saved.floor ?? defaultFloor(b, o);
  return { o, sales, floor, avg, run: forecast(b, o, sales, saved.injections) };
}

export function forecast(b: CashBasis, o: Opts, sales: Record<string, number>, injections: Injection[], H = MONTHS_AHEAD + 1) {
  const cur = b.today.slice(0, 7), ms = Array.from({ length: H }, (_, t) => addMonths(cur, t));
  const z = () => Array<number>(H).fill(0);
  const S = ms.map((m, t) => { const v = sales[m] ?? sales[ms[Math.min(t, MONTHS_AHEAD)]] ?? 0; return t === 0 ? Math.max(0, v - b.sold_this_month) : Math.max(0, v); });
  const coll = z(), sup = z(), goods = z(), exp = z(), vat = z(), inj = z(), inst = z();
  const at = (m: string) => diff(cur, m);
  // open customer invoices
  // overdue money a customer promised to pay comes in the promise's month; the rest of the overdue over this month and next
  const rate = Math.min(1, Math.max(0, o.collect));
  const promised = new Map(Object.entries(b.promised || {}).map(([key, ps]) => [key, ps.filter(p => p.amount > 0).sort((x, y) => x.date.localeCompare(y.date)).map(p => ({ ...p }))]));
  for (const a of b.ar) {
    let left = a.unpaid; if (!(left > 0)) continue;
    if (a.due < b.today) {
      for (const p of (a.key && promised.get(a.key)) || []) {
        if (left <= 0) break; const take = Math.min(left, p.amount); if (!(take > 0)) continue;
        p.amount -= take; left -= take; const t = Math.max(0, at(p.date.slice(0, 7))); if (t < H) coll[t] += take * rate;
      }
      const v = left * rate; if (v > 0) { coll[0] += v / 2; if (H > 1) coll[1] += v / 2; }
    } else { const t = at(a.due.slice(0, 7)); if (t < H) coll[t] += left * rate; }
  }
  // open supplier invoices, net of the offsets the supplier still owes us
  const credit = { ...b.offsets };
  for (const x of [...b.ap].sort((p, q) => p.due.localeCompare(q.due))) {
    let pay = x.unpaid; const c = credit[x.key] || 0;
    if (c > 0) { const used = Math.min(c, pay); credit[x.key] = c - used; pay -= used; }
    if (!(pay > 0)) continue;
    const t = x.due < b.today ? 0 : at(x.due.slice(0, 7)); if (t < H) sup[t] += pay;
  }
  // forecast sales: collection, the goods behind them, and their VAT
  const vatBy: Record<string, number> = { ...b.vat_open };
  ms.forEach((m, t) => {
    const s = S[t]; if (!(s > 0)) return;
    if (t + b.lag_in < H) coll[t + b.lag_in] += s * (1 + VAT);
    if (t + b.lag_out < H) goods[t + b.lag_out] += s * (1 - o.gm) * (1 + VAT);
    vatBy[m] = (vatBy[m] || 0) + s * VAT * o.gm;
  });
  // VAT by filing period: a period's net is paid once, the month after it ends (a refund isn't counted as cash in)
  const periods: Record<string, number> = {};
  for (const [m, v] of Object.entries(vatBy)) { const due = vatDue(m, b.vat_filing); periods[due] = (periods[due] || 0) + v; }
  for (const [due, v] of Object.entries(periods)) { const t = Math.max(0, at(due)); if (t < H && v > 0) vat[t] += v; }
  ms.forEach((m, t) => { exp[t] = expensesOf(b, o, m); });
  for (const x of injections) {
    const t0 = at(x.month); if (t0 >= H || !(x.amount > 0)) continue;
    // money that came in an earlier month is already in the balance; a loan's instalments still fall due
    if (t0 >= 0) inj[t0] += x.amount;
    if (x.kind === "loan") { const a = x.amount * annuity(x.rate, x.n); for (let t = Math.max(0, t0 + x.grace + 1); t <= t0 + x.grace + x.n && t < H; t++) inst[t] += a; }
  }
  let bal = b.opening;
  const rows: FcRow[] = ms.map((m, t) => {
    const net = coll[t] + inj[t] - sup[t] - goods[t] - exp[t] - vat[t] - inst[t]; bal += net;
    return { m, label: monthLabel(m), sales: r0(S[t]), collections: r0(coll[t]), suppliers: r0(sup[t]), goods: r0(goods[t]), expenses: r0(exp[t]), vat: r0(vat[t]),
      inject: r0(inj[t]), installment: r0(inst[t]), net: r0(net), balance: r0(bal) };
  });
  const shown = rows.slice(0, MONTHS_AHEAD + 1);
  const lowest = shown.reduce((a, r) => r.balance < a.balance ? r : a, shown[0]);
  return { rows, shown, lowest, below: (floor: number) => shown.find(r => r.balance < floor) ?? null };
}

/**
 * The smallest injection of this kind, received in the first month the balance drops under the floor, that keeps every month at or
 * above it — for financing, through its last instalment. null: nothing needed; feasible false: the instalments sink it again whatever the amount.
 */
export function suggestInjection(b: CashBasis, o: Opts, sales: Record<string, number>, existing: Injection[], floor: number, kind: Injection["kind"], n = 12, rate = 10, grace = 0) {
  const first = forecast(b, o, sales, existing).shown.findIndex(r => r.balance < floor);
  if (first < 0) return null;
  const H = kind === "loan" ? Math.max(MONTHS_AHEAD + 1, Math.min(48, first + grace + n + 1)) : MONTHS_AHEAD + 1;
  const bal = forecast(b, o, sales, existing, H).rows.map(r => r.balance);
  const a = kind === "loan" ? annuity(rate, n) : 0;
  let lo = 0, hi = Infinity;
  for (let t = 0; t < H; t++) {
    const paid = kind === "loan" ? Math.max(0, Math.min(n, t - (first + grace))) : 0;
    const c = (t >= first ? 1 : 0) - a * paid;
    if (c > 1e-9) lo = Math.max(lo, (floor - bal[t]) / c);
    else if (c < -1e-9) hi = Math.min(hi, (bal[t] - floor) / -c);
    else if (bal[t] < floor - 1) hi = -1;
  }
  let F = Math.ceil(lo / 1000) * 1000; if (F > hi) F = Math.ceil(lo); if (F > hi) F = lo;
  const month = addMonths(b.today.slice(0, 7), first);
  return { kind, n: kind === "loan" ? n : 0, rate: kind === "loan" ? rate : 0, grace: kind === "loan" ? grace : 0,
    feasible: lo <= hi + 1, amount: r0(F), month, label: monthLabel(month),
    installment: kind === "loan" ? r0(F * a) : 0, cost: kind === "loan" ? r0(F * a * n - F) : 0, last_payment: kind === "loan" ? addMonths(month, grace + n) : null };
}

/** The financing terms side by side: for each, the smallest amount that works, its instalment and cost. */
export const TERMS = [6, 12, 18, 24];
export const compareTerms = (b: CashBasis, o: Opts, sales: Record<string, number>, existing: Injection[], floor: number, rate: number, grace = 0) =>
  TERMS.map(n => suggestInjection(b, o, sales, existing, floor, "loan", n, rate, grace)).filter((x): x is NonNullable<typeof x> => x !== null);

/** Instead of injecting: the extra sales every coming month needs to stay above the floor (the balance is linear in the sales). */
export function extraSalesNeeded(b: CashBasis, o: Opts, sales: Record<string, number>, injections: Injection[], floor: number) {
  const ms = forecastMonths(b.today), step = 10000;
  const full = Object.fromEntries(ms.map((m, t) => [m, sales[m] ?? sales[ms[Math.min(t, MONTHS_AHEAD)]] ?? 0]));
  const up = Object.fromEntries(ms.map(m => [m, full[m] + (m === ms[0] ? 0 : step)]));
  const b0 = forecast(b, o, full, injections).shown, b1 = forecast(b, o, up, injections).shown;
  let need = 0; const blocked: string[] = [];
  b0.forEach((r, t) => {
    if (r.balance >= floor) return;
    const slope = (b1[t].balance - r.balance) / step;
    if (slope > 1e-3) need = Math.max(need, (floor - r.balance) / slope); else blocked.push(r.label);
  });
  return { amount: Math.ceil(need / 1000) * 1000, blocked };
}

/** Saved forecasts against the sales Daftra recorded, for the months that have closed. */
export function accuracy(saved: Record<string, number>, actual: Record<string, number>, today: string) {
  const cur = today.slice(0, 7);
  return Object.keys(saved).filter(m => m < cur && actual[m] !== undefined).sort().slice(-6).map(m => {
    const f = saved[m], a = actual[m];
    return { m, label: monthLabel(m), forecast: r0(f), actual: r0(a), diff: r0(a - f), pct: f > 0 ? Math.round((a - f) / f * 100) : null };
  });
}
