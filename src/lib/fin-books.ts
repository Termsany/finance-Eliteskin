import { r2, addDays, daysBetween as days } from "@/lib/fmt";
/** Pure helpers for the accounts page: party statements. No I/O. */

export type StDoc = { id: number; no: string; date: string; due_days: number; status: number; total: number; paid: number; unpaid: number; refund: number };
export type StPay = { id: number; date: string; amount: number; invoice_id: number | null; method: string; ref?: string | null };
export type StLine = { date: string; kind: "invoice" | "refund" | "payment" | "offset"; ref: string; doc_id: number | null; debit: number; credit: number; balance: number; note: string };


export type StReturn = { id: number; no: string; date: string; amount: number; originalId: number | null };

/** Keep a linked return at its real date, and subtract only the portion not already in the invoice summary. */
function customerReturns(docs: StDoc[], returns: StReturn[]) {
  const linked = new Map<number, StReturn[]>();
  const loose: StReturn[] = [];
  const ids = new Set(docs.map(d => d.id));
  for (const r of new Map(returns.map(r => [r.id, r])).values()) {
    if (r.amount <= 0 || !r.date) continue;
    if (r.originalId && ids.has(r.originalId)) linked.set(r.originalId, [...(linked.get(r.originalId) || []), r]);
    else if (!r.originalId) loose.push(r);
  }
  const moves: StPay[] = [];
  const shown = new Set<number>(), refundLeft = new Map<number, number>();
  let reserve = 0;
  for (const d of docs) {
    const found = linked.get(d.id) || [];
    const full = d.status === 3;
    const summarized = full ? Math.max(d.total, d.refund) : d.refund;
    const sum = r2(found.reduce((total, r) => total + r.amount, 0));
    // Conflicting linked documents must not increase a summarized refund automatically.
    const rows = sum <= summarized || (!full && summarized === 0 && found.length === 1) ? found : [];
    const known = rows.length ? sum : 0;
    const residual = r2(Math.max(0, summarized - known));
    reserve += residual;
    if (full && (known < d.total || !rows.length)) continue;
    if (full) shown.add(d.id);
    refundLeft.set(d.id, residual);
    for (const r of rows) moves.push({ id: r.id, ref: r.no, invoice_id: d.id, date: r.date, amount: r.amount, method: "return" });
  }
  // Some tenants omit the original invoice ID. Do not deduct ambiguous returns twice:
  // reserve the refund already in the invoices. An unattributable remainder is labeled as such.
  const excess = r2(loose.reduce((t, r) => t + r.amount, 0) - reserve);
  if (excess > 0) {
    if (r2(reserve) === 0) {
      for (const r of loose) moves.push({ id: r.id, ref: r.no, invoice_id: null, date: r.date, amount: r.amount, method: "return" });
    } else {
      const date = loose.map(r => r.date).sort().at(-1)!;
      moves.push({ id: 0, ref: "", invoice_id: null, date, amount: excess, method: "return" });
    }
  }
  return { moves, shown, refundLeft };
}

export const needsStatementReview = (difference: number) => Math.abs(r2(difference)) >= 0.01;

/**
 * Running statement. Customer: invoice = debit (they owe you), payment / refund = credit.
 * Supplier: purchase = credit (you owe them); Daftra supplier payments aren't mirrored, so the paid part of each
 * purchase is shown as one debit line on the purchase date. An unexplained difference is surfaced, never forced to zero.
 */
