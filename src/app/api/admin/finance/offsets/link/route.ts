import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";

/** Links every order typed under `supplier` (and not linked yet) to a Daftra supplier — done once per name. */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const b = await req.json().catch(() => null) as { supplier?: unknown; supplier_id?: unknown } | null;
  const name = String(b?.supplier ?? "").trim(), sid = Number(b?.supplier_id);
  if (!name || !Number.isInteger(sid) || sid <= 0) return NextResponse.json({ error: "اختر المورد من موردي دفترة" }, { status: 400 });
  const known = await query("SELECT 1 FROM daftra_purchases WHERE supplier_id=$1 LIMIT 1", [sid]);
  if (!known.rowCount) return NextResponse.json({ error: "المورد غير موجود في دفترة" }, { status: 400 });
  const r = await query("UPDATE offset_orders SET supplier_id=$2, updated_at=now() WHERE supplier=$1 AND supplier_id IS NULL", [name, sid]);
  return NextResponse.json({ ok: true, linked: r.rowCount });
}
