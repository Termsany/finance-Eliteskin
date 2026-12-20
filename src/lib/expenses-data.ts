import { query } from "@/lib/db";
import { finSettings } from "@/lib/fin-settings";
import { riyadhToday } from "@/lib/riyadh-day";
import { treatment, type Account, type Treatment } from "@/lib/finance";
import { suggestCategory, isCat, CAT_KEYS, type CatKey, type XEntry } from "@/lib/expenses";
import { parseSpread, spreadEntries } from "@/lib/period-tools";
import { getSetting, setSetting } from "@/lib/settings";
import { parseStore } from "@/lib/opex-budget";
import { ledgerEntries, type LedgerLine, type RawEntry } from "@/lib/expenses-ledger";

/** A Daftra invoice counts net of its returns (a fully returned invoice counts as nothing) — as in the P&L. */
const FACTOR = `CASE WHEN payment_status = 3 OR (total > 0 AND refund >= total) THEN 0
                     WHEN total > 0 THEN GREATEST(0, 1 - refund / total) ELSE 1 END`;

/**
 * Every Daftra expense since the books start, with how it counts and its heading; plus net sales by month.
 * Taken from the journal lines on the expense accounts, as Daftra's income statement is, when the journals are synced;
 * from the expense vouchers alone otherwise (`source` says which).
 */
export async function loadExpenses(today = riyadhToday()) {
  const st = (await finSettings())?.books_start || null;
  const [entries, accounts, overrides, cats, sales, spreadRaw, budgetRaw, lines] = await Promise.all([
    query<{ id: string; date: string; amount: number; tax: number; account_id: string | null; vendor: string; note: string }>(
      `SELECT id, entry_date::text date, amount::float8, tax::float8, account_id, vendor, note FROM daftra_cash_entries
       WHERE kind = 'expense' AND ($1::date IS NULL OR entry_date >= $1) AND entry_date <= $2 ORDER BY entry_date`, [st, today]),
    query<Account & { id: string }>("SELECT id, code, name FROM daftra_accounts"),
    query<{ account_id: string; treatment: Treatment }>("SELECT account_id, treatment FROM fin_account_overrides"),
    query<{ account_id: string; category: string }>("SELECT account_id, category FROM fin_account_categories").catch(() => ({ rows: [] as Array<{ account_id: string; category: string }> })),
    query<{ m: string; net: number }>(`SELECT to_char(invoice_date, 'YYYY-MM') m, sum(net * ${FACTOR})::float8 net FROM daftra_invoices
       WHERE ($1::date IS NULL OR invoice_date >= $1) AND invoice_date <= $2 GROUP BY 1`, [st, today]),
    getSetting("prepaid_spread"), getSetting("opex_budget"),
    query<LedgerLine>(`SELECT id::float8 id, entry_id::float8 entry_id, entry_date::text date, account_id::float8 account_id, debit::float8, credit::float8,
       description, entity_type, entity_id::float8 entity_id FROM daftra_journal_entries
       WHERE ($1::date IS NULL OR entry_date >= $1) AND entry_date <= $2`, [st, today]),   // a failed read fails the page: it is not "no journal lines" (that would switch the source to the vouchers unseen)
  ]);
  const plan = parseStore(await getSetting("opex_budget_plan").catch(() => null)).months;
  const spread = parseSpread(spreadRaw);
  const acc = new Map(accounts.rows.map(a => [Number(a.id), { ...a, id: Number(a.id) }]));
  const ov = Object.fromEntries(overrides.rows.map(o => [Number(o.account_id), o.treatment])) as Record<number, Treatment>;
  const chosen = new Map(cats.rows.filter(c => isCat(c.category)).map(c => [Number(c.account_id), c.category as CatKey]));
  const catOf = (id: number | null, a: Account | undefined, text: string): CatKey => id !== null && chosen.has(id) ? chosen.get(id)! : suggestCategory(a ? a.name : text);
  const vouchers = entries.rows.map(e => ({ id: Number(e.id), date: e.date, amount: Number(e.amount) || 0, tax: Number(e.tax) || 0,
    account_id: e.account_id === null ? null : Number(e.account_id), vendor: (e.vendor || "").trim(), note: (e.note || "").trim() }));
  const source: "ledger" | "vouchers" = lines.rows.length ? "ledger" : "vouchers";
  const raw: RawEntry[] = source === "ledger" ? ledgerEntries(lines.rows, vouchers, id => acc.get(id)?.code) : vouchers.map(v => ({ ...v, from: "voucher" as const }));
  const list: XEntry[] = spreadEntries(raw.map(e => {
    const id = e.account_id, a = id === null ? undefined : acc.get(id);
    return { id: e.id, date: e.date, amount: e.amount, tax: e.tax, account_id: id, account: a?.name || "بدون حساب", code: a?.code || "",
      vendor: e.vendor, note: e.note, treatment: treatment(a, ov), cat: catOf(id, a, `${e.note} ${e.vendor}`) };
  }), spread);
  return { today, books_start: st, source, entries: list, sales: Object.fromEntries(sales.rows.map(s => [s.m, Math.round(s.net * 100) / 100])),
    chosen: Object.fromEntries(chosen) as Record<number, CatKey>, spread, budget: parseBudget(budgetRaw), plan };
}

/** Monthly budget per heading (riyals). */
export function parseBudget(v: string | null): Partial<Record<CatKey, number>> {
  const out: Partial<Record<CatKey, number>> = {};
  try { const o = v ? JSON.parse(v) : null; if (o && typeof o === "object") for (const k of CAT_KEYS) if (Number(o[k]) > 0) out[k] = Number(o[k]); } catch { /* none saved */ }
  return out;
}
export async function setBudget(b: Partial<Record<CatKey, number>>) { await setSetting("opex_budget", JSON.stringify(parseBudget(JSON.stringify(b)))); }

/** Spreads an expense entry over `months` (1 or less removes it). */
export async function setSpread(entryId: number, months: number) {
  const all = parseSpread(await getSetting("prepaid_spread"));
  if (months >= 2) all[entryId] = Math.min(Math.round(months), 60); else delete all[entryId];
  await setSetting("prepaid_spread", JSON.stringify(all));
}

/** Puts an account under a heading (null goes back to the app's suggestion). */
export async function setCategory(accountId: number, category: CatKey | null) {
  if (category === null) await query("DELETE FROM fin_account_categories WHERE account_id=$1", [accountId]);
  else await query(`INSERT INTO fin_account_categories(account_id, category) VALUES($1,$2)
    ON CONFLICT(account_id) DO UPDATE SET category=$2, updated_at=now()`, [accountId, category]);
}
