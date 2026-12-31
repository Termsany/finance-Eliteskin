import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { recordId, safeError } from "@/lib/request-ids";
import { dealError, patchDeal, priceItems, saveDeal, type DealInput } from "@/lib/deals-data";

const badId = () => NextResponse.json({ error: "الاتفاقية غير موجودة." }, { status: 400 });
type Ctx = { params: Promise<{ id: string }> };

/** Replace the whole agreement (same body as POST). */
export async function PUT(req: Request, { params }: Ctx) {
  if (!(await getCurrentUser())) return forbidden();
  const id = recordId((await params).id);
  if (!id) return badId();
  const b = await priceItems(await req.json().catch(() => null) as DealInput | null);
  const err = dealError(b);
  if (err) return NextResponse.json({ error: err }, { status: 400 });
  try { await saveDeal(b!, id); } catch (e) { const x = safeError("deals", e); return NextResponse.json({ error: x.error }, { status: x.status }); }
  return NextResponse.json({ ok: true });
}

/** Quick change: { status?, reward_paid? } */
export async function PATCH(req: Request, { params }: Ctx) {
  if (!(await getCurrentUser())) return forbidden();
  const id = recordId((await params).id);
  if (!id) return badId();
  const b = (await req.json().catch(() => null) ?? {}) as { status?: string; reward_paid?: boolean };
  try { await patchDeal(id, b); } catch (e) { const x = safeError("deals", e); return NextResponse.json({ error: x.error }, { status: x.status }); }
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  if (!(await getCurrentUser())) return forbidden();
  const id = recordId((await params).id);
  if (!id) return badId();
  await query("DELETE FROM clinic_deals WHERE id=$1", [id]);
  return NextResponse.json({ ok: true });
}
