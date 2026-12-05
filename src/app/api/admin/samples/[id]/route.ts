import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";


export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser(); if (!u) return forbidden();
  const { id } = await params;
  await query("DELETE FROM sample_records WHERE id=$1", [Number(id)]);
  return NextResponse.json({ ok: true });
}
