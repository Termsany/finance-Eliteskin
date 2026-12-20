import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { loadInput, riyadhToday } from "@/lib/finance";
import { loadGoal, removeGoal, saveGoal } from "@/lib/goal-data";
import { parseAmount } from "@/lib/amount";
import { SEASONS, type Lift, type Season } from "@/lib/goal";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const SAVE_FAIL = "تعذر حفظ الهدف؛ لم يُغيَّر شيء مما حُفظ. أعد المحاولة بعد قليل.";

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

/**
 * { from, total (riyals), lift?: { ramadan, adha, yearend } as fractions (0.3 = +30%) } saves the year's goal. Saving only: a missing,
 * null, blank or unreadable total — or season ratio — is refused and nothing saved changes. DELETE ?from= removes the goal.
 */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { from?: unknown; total?: unknown; lift?: unknown } | null;
  if (!b || typeof b.from !== "string" || !MONTH.test(b.from)) return bad("سنة غير صحيحة.");
  if (b.total === null || b.total === undefined) return bad("أدخل هدف الربح. لحذف الهدف استخدم زر «احذف الهدف».");
  const total = parseAmount(b.total, { label: "هدف صافي الربح", max: 1e10 });
  if (!total.ok) return bad(total.error);
  if (b.lift !== undefined && (b.lift === null || typeof b.lift !== "object" || Array.isArray(b.lift))) return bad("نسب المواسم غير صحيحة.");
  const lift: Partial<Lift> = {};
  for (const [k, v] of Object.entries((b.lift || {}) as Record<string, unknown>)) {
    if (!(k in SEASONS)) return bad("موسم غير معروف.");
    // pages send percent ÷ 100, which can carry float noise (1.1 / 100 = 0.011000000000000001)
    const n = parseAmount(typeof v === "number" && Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : v, { label: `زيادة ${SEASONS[k as Season]}`, allowNegative: true, min: -0.5, max: 2, decimals: 6 });
    if (!n.ok) return bad(`${n.error} (النسبة بين −50% و+200%)`);
    lift[k as Season] = n.value!;
  }
  try {
    const today = riyadhToday(), inp = await loadInput(today), d = await loadGoal(inp, today, b.from);
    await saveGoal(b.from, Math.round(total.value!), lift, d, today);
    return NextResponse.json({ ok: true });
  } catch (e) { console.error("goal PUT", e); return NextResponse.json({ error: SAVE_FAIL }, { status: 500 }); }
}

/** ?from=YYYY-MM removes that year's goal; the season ratios stay as they are. */
export async function DELETE(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const from = new URL(req.url).searchParams.get("from");
  if (!from || !MONTH.test(from)) return bad("سنة غير صحيحة.");
  try { await removeGoal(from); return NextResponse.json({ ok: true }); }
  catch (e) { console.error("goal DELETE", e); return NextResponse.json({ error: SAVE_FAIL }, { status: 500 }); }
}
