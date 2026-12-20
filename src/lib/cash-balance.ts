import { query } from "@/lib/db";
import { finSettings } from "@/lib/fin-settings";
import { r2 } from "@/lib/fmt";

/** Where one bank account's figure came from: Daftra's mirrored balance, its debit − credit totals, or the journal entries. */
export type CashBasis = "balance" | "debit_credit" | "entries";
export type CashBalance = {
  /** the bank balance alone; null when Daftra has no balance and none was entered by hand, or when it could not be read */
  total: number | null; bank: number | null;
  /** always 0: the owner counts the bank only and treats the treasury (1201…) as not there */
  treasury: number | null;
  source: "daftra" | "manual" | null; as_of: string | null;
  accounts: Array<{ code: string; name: string; balance: number; basis?: CashBasis }>;
  /** bank accounts Daftra lists with no figure at all (not counted as 0) */
  missing?: Array<{ code: string; name: string }>;
  /** the read failed: the figure is unknown, not zero (Arabic message for the page) */
  error?: string | null;
};

type Row = { id: number | string; code: string; name: string; balance: number | null; debit_total: number | null; credit_total: number | null };
const READ_ERROR = "تعذّرت قراءة أرصدة البنك من قاعدة البيانات؛ الرصيد غير معروف الآن وليس صفراً.";

/**
 * The company's cash today — the ONE place every page reads it from (the profit-and-cash page, the forecast, the daily briefing).
 * Daftra's bank accounts (1202…) only, each on its own best source: its mirrored balance, else its debit − credit, else its
 * journal entries. An account that is the parent of other listed accounts (its code a prefix of theirs) is left out so the
 * money is not counted twice. The treasury (1201…) is left out on the owner's instruction and always reads 0.
 * When Daftra has no bank account at all (and the read succeeded), the balance the owner entered by hand.
 * A failed read is reported as such (`error`), never as an empty list or a zero balance.
 */
export async function cashBalance(): Promise<CashBalance> {
  const none: CashBalance = { total: null, bank: null, treasury: 0, source: null, as_of: null, accounts: [], missing: [], error: null };
  let accts: Row[];
  try {
    accts = (await query<Row>("SELECT id, code, name, balance::float8, debit_total::float8, credit_total::float8 FROM daftra_accounts WHERE code LIKE '1202%'")).rows;
  } catch { return { ...none, error: READ_ERROR }; }
  // a parent of other listed bank accounts (1202 over 120201, 120202…) carries their sum: count the leaves only
  const leaves = accts.filter(a => !accts.some(b => b !== a && b.code.length > a.code.length && b.code.startsWith(a.code)));
  const list: NonNullable<CashBalance["accounts"]> = [], need: Row[] = [];
  for (const a of leaves) {
    if (a.balance !== null && a.balance !== undefined) list.push({ code: a.code, name: a.name, balance: r2(a.balance), basis: "balance" });
    else if ((a.debit_total ?? null) !== null || (a.credit_total ?? null) !== null) list.push({ code: a.code, name: a.name, balance: r2((a.debit_total || 0) - (a.credit_total || 0)), basis: "debit_credit" });
    else need.push(a);
  }
  const missing: Array<{ code: string; name: string }> = [];
  if (need.length) {
    let je: Array<{ id: number | string; balance: number }>;
    try {
      je = (await query<{ id: number | string; balance: number }>(
        `SELECT a.id, (sum(j.debit) - sum(j.credit))::float8 balance FROM daftra_journal_entries j JOIN daftra_accounts a ON a.id = j.account_id
         WHERE a.id = ANY($1::bigint[]) GROUP BY a.id`, [need.map(a => a.id)])).rows;
    } catch { return { ...none, error: READ_ERROR }; }
    const by = new Map(je.map(r => [String(r.id), r.balance]));
    for (const a of need) {
      const b = by.get(String(a.id));
      if (b === undefined || b === null) missing.push({ code: a.code, name: a.name });
      else list.push({ code: a.code, name: a.name, balance: r2(b), basis: "entries" });
    }
  }
  list.sort((a, b) => a.code.localeCompare(b.code));
  if (list.length) {
    const bank = r2(list.reduce((s, a) => s + a.balance, 0));
    return { total: bank, bank, treasury: 0, source: "daftra", as_of: null, accounts: list, missing, error: null };
  }
  if (accts.length) return { ...none, missing };   // bank accounts exist but none has a figure: unknown, not the hand-entered one
  const s = await finSettings();
  return s?.cash_balance !== null && s?.cash_balance !== undefined
    ? { total: s.cash_balance, bank: s.cash_balance, treasury: 0, source: "manual", as_of: s.cash_as_of, accounts: [], missing: [], error: null }
    : none;
}
