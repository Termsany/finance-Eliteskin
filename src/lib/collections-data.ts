import { computeFinance, loadInput, riyadhToday } from "@/lib/finance";
import { monthlyPlan, receivedIn } from "@/lib/collections";
import { rateCustomer } from "@/lib/fin-rating";
import { query } from "@/lib/db";

export type Kind = "client" | "supplier";
/** A bucket key: a month YYYY-MM or "later" ("overdue" is still accepted and means the current month). */
export const SEL = /^(overdue|later|20\d\d-(0[1-9]|1[0-2]))$/;

/** Everything the collections tab and the PDF report show: month buckets and every customer's amounts for one of them. */
export async function loadMonthly(kind: Kind, sel: string) {
  const today = riyadhToday();
  const inp = await loadInput(today);
  // receivables / payables are "as of today" whatever the range
  const fin = computeFinance(inp, `${today.slice(0, 7)}-01`, today);
  const book = kind === "client" ? fin.ar : fin.ap;
  const plan = monthlyPlan(book.open.map(o => ({ id: o.id, no: o.no, date: o.date, party: o.party, party_id: o.party_id, unpaid: o.unpaid, due: o.due })), today, SEL.test(sel) ? sel : today.slice(0, 7));
  // supplier payments aren't mirrored from Daftra, so "collected" is only known for customers
  const done = kind === "client" ? receivedIn(inp.payments, `${today.slice(0, 7)}-01`, today) : null;
  return { kind, ...plan, done, habits: kind === "client" ? await paymentHabits(inp.sales, new Set(plan.parties.map(p => p.party_id).filter((x): x is number => x != null))) : {} };
}

/** How each customer with an open balance usually pays (same figures as their statement), keyed like the plan's parties. */
async function paymentHabits(sales: Array<{ id: number; date: string; total: number; party_id: number | null }>, ids: Set<number>) {
  if (!ids.size) return {};
  const none = () => ({ rows: [] as never[] });
  const list = [...ids];
  const pays = (await query<{ client_id: string; date: string; amount: number; invoice_id: string | null }>(
    "SELECT client_id, pay_date::text date, amount::float8, invoice_id FROM daftra_payments_all WHERE client_id = ANY($1::bigint[])", [list]).catch(none)).rows;
  const returns = (await query<{ client_id: string; date: string; amount: number }>(
    "SELECT client_id, pay_date::text date, amount::float8 FROM daftra_standalone_returns WHERE client_id = ANY($1::bigint[])", [list]).catch(none)).rows;
  const out: Record<string, { label: string; avg_days: number | null }> = {};
  for (const id of list) {
    const r = rateCustomer(sales.filter(d => d.party_id === id).map(d => ({ id: d.id, date: d.date, total: d.total })),
      [...pays.filter(p => Number(p.client_id) === id).map(p => ({ date: p.date, amount: p.amount, invoice_id: p.invoice_id ? Number(p.invoice_id) : null })),
        ...returns.filter(p => Number(p.client_id) === id).map(p => ({ date: p.date, amount: p.amount, invoice_id: null }))]);
    out[`id:${id}`] = { label: r.label, avg_days: r.avg_days };
  }
  return out;
}
