import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { pool, query } from "@/lib/db";
import { recordId } from "@/lib/request-ids";


export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser(); if (!u) return forbidden();
  const { id } = await params;
  const repId = recordId(id);
  if (!repId) return NextResponse.json({ error: "معرف غير صحيح" }, { status: 400 });
  const b = await req.json().catch(() => null) as { name?: string; active?: boolean; sample_pct?: number | null; promo_pct?: number | null } | null;
  if (!b) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });

  const sets: string[] = [], vals: unknown[] = [];
  let i = 1;
  if (b.name !== undefined) { sets.push(`name=$${i++}`); vals.push(String(b.name).trim().slice(0, 100)); }
  if (b.active !== undefined) { sets.push(`active=$${i++}`); vals.push(!!b.active); }
  if (b.sample_pct !== undefined) {
    const v = b.sample_pct !== null && Number.isFinite(Number(b.sample_pct)) && Number(b.sample_pct) >= 0 && Number(b.sample_pct) <= 100 ? Number(b.sample_pct) : null;
    sets.push(`sample_pct=$${i++}`); vals.push(v);
  }
  if (b.promo_pct !== undefined) {
    const v = b.promo_pct !== null && Number.isFinite(Number(b.promo_pct)) && Number(b.promo_pct) >= 0 && Number(b.promo_pct) <= 100 ? Number(b.promo_pct) : null;
    sets.push(`promo_pct=$${i++}`); vals.push(v);
  }
  if (!sets.length) return NextResponse.json({ error: "لا توجد تعديلات" }, { status: 400 });
  vals.push(repId);
  await query(`UPDATE reps SET ${sets.join(", ")} WHERE id=$${i}`, vals);
  return NextResponse.json({ ok: true });
}

/** The rep's recorded history: its rows go with the rep (ON DELETE CASCADE), so a rep that has any is never deleted. */
const HISTORY = ["sample_records", "promo_expenses", "rep_budgets"];

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser(); if (!u) return forbidden();
  const { id } = await params;
  const repId = recordId(id);
  if (!repId) return NextResponse.json({ error: "معرف غير صحيح" }, { status: 400 });
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    // the lock holds back a record being added for this rep until the check and the delete are done
    await c.query("SELECT 1 FROM reps WHERE id=$1 FOR UPDATE", [repId]);
    const used = await c.query(`SELECT 1 WHERE ${HISTORY.map(t => `EXISTS (SELECT 1 FROM ${t} WHERE rep_id=$1)`).join(" OR ")}`, [repId]);
    if (used.rowCount) {
      await c.query("ROLLBACK");
      return NextResponse.json({ error: "لا يمكن حذف هذا المندوب لأن له سجلاً محفوظاً (عينات أو مصروفات ترويج أو ميزانيات شهرية). يمكنكم تعطيله بدلاً من حذفه بإلغاء علامة «فعّال»، فيبقى سجله كما هو." }, { status: 409 });
    }
    await c.query("DELETE FROM reps WHERE id=$1", [repId]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
  return NextResponse.json({ ok: true });
}
