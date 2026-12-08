import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { riyadhToday } from "@/lib/finance";
import { cleanPromise } from "@/lib/promises";
import { addPromise, deletePromise } from "@/lib/promises-data";

/** POST { key, party, party_id, amount, date, note } — a customer's promise to pay. */
export async function POST(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const p = cleanPromise(await req.json().catch(() => null), riyadhToday());
  if (!p) return NextResponse.json({ error: "أدخل مبلغاً صحيحاً وتاريخاً من اليوم فصاعداً" }, { status: 400 });
  return NextResponse.json({ ok: true, promise: await addPromise(p, riyadhToday()) });
}

/** DELETE ?id= — removes a promise recorded by mistake. */
export async function DELETE(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!id || !(await deletePromise(id))) return NextResponse.json({ error: "الوعد غير موجود" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
