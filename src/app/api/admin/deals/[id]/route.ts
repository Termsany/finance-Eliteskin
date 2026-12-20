import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { dealError, patchDeal, priceItems, saveDeal, type DealInput } from "@/lib/deals-data";

type Ctx = { params: Promise<{ id: string }> };

/** Replace the whole agreement (same body as POST). */
export async function PUT(req: Request, { params }: Ctx) {
  if (!(await getCurrentUser())) return forbidden();
  const id = Number((await params).id);
  const b = await priceItems(await req.json().catch(() => null) as DealInput | null);
  const err = dealError(b);
  if (err) return NextResponse.json({ error: err }, { status: 400 });
  try { await saveDeal(b!, id); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
  return NextResponse.json({ ok: true });
}

/** Quick change: { status?, reward_paid? } */
export async function PATCH(req: Request, { params }: Ctx) {
  if (!(await getCurrentUser())) return forbidden();
  const id = Number((await params).id);
  const b = await req.json().catch(() => ({})) as { status?: string; reward_paid?: boolean };
  try { await patchDeal(id, b); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  if (!(await getCurrentUser())) return forbidden();
  await query("DELETE FROM clinic_deals WHERE id=$1", [Number((await params).id)]);
  return NextResponse.json({ ok: true });
}
