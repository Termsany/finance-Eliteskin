import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { saveNote } from "@/lib/partners-report-data";

/** PUT { m: "YYYY-MM", text } — the owner's note printed in that month's partners' report ("" removes it). */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { m?: string; text?: string } | null;
  if (!b || !/^20\d\d-(0[1-9]|1[0-2])$/.test(String(b.m)) || typeof b.text !== "string") return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  await saveNote(b.m!, b.text);
  return NextResponse.json({ ok: true });
}
