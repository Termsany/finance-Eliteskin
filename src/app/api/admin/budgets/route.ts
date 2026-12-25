import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { editBudget, ensureBudgets, loadBudgets, resetProductPct, FREEZE_DAY } from "@/lib/budgets";
import { recordId, safeError } from "@/lib/request-ids";
import { riyadhToday } from "@/lib/riyadh-day";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
const monthOf = (v: unknown) => typeof v === "string" && MONTH.test(v) ? v : riyadhToday().slice(0, 7);

/** The month's sample and promotion budgets per product (?month=YYYY-MM). */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const month = monthOf(new URL(req.url).searchParams.get("month"));
  return NextResponse.json({ month, freeze_day: FREEZE_DAY, rows: await loadBudgets(month) });
}

/** Recompute the month's figures from the previous month's sales now: { month } (manual figures are kept). */
export async function POST(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = (await req.json().catch(() => null) ?? {}) as { month?: string };
  await ensureBudgets(monthOf(b.month), true);
  return NextResponse.json({ ok: true });
}

/**
 * Edit one product's month: { month, product_id, sample_pct?, promo_pct?, as_default?, sample_override?, promo_override?, note? }
 * or { product_id, reset_pct: true } to return the product to the general percentages for coming months.
 */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { month?: string; product_id?: number; reset_pct?: boolean; sample_pct?: number | null; promo_pct?: number | null;
    as_default?: boolean; sample_override?: number | null; promo_override?: number | null; note?: string } | null;
  const pid = recordId(b?.product_id);
  if (!b || !pid) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  if (b.reset_pct) { await resetProductPct(pid); return NextResponse.json({ ok: true }); }
  try {
    await editBudget(monthOf(b.month), pid, b);
  } catch (e) { const x = safeError("budgets", e); return NextResponse.json({ error: x.error }, { status: x.status }); }
  return NextResponse.json({ ok: true });
}