export function statement(kind: "client" | "supplier", docs: StDoc[], pays: StPay[], today: string, returns: StReturn[] = []) {
  const lines: Omit<StLine, "balance">[] = [];
  const credits = customerReturns(docs, kind === "client" ? returns : []);
  const fullyReturned = (d: StDoc) => d.status === 3;
  const returnedIds = new Set(docs.filter(fullyReturned).map(d => d.id));
  for (const d of docs) {
    if (fullyReturned(d) && !credits.shown.has(d.id)) continue;
    if (kind === "client") {
      lines.push({ date: d.date, kind: "invoice", ref: d.no, doc_id: d.id, debit: d.total, credit: 0, note: `فاتورة ${d.no}` });
      const remainder = credits.refundLeft.get(d.id) ?? d.refund;
      if (remainder > 0) lines.push({ date: d.date, kind: "refund", ref: d.no, doc_id: d.id, debit: 0, credit: remainder, note: `مرتجع على ${d.no}` });
    } else {
      lines.push({ date: d.date, kind: "invoice", ref: d.no, doc_id: d.id, debit: 0, credit: d.total, note: `فاتورة شراء ${d.no}` });
      if (d.refund > 0) lines.push({ date: d.date, kind: "refund", ref: d.no, doc_id: d.id, debit: d.refund, credit: 0, note: `مرتجع على ${d.no}` });
      // If we have real payment records from Daftra, skip the synthetic "paid from invoice" line —
      // the real payments below will carry the correct dates. Otherwise fall back to the invoice's paid field.
      if (pays.length === 0) {
        const paid = r2(d.total - d.refund - d.unpaid);
        if (paid > 0) lines.push({ date: d.date, kind: "payment", ref: d.no, doc_id: d.id, debit: paid, credit: 0, note: `المدفوع من ${d.no}` });
      }
    }
  }
  const isRet = (p: StPay) => p.method === "return";
  const isOff = (p: StPay) => p.method === "offset";
  // Skip payments linked to fully-returned invoices (the invoice itself is excluded above)
  if (kind === "client") for (const p of [...pays, ...credits.moves]) {
    if (p.invoice_id && returnedIds.has(p.invoice_id) && !(isRet(p) && credits.shown.has(p.invoice_id))) continue;
    lines.push({ date: p.date, kind: isRet(p) ? "refund" : "payment", ref: p.ref ?? String(p.id), doc_id: p.invoice_id, debit: 0, credit: p.amount,
      note: isRet(p) ? "مرتجعات غير مربوطة بفاتورة" : p.method ? `دفعة (${p.method})` : "دفعة" });
  }
  if (kind === "supplier") for (const p of pays) {
    if (p.invoice_id && returnedIds.has(p.invoice_id)) continue;
    if (isOff(p)) {
      // Offsets are informational: show the line but don't affect the running balance.
      // The actual deduction comes from Daftra's credit note / payment when the supplier settles.
      lines.push({ date: p.date, kind: "offset", ref: String(p.id), doc_id: null, debit: 0, credit: 0,
        note: `مقاصة #${p.id} — ${r2(p.amount)} ر.س (للعلم فقط، لا تؤثر على الرصيد)` });
    } else {
      lines.push({ date: p.date, kind: isRet(p) ? "refund" : "payment", ref: String(p.id), doc_id: p.invoice_id, debit: p.amount, credit: 0,
        note: isRet(p) ? "مرتجعات غير مربوطة بفاتورة شراء" : p.method ? `دفعة (${p.method})` : "دفعة" });
    }
  }
  const order = { invoice: 0, refund: 1, offset: 2, payment: 3 } as const;
  lines.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind]);
  let bal = 0;
  const sign = kind === "client" ? 1 : -1; // positive = they owe you (client) / you owe them (supplier)
  const out: StLine[] = lines.map(l => { bal += sign * (l.debit - l.credit); return { ...l, debit: r2(l.debit), credit: r2(l.credit), balance: r2(bal) }; });
  // An unapplied payment is reflected in the movement balance, not allocated to an invoice by guesswork.
  const open = docs.filter(d => !fullyReturned(d) && d.unpaid > 0 && (d.status === 0 || d.status === 1))
    .map(d => {
      const due = addDays(d.date, d.due_days || 0);
      return { id: d.id, no: d.no, date: d.date, due, unpaid: r2(d.unpaid), days_late: Math.max(0, days(due, today)) };
    }).sort((a, b) => b.days_late - a.days_late || a.date.localeCompare(b.date));
  const openTotal = r2(open.reduce((s, o) => s + o.unpaid, 0));
  // the other way round: invoices Daftra counts as paid with no payment on record to show for it (a payment left out of
  // the sync, recorded on another customer card, or an invoice marked paid by hand). Payments tied to the invoice cover
  // it first, then the customer's untied payments, oldest invoice first; what is left is the gap to look for in Daftra.
  const unbacked: Array<{ id: number; no: string; date: string; amount: number }> = [];
  if (kind === "client") {
    const linked = new Map<number, number>(); let loose = 0;
    for (const p of pays) { if (isRet(p) || (p.invoice_id && returnedIds.has(p.invoice_id))) continue; if (p.invoice_id) linked.set(p.invoice_id, (linked.get(p.invoice_id) || 0) + p.amount); else loose += p.amount; }
    // a payment tied to an invoice beyond what that invoice shows paid is money towards the others
    for (const d of docs) { const paid = Math.max(0, d.total - d.refund - d.unpaid), l = linked.get(d.id) || 0; if (l > paid) loose += l - paid; }
    for (const d of docs.filter(x => !fullyReturned(x)).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
      let gap = Math.max(0, d.total - d.refund - d.unpaid) - (linked.get(d.id) || 0);
      if (gap <= 0) continue;
      const use = Math.min(gap, loose); loose -= use; gap = r2(gap - use);
      if (gap >= 1) unbacked.push({ id: d.id, no: d.no, date: d.date, amount: gap });
    }
  }
  return {
    lines: out,
    totals: { invoiced: r2(out.filter(l => l.kind === "invoice").reduce((t, l) => t + l.debit + l.credit, 0)),
      refunds: r2(out.filter(l => l.kind === "refund").reduce((t, l) => t + l.debit + l.credit, 0)),
      paid: r2(out.filter(l => l.kind === "payment").reduce((t, l) => t + l.debit + l.credit, 0)),
      offsets: r2(pays.filter(p => isOff(p)).reduce((s, p) => s + p.amount, 0)),
      balance: r2(bal), open: openTotal, overdue: r2(open.filter(o => o.days_late > 0).reduce((s, o) => s + o.unpaid, 0)),
      credit_applied: 0, unallocated: r2(bal - openTotal) || 0, unbacked: r2(unbacked.reduce((t, u) => t + u.amount, 0)) },
    open, unbacked,
    last_invoice: docs.length ? docs[docs.length - 1].date : null,
    last_payment: pays.filter(p => !isRet(p) && !isOff(p)).at(-1)?.date ?? null,
  };
}

