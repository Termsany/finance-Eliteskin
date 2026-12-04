import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { isCat } from "@/lib/expenses";
import { loadExpenses, setCategory } from "@/lib/expenses-data";

const admin = async () => { const u = await getCurrentUser(); return u && u.role === "admin" ? u : null; };

/** GET — every Daftra expense since the books start, classified, with net sales by month (the page analyses them). */
export async function GET() {
  if (!await admin()) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try { return NextResponse.json(await loadExpenses()); }
  catch (e) { console.error("expenses GET", e); return NextResponse.json({ error: "تعذر تحميل المصروفات" }, { status: 500 }); }
}

/** PUT { account_id, category | null } — the heading an account is shown under (in this app only, not in Daftra). */
export async function PUT(req: Request) {
  if (!await admin()) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const b = await req.json().catch(() => null) as { account_id?: unknown; category?: unknown } | null;
  const id = Number(b?.account_id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "حساب غير صحيح" }, { status: 400 });
  if (b?.category !== null && !isCat(b?.category)) return NextResponse.json({ error: "بند غير صحيح" }, { status: 400 });
  await setCategory(id, b!.category === null ? null : b!.category as Parameters<typeof setCategory>[1]);
  return NextResponse.json({ ok: true });
}
