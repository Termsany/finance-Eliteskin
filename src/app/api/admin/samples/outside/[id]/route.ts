import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
const guard = async () => { const u = await getCurrentUser(); return !u || u.role !== "admin"; };
import { query } from "@/lib/db";

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (await guard()) return forbid();
  const { id } = await params;
  await query("DELETE FROM sample_outside WHERE id=$1", [Number(id)]);
  return NextResponse.json({ ok: true });
}
