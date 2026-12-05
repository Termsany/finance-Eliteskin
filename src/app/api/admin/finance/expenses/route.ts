import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { isCat } from "@/lib/expenses";
import { loadExpenses, setBudget, setCategory, setSpread } from "@/lib/expenses-data";


/** GET — every Daftra expense since the books start, classified, with net sales by month (the page analyses them). */
export async function GET() {
  if (!(await getCurrentUser())) return forbidden();
  try { return NextResponse.json(await loadExpenses()); }
  catch (e) { console.error("expenses GET", e); return NextResponse.json({ error: "تعذر تحميل المصروفات" }, { status: 500 }); }
}

/** PUT { account_id, category | null } — the heading an account is shown under (in this app only, not in Daftra). */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { account_id?: unknown; category?: unknown; entry_id?: unknown; months?: unknown; budget?: unknown } | null;
  // { entry_id, months } — spread a prepaid expense over months (1 = back to the month paid)
  if (b?.entry_id !== undefined) {
    const e = Number(b.entry_id), m = Number(b.months);
    if (!Number.isSafeInteger(e) || e <= 0 || !Number.isFinite(m) || m < 1 || m > 60) return NextResponse.json({ error: "عدد أشهر غير صحيح" }, { status: 400 });
    await setSpread(e, m); return NextResponse.json({ ok: true });
  }
  // { budget: { heading: monthly riyals } }
  if (b?.budget !== undefined) {
    if (!b.budget || typeof b.budget !== "object") return NextResponse.json({ error: "موازنة غير صحيحة" }, { status: 400 });
    await setBudget(b.budget as Record<string, number>); return NextResponse.json({ ok: true });
  }
  const id = Number(b?.account_id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "حساب غير صحيح" }, { status: 400 });
  if (b?.category !== null && !isCat(b?.category)) return NextResponse.json({ error: "بند غير صحيح" }, { status: 400 });
  await setCategory(id, b!.category === null ? null : b!.category as Parameters<typeof setCategory>[1]);
  return NextResponse.json({ ok: true });
}
