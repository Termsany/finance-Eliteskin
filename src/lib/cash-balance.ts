import { query } from "@/lib/db";

const r2 = (n: number) => Math.round(n * 100) / 100;
export type CashBalance = {
  /** bank + treasury; null when Daftra has no balance and none was entered by hand */
  total: number | null; bank: number | null; treasury: number | null;
  source: "daftra" | "manual" | null; as_of: string | null;
  accounts: Array<{ code: string; name: string; balance: number }>;
};

/**
 * The company's cash today — the ONE place every page reads it from (the profit-and-cash page, the forecast, the daily briefing).
 * Daftra's bank (1202…) and treasury (1201…) accounts: their mirrored balance, else debit − credit, else the journal entries;
 * when Daftra sends none of these, the balance the owner entered by hand.
 */
export async function cashBalance(): Promise<CashBalance> {
  const accts = (await query<{ code: string; name: string; balance: number | null; debit_total: number | null; credit_total: number | null }>(
    "SELECT code, name, balance::float8, debit_total::float8, credit_total::float8 FROM daftra_accounts WHERE code LIKE '1201%' OR code LIKE '1202%'"
  ).catch(() => ({ rows: [] }))).rows;
  let list: CashBalance["accounts"] | null = null;
  if (accts.some(a => a.balance !== null)) list = accts.filter(a => a.balance !== null).map(a => ({ code: a.code, name: a.name, balance: r2(a.balance!) }));
  else if (accts.some(a => a.debit_total !== null)) list = accts.filter(a => a.debit_total !== null).map(a => ({ code: a.code, name: a.name, balance: r2((a.debit_total || 0) - (a.credit_total || 0)) }));
  else {
    const je = (await query<{ code: string; name: string; balance: number }>(
      `SELECT a.code, a.name, (sum(j.debit) - sum(j.credit))::float8 balance FROM daftra_journal_entries j JOIN daftra_accounts a ON a.id = j.account_id
       WHERE a.code LIKE '1201%' OR a.code LIKE '1202%' GROUP BY a.code, a.name`).catch(() => ({ rows: [] }))).rows;
    if (je.length) list = je.map(a => ({ ...a, balance: r2(a.balance) }));
  }
  if (list) {
    const bank = r2(list.filter(a => a.code.startsWith("1202")).reduce((s, a) => s + a.balance, 0));
    const treasury = r2(list.filter(a => a.code.startsWith("1201")).reduce((s, a) => s + a.balance, 0));
    return { total: r2(bank + treasury), bank, treasury, source: "daftra", as_of: null, accounts: list };
  }
  const s = (await query<{ cash_balance: number | null; cash_as_of: string | null }>("SELECT cash_balance::float8, cash_as_of::text FROM fin_settings WHERE id=1").catch(() => ({ rows: [] }))).rows[0];
  return s?.cash_balance !== null && s?.cash_balance !== undefined
    ? { total: s.cash_balance, bank: null, treasury: null, source: "manual", as_of: s.cash_as_of, accounts: [] }
    : { total: null, bank: null, treasury: null, source: null, as_of: null, accounts: [] };
}
