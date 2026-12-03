import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { editBudget, ensureBudgets, loadBudgets, resetProductPct, FREEZE_DAY } from "@/lib/budgets";
import { riyadhToday } from "@/lib/riyadh-day";

const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
const guard = async () => { const u = await getCurrentUser(); return !u || u.role !== "admin"; };
const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
const monthOf = (v: unknown) => typeof v === "string" && MONTH.test(v) ? v : riyadhToday().slice(0, 7);

/** The month's sample and promotion budgets per product (?month=YYYY-MM). */
export async function GET(req: Request) {
  if (await guard()) return forbid();
  const month = monthOf(new URL(req.url).searchParams.get("month"));
  return NextResponse.json({ month, freeze_day: FREEZE_DAY, rows: await loadBudgets(month) });
}

/** Recompute the month's figures from the previous month's sales now: { month } (manual figures are kept). */
export async function POST(req: Request) {
  if (await guard()) return forbid();
  const b = await req.json().catch(() => ({})) as { month?: string };
  await ensureBudgets(monthOf(b.month), true);
  return NextResponse.json({ ok: true });
}

/**
 * Edit one product's month: { month, product_id, sample_pct?, promo_pct?, as_default?, sample_override?, promo_override?, note? }
 * or { product_id, reset_pct: true } to return the product to the general percentages for coming months.
 */
export async function PUT(req: Request) {
  if (await guard()) return forbid();
  const b = await req.json().catch(() => null) as { month?: string; product_id?: number; reset_pct?: boolean; sample_pct?: number | null; promo_pct?: number | null;
    as_default?: boolean; sample_override?: number | null; promo_override?: number | null; note?: string } | null;
  if (!b?.product_id) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  if (b.reset_pct) { await resetProductPct(Number(b.product_id)); return NextResponse.json({ ok: true }); }
  try {
    await editBudget(monthOf(b.month), Number(b.product_id), b);
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "تعذر الحفظ." }, { status: 400 }); }
  return NextResponse.json({ ok: true });
}
