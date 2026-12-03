import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
const guard = async () => { const u = await getCurrentUser(); return !u || u.role !== "admin"; };
import { query } from "@/lib/db";
import { OUTSIDE_PURPOSES } from "@/lib/samples-data";
import { riyadhToday } from "@/lib/riyadh-day";

/** Samples given outside field visits (conferences, gifts, doctor requests …) for ?month=YYYY-MM. */
export async function GET(req: Request) {
  if (await guard()) return forbid();
  const month = new URL(req.url).searchParams.get("month") || riyadhToday().slice(0, 7);
  const rows = (await query(
    `SELECT o.id, o.sample_date::text date, o.product_id::text, p.name product_name, o.quantity::float, o.unit_cost::float, o.purpose, o.recipient, o.client_id::text,
            c.name client_name, o.rep_id, r.name rep_name, o.notes
     FROM sample_outside o LEFT JOIN daftra_products p ON p.id = o.product_id LEFT JOIN reps r ON r.id = o.rep_id
     LEFT JOIN LATERAL (SELECT client_name name FROM daftra_invoices WHERE client_id = o.client_id ORDER BY invoice_date DESC LIMIT 1) c ON true
     WHERE to_char(o.sample_date, 'YYYY-MM') = $1 ORDER BY o.sample_date DESC, o.id DESC`, [month])).rows;
  const clients = (await query(
    "SELECT DISTINCT ON (client_id) client_id::text id, client_name name FROM daftra_invoices WHERE client_id IS NOT NULL ORDER BY client_id, invoice_date DESC")).rows;
  return NextResponse.json({ month, rows, purposes: OUTSIDE_PURPOSES, clients });
}

/** { sample_date, product_id, quantity, purpose, recipient, client_id?, rep_id?, notes? } — cost is the product's average cost today. */
export async function POST(req: Request) {
  if (await guard()) return forbid();
  const b = await req.json().catch(() => null) as { sample_date?: string; product_id?: number; quantity?: number; purpose?: string; recipient?: string; client_id?: number | null; rep_id?: number | null; notes?: string } | null;
  const qty = Number(b?.quantity);
  if (!b?.sample_date || !/^\d{4}-\d\d-\d\d$/.test(b.sample_date) || b.sample_date > riyadhToday() || !b.product_id || !(qty > 0))
    return NextResponse.json({ error: "يُرجى استكمال التاريخ والصنف والكمية." }, { status: 400 });
  if (!b.purpose || !(b.purpose in OUTSIDE_PURPOSES)) return NextResponse.json({ error: "يُرجى اختيار الغرض." }, { status: 400 });
  if (!b.recipient?.trim()) return NextResponse.json({ error: "يُرجى كتابة الجهة المستلمة." }, { status: 400 });
  const p = (await query<{ average_cost: string }>("SELECT average_cost FROM daftra_products WHERE id=$1", [Number(b.product_id)])).rows[0];
  if (!p) return NextResponse.json({ error: "الصنف غير موجود" }, { status: 400 });
  const r = await query<{ id: number }>(
    `INSERT INTO sample_outside(sample_date, product_id, quantity, unit_cost, purpose, recipient, client_id, rep_id, notes)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [b.sample_date, Number(b.product_id), qty, Number(p.average_cost) || 0, b.purpose, b.recipient.trim().slice(0, 200),
     b.client_id ? Number(b.client_id) : null, b.rep_id ? Number(b.rep_id) : null, (b.notes || "").trim().slice(0, 500)]);
  return NextResponse.json({ id: r.rows[0].id });
}
