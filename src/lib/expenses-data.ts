import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/riyadh-day";
import { treatment, type Account, type Treatment } from "@/lib/finance";
import { suggestCategory, isCat, type CatKey, type XEntry } from "@/lib/expenses";

/** A Daftra invoice counts net of its returns (a fully returned invoice counts as nothing) — as in the P&L. */
const FACTOR = `CASE WHEN payment_status = 3 OR (total > 0 AND refund >= total) THEN 0
                     WHEN total > 0 THEN GREATEST(0, 1 - refund / total) ELSE 1 END`;

/** Every Daftra expense since the books start, with how it counts and its heading; plus net sales by month. */
export async function loadExpenses(today = riyadhToday()) {
  const st = (await query<{ b: string | null }>("SELECT books_start::text b FROM fin_settings WHERE id=1")).rows[0]?.b || null;
  const [entries, accounts, overrides, cats, sales] = await Promise.all([
    query<{ id: string; date: string; amount: number; tax: number; account_id: string | null; vendor: string; note: string }>(
      `SELECT id, entry_date::text date, amount::float8, tax::float8, account_id, vendor, note FROM daftra_cash_entries
       WHERE kind = 'expense' AND ($1::date IS NULL OR entry_date >= $1) AND entry_date <= $2 ORDER BY entry_date`, [st, today]),
    query<Account & { id: string }>("SELECT id, code, name FROM daftra_accounts"),
    query<{ account_id: string; treatment: Treatment }>("SELECT account_id, treatment FROM fin_account_overrides"),
    query<{ account_id: string; category: string }>("SELECT account_id, category FROM fin_account_categories").catch(() => ({ rows: [] as Array<{ account_id: string; category: string }> })),
    query<{ m: string; net: number }>(`SELECT to_char(invoice_date, 'YYYY-MM') m, sum(net * ${FACTOR})::float8 net FROM daftra_invoices
       WHERE ($1::date IS NULL OR invoice_date >= $1) AND invoice_date <= $2 GROUP BY 1`, [st, today]),
  ]);
  const acc = new Map(accounts.rows.map(a => [Number(a.id), { ...a, id: Number(a.id) }]));
  const ov = Object.fromEntries(overrides.rows.map(o => [Number(o.account_id), o.treatment])) as Record<number, Treatment>;
  const chosen = new Map(cats.rows.filter(c => isCat(c.category)).map(c => [Number(c.account_id), c.category as CatKey]));
  const catOf = (id: number | null, a: Account | undefined, text: string): CatKey => id !== null && chosen.has(id) ? chosen.get(id)! : suggestCategory(a ? a.name : text);
  const list: XEntry[] = entries.rows.map(e => {
    const id = e.account_id === null ? null : Number(e.account_id), a = id === null ? undefined : acc.get(id);
    return { id: Number(e.id), date: e.date, amount: Number(e.amount) || 0, tax: Number(e.tax) || 0, account_id: id, account: a?.name || "بدون حساب", code: a?.code || "",
      vendor: (e.vendor || "").trim(), note: (e.note || "").trim(), treatment: treatment(a, ov), cat: catOf(id, a, `${e.note} ${e.vendor}`) };
  });
  return { today, books_start: st, entries: list, sales: Object.fromEntries(sales.rows.map(s => [s.m, Math.round(s.net * 100) / 100])),
    chosen: Object.fromEntries(chosen) as Record<number, CatKey> };
}

/** Puts an account under a heading (null goes back to the app's suggestion). */
export async function setCategory(accountId: number, category: CatKey | null) {
  if (category === null) await query("DELETE FROM fin_account_categories WHERE account_id=$1", [accountId]);
  else await query(`INSERT INTO fin_account_categories(account_id, category) VALUES($1,$2)
    ON CONFLICT(account_id) DO UPDATE SET category=$2, updated_at=now()`, [accountId, category]);
}
