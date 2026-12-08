/**
 * What collecting the late money would do to the cash forecast: the month-end balance and the lowest balance as the forecast
 * stands, if the biggest priorities pay this month, and if all the overdue is collected this month. Pure.
 */
import { forecast, type CashBasis, type Injection, type Opts } from "@/lib/forecast";
import { r2 } from "@/lib/fmt";

type Run = { o: Opts; sales: Record<string, number>; injections: Injection[] };

/** The forecast with the overdue invoices of `keys` (null: every customer) collected in full this month. */
function collected(b: CashBasis, r: Run, keys: Set<string> | null) {
  const hit = (a: CashBasis["ar"][number]) => a.due < b.today && (keys === null || (!!a.key && keys.has(a.key)));
  const amount = b.ar.filter(hit).reduce((s, a) => s + a.unpaid, 0);
  const promised = Object.fromEntries(Object.entries(b.promised || {}).filter(([k]) => keys !== null && !keys.has(k)));
  const extra: Injection = { id: "collect", month: b.today.slice(0, 7), amount, kind: "capital", n: 0, rate: 0, grace: 0 };
  const run = forecast({ ...b, ar: b.ar.filter(a => !hit(a)), promised }, r.o, r.sales, amount > 0 ? [...r.injections, extra] : r.injections);
  return { amount: r2(amount), month_end: run.shown[0].balance, lowest: { label: run.lowest.label, balance: run.lowest.balance } };
}

export function collectImpact(b: CashBasis, r: Run, top: string[]) {
  const base = forecast(b, r.o, r.sales, r.injections);
  const overdue = b.ar.filter(a => a.due < b.today).reduce((s, a) => s + a.unpaid, 0);
  return {
    base: { month_end: base.shown[0].balance, lowest: { label: base.lowest.label, balance: base.lowest.balance } },
    top: top.length ? { count: top.length, ...collected(b, r, new Set(top)) } : null,
    all: overdue > 0 ? collected(b, r, null) : null,
    /** months of the usual expenses the overdue money would cover */
    cover: b.usual_opex > 0 ? Math.round(overdue / b.usual_opex * 10) / 10 : null,
  };
}
export type CollectImpact = ReturnType<typeof collectImpact>;
