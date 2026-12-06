import { query } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/settings";
import { statement, ledgerStatement, type LedgerLine } from "@/lib/fin-books";
import { rateCustomer } from "@/lib/fin-rating";
import { riyadhToday } from "@/lib/finance";

type Pay = { id: string; date: string; amount: number; invoice_id: string | null; method: string };
const none = () => ({ rows: [] as never[] });

/**
 * One Daftra customer's or supplier's statement (all time): documents, payments, running balance, open documents.
 * With `id` the customer is picked by their Daftra id (two customers sharing a name stay apart, a renamed one stays whole)
 * and `name` becomes the name on their newest document; without it, by name as before.
 */
export async function loadStatement(kind: "client" | "supplier", name: string, id?: number | null) {
  const byId = Number.isSafeInteger(id) && Number(id) > 0;
  const t = kind === "client" ? { table: "daftra_invoices", id: "client_id", name: "client_name" } : { table: "daftra_purchases", id: "supplier_id", name: "supplier_name" };
  const docs = (await query<{ id: string; no: string; date: string; due_days: number; party_id: string | null; status: number; total: number; paid: number; unpaid: number; refund: number }>(
    `SELECT id, no, invoice_date::text date, due_days, ${t.id} party_id, payment_status status, total::float8, paid::float8, unpaid::float8, refund::float8 FROM ${t.table} WHERE ${byId ? t.id : t.name}=$1 ORDER BY invoice_date, id`, [byId ? id : name])).rows;
  if (byId && docs.length) name = (await query<{ n: string }>(`SELECT ${t.name} n FROM ${t.table} WHERE ${t.id}=$1 ORDER BY invoice_date DESC, id DESC LIMIT 1`, [id])).rows[0]?.n || name;
  const ids = [...new Set([...docs.map(d => d.party_id), byId ? String(id) : null].filter(Boolean))] as string[];
  // the customer's opening balance in Daftra (carried before their first invoice there): owed like an invoice, or a credit
  const op = kind === "client" && ids.length ? (await query<{ opening: number; date: string | null; name: string }>(
    "SELECT sum(opening)::float8 opening, min(opening_date)::text date, max(name) name FROM daftra_parties WHERE kind='client' AND id = ANY($1::bigint[]) AND opening <> 0", [ids]).catch(none)).rows[0] : undefined;
  if (byId && !docs.length && op?.name) name = op.name;
  const opening = op && Math.abs(op.opening || 0) >= 0.01 ? { amount: op.opening, date: op.date || docs[0]?.date || riyadhToday() } : null;
  let pays: Pay[] = [];
  if (kind === "client" && ids.length) {
    pays = (await query<Pay>("SELECT id, pay_date::text date, amount::float8, invoice_id, method FROM daftra_payments_all WHERE client_id = ANY($1::bigint[]) ORDER BY pay_date, id", [ids])).rows;
    // sales returns not tied to an invoice in the books: deducted from what the customer owes (not cash)
    for (const r of (await query<{ date: string; amount: number }>("SELECT pay_date::text date, amount::float8 FROM daftra_standalone_returns WHERE client_id = ANY($1::bigint[])", [ids]).catch(none)).rows)
      pays.push({ id: "0", date: r.date, amount: r.amount, invoice_id: null, method: "return" });
  } else if (kind === "supplier") {
    if (ids.length) {
      // as for customers: only payments Daftra completed, and not the use of a credit note as payment (the note is counted as a return)
      pays = (await query<Pay>(`SELECT p.id, coalesce(p.pay_date, d.invoice_date)::text date, p.amount::float8, p.purchase_id invoice_id, p.method
        FROM daftra_purchase_payments p JOIN daftra_purchases d ON d.id = p.purchase_id
        WHERE p.supplier_id = ANY($1::bigint[]) AND p.status IN ('1', '') AND p.method !~* 'credit' ORDER BY 2, 1`, [ids]).catch(none)).rows;
      for (const r of (await query<{ date: string; amount: number }>("SELECT pay_date::text date, amount::float8 FROM daftra_supplier_standalone_returns WHERE supplier_id = ANY($1::bigint[])", [ids]).catch(none)).rows)
        pays.push({ id: "0", date: r.date, amount: r.amount, invoice_id: null, method: "return" });
    }
    // Settled offset orders shown as informational lines (don't affect balance — Daftra's credit note does that).
    // Only "settled" status: "collected" means the rep collected the difference but the supplier hasn't agreed yet.
    const offRows = (await query<{ id: string; date: string; amount: number }>(
      `SELECT o.id, coalesce(o.settled_at, o.order_date)::text date,
              round(coalesce(o.settled_amount, (SELECT sum(i.qty * (i.client_price - i.my_price)) FROM offset_order_items i WHERE i.order_id = o.id)), 2)::float8 amount
       FROM offset_orders o WHERE o.status = 'settled' AND (o.supplier_id = ANY($2::bigint[]) OR (o.supplier_id IS NULL AND o.supplier = $1))`, [name, ids]).catch(none)).rows;
    for (const r of offRows) if (r.amount > 0) pays.push({ id: r.id, date: r.date, amount: r.amount, invoice_id: null, method: "offset" });
  }
  // the customer's payments the statement leaves out (not complete in Daftra, or an application of their own credit) — shown
  // to the owner when the invoices say more was paid than the statement can show
  const excluded = kind === "client" && ids.length ? (await query<{ id: string; date: string; amount: number; status: string; method: string; invoice_no: string | null }>(
    `SELECT c.id, c.pay_date::text date, c.amount::float8, c.status, c.method, i.no invoice_no FROM daftra_client_payments c LEFT JOIN daftra_invoices i ON i.id = c.invoice_id
       WHERE c.client_id = ANY($1::bigint[]) AND c.status <> '1'
     UNION ALL
     SELECT p.id, coalesce(p.pay_date, i.invoice_date)::text, p.amount::float8, p.status, p.method, i.no FROM daftra_invoice_payments p JOIN daftra_invoices i ON i.id = p.invoice_id
       WHERE coalesce(p.client_id, i.client_id) = ANY($1::bigint[]) AND (p.status NOT IN ('1', '') OR p.method ~* 'credit') AND p.id NOT IN (SELECT id FROM daftra_client_payments)
     ORDER BY 2, 1`, [ids]).catch(none)).rows.map(r => ({ ...r, id: Number(r.id) })) : [];
  // other customer cards with the same name in Daftra (a branch or a duplicate) whose payments may hold the difference
  const others = kind === "client" && name ? (await query<{ id: string; n: number }>(
    "SELECT client_id::text id, count(*)::int n FROM daftra_invoices WHERE client_name=$1 AND client_id IS NOT NULL AND NOT (client_id = ANY($2::bigint[])) GROUP BY 1", [name, ids]).catch(none)).rows.map(r => ({ id: Number(r.id), invoices: r.n })) : [];
  const rating = kind === "client"
    ? rateCustomer(docs.map(d => ({ id: Number(d.id), date: d.date, total: d.total })), pays.map(p => ({ date: p.date, amount: p.amount, invoice_id: p.invoice_id ? Number(p.invoice_id) : null })))
    : null;
  const base = statement(kind, [...(opening && opening.amount > 0 ? [{ id: 0, no: "رصيد افتتاحي", date: opening.date, due_days: 0, status: 0, total: opening.amount, paid: 0, unpaid: opening.amount, refund: 0 }] : []),
      ...docs.map(d => ({ ...d, id: Number(d.id) }))],
      [...(opening && opening.amount < 0 ? [{ id: 0, date: opening.date, amount: -opening.amount, invoice_id: null, method: "opening" }] : []), ...pays.map(p => ({ ...p, id: Number(p.id), invoice_id: p.invoice_id ? Number(p.invoice_id) : null }))], riyadhToday());
  // Daftra's own statement is the movement on the party's account in its chart of accounts: when the mirror holds that
  // account's journal lines, the statement is built from them, so every line, date and the closing balance are Daftra's
  const entries = await ledgerLines(kind, ids, name);
  const st = entries.length ? ledgerStatement(kind, entries, base, riyadhToday()) : { ...base, source: "documents" as const };
  return { kind, name, party_ids: ids.map(Number), rating, excluded, other_cards: others, ...st };
}

