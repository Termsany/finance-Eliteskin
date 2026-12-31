import { NextResponse } from "next/server";
import { recordId } from "@/lib/request-ids";
import { forbidden, getCurrentUser } from "@/lib/session";
import { crmConfigured } from "@/lib/samples-data";
import { PayrollError, addLine, approveMonth, deleteLine, isMonth, monthView, openMonth, pullFromCrm, reopenMonth, saveStaff } from "@/lib/payroll-data";

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** A month's salary slips (?month=YYYY-MM): the staff, each slip with its lines and totals, and the month's state. */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const month = new URL(req.url).searchParams.get("month");
  if (!isMonth(month)) return bad("شهر غير صحيح");
  return NextResponse.json({ ...(await monthView(month)), crm: crmConfigured() }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * One change, named by `action`: "open" (open the month or bring its draft up to date), "line" (add a line),
 * "line_delete", "pull" (copy from «الميدان»), "approve" (`force`: despite what it asked), "reopen", "staff" (add or edit an employee).
 * Answers with the month as it stands after the change.
 */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) return bad("طلب غير صحيح");
  const month = b.month;
  if (!isMonth(month)) return bad("شهر غير صحيح");
  try {
    let extra: Record<string, unknown> = {};
    if (b.action === "open") await openMonth(month);
    else if (b.action === "line") { const id = recordId(b.staff_id); if (id === null) return bad("موظف غير صحيح"); await addLine(month, id, b); }
    else if (b.action === "line_delete") { const id = recordId(b.id); if (id === null) return bad("بند غير صحيح"); await deleteLine(id); }
    else if (b.action === "pull") {
      if (!crmConfigured()) return bad("الربط مع «الميدان» غير مُعد على الخادم (CRM_BASE_URL و SHARED_API_KEY).", 503);
      extra = { pull: await pullFromCrm(month) };
    }
    else if (b.action === "approve") await approveMonth(month, { force: b.force === true });
    else if (b.action === "reopen") await reopenMonth(month);
    else if (b.action === "staff") await saveStaff(b);
    else return bad("إجراء غير معروف");
    return NextResponse.json({ ...(await monthView(month)), crm: crmConfigured(), ...extra });
  } catch (e) {
    if (e instanceof PayrollError) return NextResponse.json({ error: e.message, confirm: e.confirm }, { status: e.status });
    console.error("payroll", e);
    return bad(b.action === "pull" ? `تعذر السحب من «الميدان»: ${(e as Error).message}` : "تعذر الحفظ", b.action === "pull" ? 502 : 500);
  }
}
