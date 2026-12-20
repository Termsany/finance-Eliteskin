/**
 * The expense entries as Daftra's income statement counts them: every journal line on an expense account (code 5),
 * manual entries and reversals included, debit minus credit. A line posted by an expense voucher keeps that voucher's
 * id, party and description, so a spreading the owner saved against the voucher still applies.
 * Vouchers on accounts outside the expenses (code not starting with 5) stay listed as they are, so the page can
 * still show what was left out. Pure — exported for tests.
 */
export type LedgerLine = { id: number; entry_id: number; date: string; account_id: number; debit: number; credit: number;
  description: string; entity_type: string; entity_id: number | null };
export type Voucher = { id: number; date: string; amount: number; tax: number; account_id: number | null; vendor: string; note: string };
export type RawEntry = Voucher & { from: "ledger" | "voucher" };

const r2 = (x: number) => Math.round(x * 100) / 100;
const isExpenseCode = (code: string | undefined) => !!code && code.startsWith("5");
/** Year-end closing entries move the expense balances into equity; Daftra's income statement leaves them out. */
const isClosing = (t: string) => /financial_?year|year_?clos|closing/i.test(t);
/** Daftra's own description of a voucher line ("مصروف #000240\r\nرسوم تحويل") without its first line. */
const cleanDesc = (d: string) => d.replace(/^\s*مصروف\s*#\S*\s*/u, "").replace(/\s+/g, " ").trim();

export function ledgerEntries(lines: LedgerLine[], vouchers: Voucher[], codeOf: (accountId: number) => string | undefined): RawEntry[] {
  const byId = new Map(vouchers.map(v => [v.id, v]));
  const out: RawEntry[] = [];
  const used = new Set<number>();
  let seq = 0;
  const sorted = [...lines].sort((a, b) => a.date.localeCompare(b.date) || a.entry_id - b.entry_id || a.id - b.id);
  for (const l of sorted) {
    if (!isExpenseCode(codeOf(l.account_id)) || isClosing(l.entity_type)) continue;
    const amount = r2(l.debit - l.credit);
    if (!amount) continue;
    // until a sync stores the voucher id, a voucher line is matched by its date, account and amount
    const v = l.entity_type !== "expense" ? undefined : l.entity_id ? byId.get(l.entity_id)
      : vouchers.find(x => !used.has(x.id) && x.date === l.date && x.account_id === l.account_id && Math.abs(x.amount - amount) < 0.01);
    if (v) used.add(v.id);
    // a manual line gets an id of its own below zero: it can't collide with a voucher, and can't be spread
    out.push({ id: v ? v.id : -(++seq), date: l.date, amount, tax: v ? v.tax : 0, account_id: l.account_id,
      vendor: v ? v.vendor : "", note: v ? (v.note || cleanDesc(l.description)) : cleanDesc(l.description), from: "ledger" });
  }
  for (const v of vouchers) if (v.account_id !== null && !isExpenseCode(codeOf(v.account_id))) out.push({ ...v, from: "voucher" });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
