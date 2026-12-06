import { query } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/settings";
import { statement, type StReturn } from "@/lib/fin-books";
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
  const ids = [...new Set(docs.map(d => d.party_id).filter(Boolean))] as string[];
  let pays: Array<Pay & { ref?: string | null }> = [];
  let returns: StReturn[] = [];
  if (kind === "client" && ids.length) {
    pays = (await query<Pay & { ref?: string | null }>(`SELECT v.id, v.pay_date::text date, v.amount::float8, v.invoice_id, v.method,
       nullif(coalesce(CASE WHEN v.source='account' THEN c.raw->>'code' ELSE coalesce(f.raw->>'code', p.raw->>'code') END, ''),'') ref
       FROM daftra_payments_all v
       LEFT JOIN daftra_client_payments c ON v.source='account' AND c.id=v.id
       LEFT JOIN daftra_invoice_payments_feed f ON v.source='invoice' AND f.id=v.id
       LEFT JOIN daftra_invoice_payments p ON v.source='invoice' AND p.id=v.id
       WHERE v.client_id = ANY($1::bigint[]) ORDER BY v.pay_date, v.id`, [ids])).rows;
    returns = (await query<{ id: string; no: string; date: string; amount: number; original_id: string | null }>(
      `SELECT o.id, o.no, o.doc_date::text date, abs(o.total)::float8 amount,
           coalesce(r.orig_id::text, nullif(o.raw->>'subscription_id','0'), nullif(o.raw->>'invoice_id','0')) original_id
        FROM daftra_other_docs o LEFT JOIN daftra_returns r ON r.kind='sale' AND r.id=o.id
        WHERE o.kind='sale' AND NOT o.draft AND o.type IN ('5','6') AND o.doc_date IS NOT NULL
          AND o.party_id = ANY($1::bigint[]) ORDER BY o.doc_date,o.id`, [ids])).rows
      .map(r => ({ id: Number(r.id), no: r.no, date: r.date, amount: r.amount, originalId: Number(r.original_id) || null }));
  } else if (kind === "supplier") {
    if (ids.length) {
      pays = (await query<Pay>("SELECT id, pay_date::text date, amount::float8, purchase_id invoice_id, method FROM daftra_purchase_payments WHERE supplier_id = ANY($1::bigint[]) ORDER BY pay_date, id", [ids]).catch(none)).rows;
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
  return { kind, name, party_ids: ids.map(Number), rating, excluded, other_cards: others,
    ...statement(kind, docs.map(d => ({ ...d, id: Number(d.id) })), pays.map(p => ({ ...p, id: Number(p.id), invoice_id: p.invoice_id ? Number(p.invoice_id) : null })), riyadhToday(), returns) };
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
