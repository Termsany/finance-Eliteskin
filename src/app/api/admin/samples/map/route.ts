import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
const guard = async () => { const u = await getCurrentUser(); return !u || u.role !== "admin"; };
import { query } from "@/lib/db";

/** «الميدان» products and the Daftra product each is costed and measured against. */
export async function GET() {
  if (await guard()) return forbid();
  const [map, products] = await Promise.all([
    query("SELECT m.crm_product_id, m.crm_name, m.items, m.product_id::text, p.name product_name, m.manual FROM sample_product_map m LEFT JOIN daftra_products p ON p.id = m.product_id ORDER BY m.crm_name"),
    query("SELECT id::text, name, average_cost::float cost FROM daftra_products ORDER BY name"),
  ]);
  return NextResponse.json({ map: map.rows, products: products.rows });
}

/** { crm_product_id, product_id | null } — null returns the row to automatic matching on the next sync. */
export async function PUT(req: Request) {
  if (await guard()) return forbid();
  const b = await req.json().catch(() => null) as { crm_product_id?: string; product_id?: number | null } | null;
  if (!b?.crm_product_id) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  const pid = b.product_id ? Number(b.product_id) : null;
  if (pid && !(await query("SELECT 1 FROM daftra_products WHERE id=$1", [pid])).rowCount) return NextResponse.json({ error: "الصنف غير موجود" }, { status: 400 });
  await query("UPDATE sample_product_map SET product_id=$2, manual=$3, updated_at=now() WHERE crm_product_id=$1", [b.crm_product_id, pid, pid !== null]);
  return NextResponse.json({ ok: true });
}
