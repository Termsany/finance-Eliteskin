import { r2, addDays, daysBetween as days } from "@/lib/fmt";
/** Pure helpers for the accounts page: party statements. No I/O. */

export type StDoc = { id: number; no: string; date: string; due_days: number; status: number; total: number; paid: number; unpaid: number; refund: number };
export type StPay = { id: number; date: string; amount: number; invoice_id: number | null; method: string };
export type StLine = { date: string; kind: "invoice" | "refund" | "payment" | "offset"; ref: string; doc_id: number | null; debit: number; credit: number; balance: number; note: string };


/**
 * Running statement. Customer: invoice = debit (they owe you), payment / refund = credit.
 * Supplier: purchase = credit (you owe them); Daftra supplier payments aren't mirrored, so the paid part of each
 * purchase is shown as one debit line on the purchase date. The closing balance always equals the open amounts.
 */
export function statement(kind: "client" | "supplier", docs: StDoc[], pays: StPay[], today: string) {
  const lines: Omit<StLine, "balance">[] = [];
  // payment receipts mirrored from Daftra; returns and offsets travel in `pays` too but are not payments
  const hasPays = pays.some(p => p.method !== "return" && p.method !== "offset" && p.method !== "opening");
  const fullyReturned = (d: StDoc) => d.status === 3;
  const returnedIds = new Set(docs.filter(fullyReturned).map(d => d.id));
  for (const d of docs) {
    if (fullyReturned(d)) continue;
    if (kind === "client") {
      lines.push({ date: d.date, kind: "invoice", ref: d.no, doc_id: d.id || null, debit: d.total, credit: 0, note: d.id ? `فاتورة ${d.no}` : "رصيد افتتاحي" });
      if (d.refund > 0) lines.push({ date: d.date, kind: "refund", ref: d.no, doc_id: d.id, debit: 0, credit: d.refund, note: `مرتجع على ${d.no}` });
    } else {
      lines.push({ date: d.date, kind: "invoice", ref: d.no, doc_id: d.id, debit: 0, credit: d.total, note: `فاتورة شراء ${d.no}` });
      if (d.refund > 0) lines.push({ date: d.date, kind: "refund", ref: d.no, doc_id: d.id, debit: d.refund, credit: 0, note: `مرتجع على ${d.no}` });
      // If we have real payment records from Daftra, skip the synthetic "paid from invoice" line —
      // the real payments below will carry the correct dates. Otherwise fall back to the invoice's paid field.
      if (!hasPays) {
        const paid = r2(d.total - d.refund - d.unpaid);
        if (paid > 0) lines.push({ date: d.date, kind: "payment", ref: d.no, doc_id: d.id, debit: paid, credit: 0, note: `المدفوع من ${d.no}` });
      }
    }
  }
  const isRet = (p: StPay) => p.method === "return";
  const isOff = (p: StPay) => p.method === "offset";
  // Skip payments linked to fully-returned invoices (the invoice itself is excluded above)
  if (kind === "client") for (const p of pays) {
    if (p.invoice_id && returnedIds.has(p.invoice_id)) continue;
    lines.push({ date: p.date, kind: isRet(p) ? "refund" : "payment", ref: String(p.id), doc_id: p.invoice_id, debit: 0, credit: p.amount,
      note: p.method === "opening" ? "رصيد افتتاحي دائن" : isRet(p) ? "مرتجعات غير مربوطة بفاتورة" : p.method ? `دفعة (${p.method})` : "دفعة" });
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
  // Daftra's own figure for what is paid on each invoice is the reference: where it counts an invoice as paid and no receipt
  // reached the app for it (a payment the API does not list, one on another customer card, an invoice marked paid by hand),
  // the statement deducts that amount all the same, on the invoice's date, so the balance always equals Daftra's. Payments tied to the invoice cover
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
      if (gap < 0.01) continue;
      unbacked.push({ id: d.id, no: d.no, date: d.date, amount: gap });
      lines.push({ date: d.date, kind: "payment", ref: d.no, doc_id: d.id, debit: 0, credit: gap, note: `مسدد على ${d.no} حسب دفترة` });
    }
  }
  const order = { invoice: 0, refund: 1, offset: 2, payment: 3 } as const;
  lines.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind]);
  let bal = 0;
  const sign = kind === "client" ? 1 : -1; // positive = they owe you (client) / you owe them (supplier)
  const out: StLine[] = lines.map(l => { bal += sign * (l.debit - l.credit); return { ...l, debit: r2(l.debit), credit: r2(l.credit), balance: r2(bal) }; });
  // a customer's payments Daftra didn't apply to an invoice still owe nothing — net them off the open invoices, oldest first
  const allocPaid = docs.filter(d => !fullyReturned(d)).reduce((s, d) => s + Math.max(0, d.total - d.refund - d.unpaid), 0);
  // a payment on a fully returned invoice left with it (as in the lines above): it is not credit against other invoices
  const totalPaid = pays.filter(p => !(p.invoice_id && returnedIds.has(p.invoice_id))).reduce((s, p) => s + p.amount, 0);
  // a supplier's returns not tied to a purchase lower what is owed to them the same way
  let credit = kind === "client" ? Math.max(0, r2(totalPaid - allocPaid)) : r2(pays.filter(p => p.method === "return").reduce((s, p) => s + p.amount, 0));
  const credit0 = credit;
  const open = docs.filter(d => !fullyReturned(d) && d.unpaid > 0 && (d.status === 0 || d.status === 1))
    .map(d => ({ id: d.id, no: d.no, date: d.date, due: addDays(d.date, d.due_days || 0), unpaid: d.unpaid }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.due.localeCompare(b.due))   // oldest invoice date first for FIFO
    .map(o => { let u = o.unpaid; if (credit > 0) { const used = Math.min(credit, u); u = r2(u - used); credit = r2(credit - used); } return { ...o, unpaid: r2(u), days_late: Math.max(0, days(o.due, today)) }; })
    .filter(o => o.unpaid > 0)
    .sort((a, b) => b.days_late - a.days_late);
  const openTotal = r2(open.reduce((s, o) => s + o.unpaid, 0));
  return {
    lines: out,
    totals: { invoiced: r2(docs.filter(d => !fullyReturned(d)).reduce((s, d) => s + d.total, 0)), refunds: r2(docs.filter(d => !fullyReturned(d)).reduce((s, d) => s + d.refund, 0) + pays.filter(p => isRet(p) && !(p.invoice_id && returnedIds.has(p.invoice_id))).reduce((s, p) => s + p.amount, 0)),
      paid: r2(kind === "client" ? pays.filter(p => !isRet(p) && !(p.invoice_id && returnedIds.has(p.invoice_id))).reduce((s, p) => s + p.amount, 0) + unbacked.reduce((t, u) => t + u.amount, 0)
        : hasPays ? pays.filter(p => !isRet(p) && !isOff(p) && !(p.invoice_id && returnedIds.has(p.invoice_id))).reduce((s, p) => s + p.amount, 0)
        : docs.filter(d => !fullyReturned(d)).reduce((s, d) => s + Math.max(0, d.total - d.refund - d.unpaid), 0)),
      offsets: r2(pays.filter(p => isOff(p)).reduce((s, p) => s + p.amount, 0)),
      balance: r2(bal), open: openTotal, overdue: r2(open.filter(o => o.days_late > 0).reduce((s, o) => s + o.unpaid, 0)),
      // customer credit already netted off the open invoices above; what's left is an advance beyond every open invoice
      credit_applied: r2(credit0 - credit), unallocated: r2(bal - openTotal), unbacked: r2(unbacked.reduce((t, u) => t + u.amount, 0)) },
    open, unbacked,
    last_invoice: docs.length ? docs[docs.length - 1].date : null,
    last_payment: pays.filter(p => !isRet(p) && !isOff(p) && p.method !== "opening").at(-1)?.date ?? null,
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

/** One movement on the party's own account in Daftra's journal (its sub-account under customers or suppliers). */
export type LedgerLine = { date: string; entry_id: number; entry_no: string; entity_type: string; description: string; debit: number; credit: number };

/** The open line standing for a balance on the party's account that no open invoice carries. */
export const NO_DOC = "رصيد بلا فاتورة";

/**
 * A party's open invoices brought to the balance on its own account in Daftra: anything the account holds against the party
 * beyond what the invoices show open (a payment, return or debit note not applied to an invoice) comes off the oldest first;
 * a balance beyond every open invoice is added as one line built by `extra`. A balance at or below zero leaves nothing open.
 */
export function alignToBalance<T extends { date: string; due: string; unpaid: number }>(open: T[], balance: number, extra: (amount: number) => T): T[] {
  let over = r2(open.reduce((s, o) => s + o.unpaid, 0) - Math.max(0, balance));
  const out = [...open].sort((a, b) => a.date.localeCompare(b.date) || a.due.localeCompare(b.due))
    .map(o => { if (over <= 0) return o; const used = Math.min(over, o.unpaid); over = r2(over - used); return { ...o, unpaid: r2(o.unpaid - used) }; })
    .filter(o => o.unpaid > 0);
  if (over <= -0.01) out.push(extra(r2(-over)));
  return out;
}

/** What a journal movement is, from the source Daftra records on its entry (and its wording when the source says nothing). */
export function ledgerKind(type: string, text: string): "invoice" | "refund" | "payment" | "opening" {
  const t = `${type} ${text}`.toLowerCase();
  if (/opening|starting|افتتاح/.test(t)) return "opening";
  if (/refund|return|credit_?note|debit_?note|مرتجع|اشعار|إشعار/.test(t)) return "refund";
  if (/payment|receipt|expense|income|transfer|treasury|bank|دفع|سداد|قبض|صرف|تحويل/.test(t)) return "payment";
  return "invoice";
}

/**
 * The statement exactly as Daftra keeps it: every movement on the party's own account, in date order, so the running balance
 * and the closing figure are Daftra's to the halala — returns and debit notes not yet applied to an invoice, payments on
 * account and manual entries included. `base` is the statement built from documents: it keeps the open invoices, which are
 * netted, oldest first, by whatever the account holds against them beyond what the invoices show open.
 */
export function ledgerStatement(kind: "client" | "supplier", entries: LedgerLine[], base: ReturnType<typeof statement>, today: string) {
  const sign = kind === "client" ? 1 : -1;
  const byEntry = new Map<string, LedgerLine>();
  for (const e of entries) {
    const k = `${e.entry_id}`, o = byEntry.get(k);
    byEntry.set(k, o ? { ...o, debit: o.debit + e.debit, credit: o.credit + e.credit, description: o.description || e.description } : { ...e });
  }
  const label = { invoice: kind === "client" ? "فاتورة" : "فاتورة شراء", refund: kind === "client" ? "مرتجع / إشعار دائن" : "مرتجع / إشعار مدين", payment: kind === "client" ? "سند قبض" : "سند صرف" };
  let bal = 0; const sums = { invoice: 0, refund: 0, payment: 0 };
  const lines: StLine[] = [...byEntry.values()]
    .map(e => { const net = r2(e.debit - e.credit); return { ...e, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 }; })
    .filter(e => e.debit || e.credit)
    .sort((a, b) => a.date.localeCompare(b.date) || a.entry_id - b.entry_id)
    .map(e => {
      const k = ledgerKind(e.entity_type, e.description), move = sign * (e.debit - e.credit);
      const kind2: "invoice" | "refund" | "payment" = k === "opening" ? (move >= 0 ? "invoice" : "payment") : k;
      sums[kind2] += move;
      bal += move;
      const note = k === "opening" ? (move >= 0 ? "رصيد افتتاحي" : "رصيد افتتاحي دائن") : e.description.trim() || `${label[k]}${e.entry_no ? ` — قيد ${e.entry_no}` : ""}`;
      return { date: e.date, kind: kind2, ref: e.entry_no, doc_id: null, debit: r2(e.debit), credit: r2(e.credit), balance: r2(bal), note };
    });
  const balance = r2(bal);
  // offsets are notes for the owner, never part of the balance: kept where the documents put them
  const offsets = base.lines.filter(l => l.kind === "offset");
  const all = [...lines, ...offsets.map(o => ({ ...o, balance: lines.filter(l => l.date <= o.date).at(-1)?.balance ?? 0 }))]
    .sort((a, b) => a.date.localeCompare(b.date) || (a.kind === "offset" ? 1 : 0) - (b.kind === "offset" ? 1 : 0));
  // the open invoices brought to the account's balance: what it holds against the party beyond them (a return or a payment
  // not yet applied to an invoice) settles the oldest first; a balance beyond every open invoice (an opening balance or a
  // manual entry) is one more open line, so «الرصيد» everywhere is the account's closing figure
  const first = lines[0]?.date ?? today;
  const baseOpen = r2(base.open.reduce((s, o) => s + o.unpaid, 0));
  const open = alignToBalance(base.open, balance, amount => ({ id: 0, no: NO_DOC, date: first, due: today, unpaid: amount, days_late: 0 }))
    .sort((a, b) => b.days_late - a.days_late);
  const extra0 = Math.max(0, r2(baseOpen - Math.max(0, balance)));
  const openTotal = r2(open.reduce((s, o) => s + o.unpaid, 0));
  return {
    ...base, source: "ledger" as const, lines: all, open,
    totals: { ...base.totals, invoiced: r2(sums.invoice), refunds: r2(-sums.refund) || 0, paid: r2(-sums.payment) || 0, balance, open: openTotal,
      overdue: r2(open.filter(o => o.days_late > 0).reduce((s, o) => s + o.unpaid, 0)), credit_applied: r2((base.totals.credit_applied || 0) + extra0),
      unallocated: r2(balance - openTotal), unbacked: 0 },
    unbacked: [],
    last_payment: lines.filter(l => l.kind === "payment" && l.note !== "رصيد افتتاحي دائن").at(-1)?.date ?? base.last_payment,
  };
}