/** A statement cut to a period: the balance brought forward, the movement inside it and where it ends. Empty from/to = open-ended. */
export function statementPeriod(lines: StLine[], from: string, to: string) {
  const real = lines.filter(l => l.kind !== "offset");   // offsets are internal notes, never part of the balance
  const inside = real.filter(l => (!from || l.date >= from) && (!to || l.date <= to));
  const opening = from ? real.filter(l => l.date < from).at(-1)?.balance ?? 0 : 0;
  const sum = (k: StLine["kind"], f: "debit" | "credit") => r2(inside.filter(l => l.kind === k).reduce((s, l) => s + l[f], 0));
  return { opening, lines: inside, closing: inside.at(-1)?.balance ?? opening,
    debit: r2(inside.reduce((s, l) => s + l.debit, 0)), credit: r2(inside.reduce((s, l) => s + l.credit, 0)),
    invoiced: r2(sum("invoice", "debit") + sum("invoice", "credit")), refunds: r2(sum("refund", "debit") + sum("refund", "credit")),
    paid: r2(sum("payment", "debit") + sum("payment", "credit")) };
}

/** Open documents by how late they are: not due yet, 1–30, 31–60, 61–90 and over 90 days. */
export function aging(open: Array<{ unpaid: number; days_late: number }>) {
  const b = { current: 0, d30: 0, d60: 0, d90: 0, over: 0 };
  for (const o of open) b[o.days_late <= 0 ? "current" : o.days_late <= 30 ? "d30" : o.days_late <= 60 ? "d60" : o.days_late <= 90 ? "d90" : "over"] += o.unpaid;
  return { current: r2(b.current), d30: r2(b.d30), d60: r2(b.d60), d90: r2(b.d90), over: r2(b.over) };
}
