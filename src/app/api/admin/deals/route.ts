import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { dealChoices, dealError, priceItems, loadDeals, saveDeal, type DealInput } from "@/lib/deals-data";


/** Clinic agreements with their month-by-month follow-up; ?choices=1 adds the customers and products to pick from. */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const withChoices = new URL(req.url).searchParams.get("choices") === "1";
  return NextResponse.json({ rows: await loadDeals(), ...(withChoices ? await dealChoices() : {}) });
}

/** New agreement: { title, client_ids, start_date, months, incentive_*, reward_*, sales_target?, notes?, items: [{ product_id, total_qty, plan? }] } */
export async function POST(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await priceItems(await req.json().catch(() => null) as DealInput | null);
  const err = dealError(b);
  if (err) return NextResponse.json({ error: err }, { status: 400 });
  return NextResponse.json({ id: await saveDeal(b!) });
}