/** The journal lines on the party's own account in Daftra: the account linked to the party, else the one account bearing its exact name. */
async function ledgerLines(kind: "client" | "supplier", ids: string[], name: string): Promise<LedgerLine[]> {
  const type = kind === "client" ? "(client|customer|عميل)" : "(supplier|vendor|مورد)";
  let acc = ids.length ? (await query<{ id: string }>(`SELECT id FROM daftra_accounts WHERE entity_id = ANY($1::bigint[]) AND entity_type ~* $2`, [ids, type]).catch(none)).rows : [];
  if (!acc.length && name.trim()) {
    const named = (await query<{ id: string }>(`SELECT id FROM daftra_accounts WHERE btrim(regexp_replace(name, '\\s+', ' ', 'g')) = btrim(regexp_replace($1, '\\s+', ' ', 'g'))
      AND (entity_id IS NULL OR entity_type = '')`, [name]).catch(none)).rows;
    if (named.length === 1) acc = named;
  }
  if (!acc.length) return [];
  return (await query<LedgerLine>(`SELECT entry_date::text date, entry_id::float8 entry_id, entry_no, entity_type, description, debit::float8, credit::float8
    FROM daftra_journal_entries WHERE account_id = ANY($1::bigint[]) ORDER BY entry_date, entry_id, id`, [acc.map(a => a.id)]).catch(none)).rows;
}

/** The company's own details printed on documents handed to customers (statement header, bank details, signature). */
export const COMPANY_FIELDS = ["name", "name_en", "vat", "cr", "address", "phone", "email", "bank", "iban", "account_name", "signer"] as const;
export type Company = Record<(typeof COMPANY_FIELDS)[number], string>;
export async function getCompany(): Promise<Company> {
  let saved: Partial<Company> = {};
  try { saved = JSON.parse((await getSetting("company_profile")) || "{}"); } catch { /* fall back to empty */ }
  return Object.fromEntries(COMPANY_FIELDS.map(f => [f, String(saved[f] ?? "").slice(0, 200)])) as Company;
}
export async function saveCompany(b: Record<string, unknown>) {
  const c = Object.fromEntries(COMPANY_FIELDS.map(f => [f, String(b[f] ?? "").trim().slice(0, 200)])) as Company;
  await setSetting("company_profile", JSON.stringify(c));
  return c;
}
