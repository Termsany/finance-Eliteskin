import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { loadToday, setHidden } from "@/lib/today-data";

const admin = async () => { const u = await getCurrentUser(); return !!u && u.role === "admin" && !u.manager; };

/** The daily summary («الملخص»): the same picture the morning report sends. */
export async function GET() {
  if (!(await admin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try { return NextResponse.json(await loadToday()); }
  catch (e) { console.error("today GET error:", e); return NextResponse.json({ error: "تعذر تحميل الملخص" }, { status: 500 }); }
}

/** Put one action of today's list aside («غداً» until tomorrow, «تم» for a week), or bring them back. */
export async function PUT(req: Request) {
  if (!(await admin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const b = await req.json().catch(() => null) as { id?: unknown; mode?: unknown } | null;
  const mode = b?.mode === "snooze" || b?.mode === "done" || b?.mode === "restore" ? b.mode : null;
  const id = typeof b?.id === "string" && b.id.length <= 200 ? b.id : null;
  if (!mode || (!id && mode !== "restore")) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  await setHidden(id, mode);
  return NextResponse.json(await loadToday());
}
