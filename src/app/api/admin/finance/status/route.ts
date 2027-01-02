import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { checkPlan } from "@/lib/status-core";
import { currentYear, loadStatus, saveStatusPlan } from "@/lib/status-data";

/** «Status»: the year and the month against their targets. */
export async function GET() {
  if (!(await getCurrentUser())) return forbidden();
  try { return NextResponse.json(await loadStatus()); }
  catch (e) { console.error("status GET", e); return NextResponse.json({ error: "تعذر تحميل Status" }, { status: 500 }); }
}

/** { first: "YYYY-MM", plan } saves this fiscal year's targets, all valid or nothing. */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { first?: unknown; plan?: unknown } | null, c = checkPlan(b?.plan);
  if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 });
  try {
    if (b?.first !== await currentYear()) return NextResponse.json({ error: "بدأت سنة مالية جديدة. حدّث الصفحة ثم اكتب أهدافها." }, { status: 409 });
    await saveStatusPlan(b.first as string, c.plan); return NextResponse.json({ ok: true });
  } catch (e) { console.error("status PUT", e); return NextResponse.json({ error: "تعذر حفظ الأهداف؛ لم يُغيَّر شيء مما حُفظ." }, { status: 500 }); }
}
