import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { BudgetInputError, loadOpexBudget, removeYear, saveYear, setLink } from "@/lib/opex-budget-data";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
const SAVE_FAIL = "تعذر حفظ الموازنة؛ لم يُغيَّر شيء مما حُفظ. أعد المحاولة بعد قليل.";
const failed = (where: string, e: unknown) => {
  if (e instanceof BudgetInputError) return NextResponse.json({ error: e.message }, { status: 400 });
  console.error(where, e); return NextResponse.json({ error: SAVE_FAIL }, { status: 500 });
};

/** The expense budget of the fiscal year starting `?from=YYYY-MM` (default: this year): saved plan, proposal, tracking, goal check. */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const from = new URL(req.url).searchParams.get("from");
  try { return NextResponse.json(await loadOpexBudget(from && MONTH.test(from) ? from : null)); }
  catch (e) { console.error("opex-budget GET", e); return NextResponse.json({ error: "تعذر تحميل الموازنة" }, { status: 500 }); }
}

/**
 * { from, months: { "YYYY-MM": { heading: riyals } } } approves the year — all twelve months, every amount valid, or nothing is
 * saved; { link: boolean } links it to the plans.
 */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { from?: unknown; months?: unknown; link?: unknown } | null;
  if (typeof b?.link === "boolean") { try { await setLink(b.link); return NextResponse.json({ ok: true }); } catch (e) { return failed("opex-budget link", e); } }
  if (!b || typeof b.from !== "string" || !MONTH.test(b.from)) return NextResponse.json({ error: "سنة غير صحيحة" }, { status: 400 });
  if (!b.months || typeof b.months !== "object") return NextResponse.json({ error: "موازنة غير صحيحة" }, { status: 400 });
  try { await saveYear(b.from, b.months); return NextResponse.json({ ok: true }); }
  catch (e) { return failed("opex-budget PUT", e); }
}

/** ?from=YYYY-MM removes that fiscal year's budget. */
export async function DELETE(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const from = new URL(req.url).searchParams.get("from");
  if (!from || !MONTH.test(from)) return NextResponse.json({ error: "سنة غير صحيحة" }, { status: 400 });
  try { await removeYear(from); return NextResponse.json({ ok: true }); }
  catch (e) { return failed("opex-budget DELETE", e); }
}
