import { addMonths, monthLabel } from "@/lib/collections";
import { r0 } from "@/lib/fmt";
import { annuity, simulate, type PlanInputs, type PlanOpts } from "@/lib/cash-plan";

/**
 * Six-month sales forecast → monthly cash forecast, with cash injections.
 * The cash model is the rescue plan's (`simulate`): open invoices from Daftra, the suppliers net of offsets,
 * the expenses, VAT, and the new sales month by month — collected `lagIn` months later, restocked `lag_out` months later.
 * An injection is partner capital (in once) or financing (in once, repaid by a fixed instalment after a grace period).
 * Pure — the page runs it on every keystroke.
 */
export const MONTHS_AHEAD = 6;
export type Injection = { id: string; month: string; amount: number; kind: "capital" | "loan"; n: number; rate: number; grace: number };
export type Saved = { sales: Record<string, number>; floor: number | null; injections: Injection[] };
export type Scenario = "low" | "base" | "high";
export const SCENARIOS: Record<Scenario, { label: string; sales: number; collect: number }> = {
  low: { label: "متحفظ", sales: 0.85, collect: -0.1 }, base: { label: "متوقع", sales: 1, collect: 0 }, high: { label: "متفائل", sales: 1.15, collect: 0.05 },
};
export type FcRow = { m: string; label: string; sales: number; collections: number; suppliers: number; expenses: number; vat: number; inject: number; installment: number; net: number; balance: number };

/** The coming months, next month first. */
export const nextMonths = (today: string, n = MONTHS_AHEAD) => Array.from({ length: n }, (_, i) => addMonths(today.slice(0, 7), i + 1));

/** Instalments of one injection by month offset from the current month. */
function flows(inj: Injection, cur: string, H: number) {
  const inn = Array<number>(H).fill(0), out = Array<number>(H).fill(0);
  const t0 = monthsBetween(cur, inj.month);
  if (t0 < 0 || t0 >= H || !(inj.amount > 0)) return { inn, out };
  inn[t0] += inj.amount;
  if (inj.kind === "loan" && inj.n > 0) { const a = inj.amount * annuity(inj.rate, inj.n); for (let t = t0 + inj.grace + 1; t <= t0 + inj.grace + inj.n && t < H; t++) out[t] += a; }
  return { inn, out };
}
const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/** The per-month sales array `simulate` takes (index 0 = this month, already in the open invoices). */
export function salesArray(today: string, sales: Record<string, number>, fallback: number, mult = 1) {
  return [0, ...nextMonths(today).map(m => (sales[m] ?? fallback) * mult)];
}

/** Month-by-month cash for the forecast sales and the injections. */
export function forecast(p: PlanInputs, o: PlanOpts, S: number[], injections: Injection[], H = MONTHS_AHEAD + 1) {
  const sim = simulate(p, o, S, H), cur = p.today.slice(0, 7);
  const inj = Array<number>(H).fill(0), inst = Array<number>(H).fill(0);
  for (const x of injections) { const f = flows(x, cur, H); for (let t = 0; t < H; t++) { inj[t] += f.inn[t]; inst[t] += f.out[t]; } }
  let bal = p.opening;
  const rows: FcRow[] = sim.bal.map((_, t) => {
    const collections = sim.ar[t] + sim.nin[t], suppliers = sim.ap[t] + sim.nout[t];
    const net = collections + inj[t] - suppliers - sim.opex[t] - sim.vat[t] - inst[t]; bal += net;
    const m = addMonths(cur, t);
    return { m, label: monthLabel(m), sales: t > 0 ? r0(S[Math.min(t, S.length - 1)] ?? 0) : 0, collections: r0(collections), suppliers: r0(suppliers),
      expenses: r0(sim.opex[t]), vat: r0(sim.vat[t]), inject: r0(inj[t]), installment: r0(inst[t]), net: r0(net), balance: r0(bal) };
  });
  let low = 0; rows.forEach((r, i) => { if (r.balance < rows[low].balance) low = i; });
  return { rows, lowest: rows[low], below: (floor: number) => rows.find(r => r.balance < floor) ?? null };
}

/**
 * The smallest injection of this kind, received in the first month the balance drops under the floor, that keeps
 * every month of the forecast at or above it (for financing: through the whole repayment too, when it fits the horizon).
 * null when nothing is needed; `feasible: false` when no amount of that kind can do it (the instalments sink it again).
 */
export function suggestInjection(p: PlanInputs, o: PlanOpts, S: number[], existing: Injection[], floor: number, kind: Injection["kind"], n = 12, rate = 10, grace = 0) {
  const base = forecast(p, o, S, existing);
  const first = base.rows.findIndex(r => r.balance < floor);
  if (first < 0) return null;
  const H = kind === "loan" ? Math.max(MONTHS_AHEAD + 1, Math.min(36, first + grace + n + 1)) : MONTHS_AHEAD + 1;
  const bal = forecast(p, o, S, existing, H).rows.map(r => r.balance);
  const a = kind === "loan" ? annuity(rate, n) : 0;
  let lo = 0, hi = Infinity;
  for (let t = 0; t < H; t++) {
    const paid = kind === "loan" ? Math.max(0, Math.min(n, t - (first + grace))) : 0;
    const c = (t >= first ? 1 : 0) - a * paid;
    if (c > 1e-9) lo = Math.max(lo, (floor - bal[t]) / c);
    else if (c < -1e-9) hi = Math.min(hi, (bal[t] - floor) / -c);
    else if (bal[t] < floor - 1e-6) hi = -1;
  }
  const feasible = lo <= hi + 1e-6;
  let F = Math.ceil(lo / 1000) * 1000; if (F > hi) F = Math.ceil(lo); if (F > hi) F = lo;
  const month = addMonths(p.today.slice(0, 7), first);
  return { feasible, amount: r0(F), month, label: monthLabel(month), installment: kind === "loan" ? r0(F * a) : 0,
    cost: kind === "loan" ? r0(F * a * n - F) : 0, last_payment: kind === "loan" ? addMonths(month, grace + n) : null };
}

/** Instead of injecting: the extra sales every forecast month needs to keep the balance above the floor (it is linear in the sales). */
export function extraSalesNeeded(p: PlanInputs, o: PlanOpts, S: number[], injections: Injection[], floor: number) {
  const full = Array.from({ length: MONTHS_AHEAD + 1 }, (_, i) => S[Math.min(i, S.length - 1)] ?? 0);
  const b0 = forecast(p, o, full, injections).rows, b1 = forecast(p, o, full.map((s, i) => i === 0 ? s : s + 10000), injections).rows;   // a round step: the rows are rounded to the riyal
  let need = 0; const blocked: string[] = [];
  b0.forEach((r, t) => {
    const slope = (b1[t].balance - r.balance) / 10000;
    if (r.balance >= floor) return;
    if (slope > 1e-3) need = Math.max(need, (floor - r.balance) / slope); else blocked.push(r.label);
  });
  return { amount: Math.ceil(need / 1000) * 1000, blocked };
}

/** Forecast against what was actually sold, for the forecast months that have closed. */
export function accuracy(saved: Record<string, number>, actual: Record<string, number>, today: string) {
  const cur = today.slice(0, 7);
  return Object.keys(saved).filter(m => m < cur && actual[m] !== undefined).sort().slice(-6).map(m => {
    const f = saved[m], a = actual[m];
    return { m, label: monthLabel(m), forecast: r0(f), actual: r0(a), diff: r0(a - f), pct: f > 0 ? Math.round((a - f) / f * 100) : null };
  });
}
