import { r2 } from "@/lib/fmt";
import { defaultLine, type LAccount, type LineKey } from "@/lib/ledger";

/**
 * The app's balances against Daftra's own. Pure — the API feeds it the rows.
 *  · controls: what customers owe and what is owed to suppliers as the app reads them from the documents, next to the
 *    customers' and suppliers' accounts in the Daftra journal. A gap is a document or a payment one side lacks.
 *  · accounts: every account's balance rebuilt from the mirrored journal lines, next to the balance Daftra itself
 *    reports for it. A gap means the mirror is missing entries (or holds ones Daftra dropped), so no statement built
 *    from it can be trusted for that account. Daftra's sign convention is not documented, so sizes are compared.
 */
export type ReconAccount = LAccount & { balance: number | null };
export type ControlRow = { key: "receivables" | "payables"; label: string; app: number; books: number; diff: number };
export type AccountGap = { id: number; code: string; name: string; journal: number; daftra: number; diff: number };

export function balanceRecon(accounts: ReconAccount[], net: Map<number, number>, map: Record<number, LineKey>, ar: number, ap: number) {
  const lineOf = (a: LAccount) => map[a.id] ?? defaultLine(a);
  const sum = (k: LineKey) => r2(accounts.filter(a => lineOf(a) === k).reduce((s, a) => s + (net.get(a.id) || 0), 0));
  const row = (key: ControlRow["key"], label: string, app: number, books: number): ControlRow => ({ key, label, app: r2(app), books, diff: r2(app - books) });
  const controls = [row("receivables", "المستحق على العملاء", ar, sum("receivables")), row("payables", "المستحق للموردين", ap, r2(-sum("payables")))];
  const known = accounts.filter(a => a.balance !== null);
  const gaps: AccountGap[] = known.map(a => { const j = r2(net.get(a.id) || 0), d = r2(a.balance as number);
    return { id: a.id, code: a.code, name: a.name, journal: j, daftra: d, diff: r2(Math.abs(j) - Math.abs(d)) }; })
    .filter(g => Math.abs(g.diff) >= 1).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  return { controls, accounts: { compared: known.length, gaps } };
}
export type BalanceRecon = ReturnType<typeof balanceRecon>;
