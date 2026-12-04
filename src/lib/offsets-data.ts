import { query } from "@/lib/db";
import type { OffsetOrder, OffsetPrice } from "@/lib/offsets";

/** Loads every offset order with its items (newest first). */
export async function loadOrders(): Promise<OffsetOrder[]> {
  const o = await query<{ id: string; supplier: string; client: string; order_date: string; ref: string; status: OffsetOrder["status"]; supplier_id: string | null;
    collected_at: string | null; settled_at: string | null; settled_amount: number | null; short_closed: boolean; note: string }>(
    // a linked order shows its supplier under Daftra's current name, so every page (balances, cash, statements) matches it
    `SELECT o.id, COALESCE(n.name, o.supplier) supplier, o.supplier_id, o.client, o.order_date::text, o.ref, o.status, o.collected_at::text,
            o.settled_at::text, o.settled_amount::float8, o.short_closed, o.note
     FROM offset_orders o LEFT JOIN LATERAL (SELECT supplier_name name FROM daftra_purchases p WHERE p.supplier_id = o.supplier_id AND p.supplier_name <> ''
       ORDER BY p.invoice_date DESC, p.id DESC LIMIT 1) n ON true
     ORDER BY o.order_date DESC, o.id DESC`);
  if (!o.rows.length) return [];
  const it = await query<{ order_id: string; item: string; product_id: string | null; qty: number; client_price: number; my_price: number }>(
    `SELECT order_id, item, product_id, qty::float8, client_price::float8, my_price::float8 FROM offset_order_items ORDER BY order_id, line`);
  const byOrder = new Map<string, OffsetOrder["items"]>();
  for (const r of it.rows) {
    const arr = byOrder.get(r.order_id) || []; arr.push({ item: r.item, product_id: r.product_id ? Number(r.product_id) : null, qty: r.qty, client_price: r.client_price, my_price: r.my_price });
    byOrder.set(r.order_id, arr);
  }
  return o.rows.map(r => ({ ...r, id: Number(r.id), supplier_id: r.supplier_id ? Number(r.supplier_id) : null, items: byOrder.get(r.id) || [] }));
}

export async function loadPrices(): Promise<OffsetPrice[]> {
  const r = await query<{ id: string; supplier: string; client: string; item: string; product_id: string | null; client_price: number; my_price: number }>(
    `SELECT id, supplier, client, item, product_id, client_price::float8, my_price::float8 FROM offset_prices ORDER BY supplier, client, item`);
  return r.rows.map(p => ({ ...p, id: Number(p.id), product_id: p.product_id ? Number(p.product_id) : null }));
}

/** Daftra suppliers to pick from: number, current name, former names, purchase count and last purchase. */
export async function supplierChoices() {
  const r = await query<{ id: string; name: string; names: string; invoices: number; last: string }>(
    `SELECT supplier_id::text id, (array_agg(supplier_name ORDER BY invoice_date DESC, id DESC))[1] name,
            string_agg(DISTINCT supplier_name, ' | ') names, count(*)::int invoices, max(invoice_date)::text last
     FROM daftra_purchases WHERE supplier_id IS NOT NULL AND supplier_name <> '' GROUP BY supplier_id ORDER BY count(*) DESC`);
  return r.rows.map(x => ({ ...x, id: Number(x.id) }));
}
