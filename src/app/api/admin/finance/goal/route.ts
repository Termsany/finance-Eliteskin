import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { loadInput, riyadhToday } from "@/lib/finance";
import { loadGoal, saveGoal } from "@/lib/goal-data";

const MONTH = /^20\d\d-\d\d$/;

/** The year's profit goal: proposal, seasons, saved plan and progress. `?from=YYYY-MM` picks the year by its first month. */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const from = new URL(req.url).searchParams.get("from");
  try {
    const today = riyadhToday();
    return NextResponse.json(await loadGoal(await loadInput(today), today, from && MONTH.test(from) ? from : null));
  } catch (e) {
    console.error("goal GET", e);
    return NextResponse.json({ error: "تعذر تحميل هدف السنة" }, { status: 500 });
  }
}

/** { from, total (riyals, or null to remove), lift?: { ramadan, adha, yearend } as fractions (0.3 = +30%) } */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { from?: unknown; total?: unknown; lift?: Record<string, unknown> } | null;
  if (!b || typeof b.from !== "string" || !MONTH.test(b.from)) return NextResponse.json({ error: "سنة غير صحيحة" }, { status: 400 });
  const total = b.total === null ? null : Number(b.total);
  if (total !== null && !(Number.isFinite(total) && total >= 0 && total < 1e10)) return NextResponse.json({ error: "أدخل هدفاً صحيحاً بالريال" }, { status: 400 });
  const lift: Record<string, number> = {};
  for (const [k, v] of Object.entries(b.lift || {})) { const n = Number(v); if (!Number.isFinite(n) || n < -0.5 || n > 2) return NextResponse.json({ error: "نسبة الموسم بين −50% و+200%" }, { status: 400 }); lift[k] = n; }
  const today = riyadhToday();
  await saveGoal(await loadInput(today), today, b.from, total === null ? null : Math.round(total), lift);
  return NextResponse.json({ ok: true });
}
