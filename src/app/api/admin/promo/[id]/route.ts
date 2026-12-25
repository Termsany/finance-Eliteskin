import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { recordId } from "@/lib/request-ids";


export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser(); if (!u) return forbidden();
  const id = recordId((await params).id);
  if (!id) return NextResponse.json({ error: "معرف غير صحيح" }, { status: 400 });
  await query("DELETE FROM promo_expenses WHERE id=$1", [id]);
  return NextResponse.json({ ok: true });
}
