import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { dealChoices, dealError, loadDeals, saveDeal, type DealInput } from "@/lib/deals-data";

const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
const guard = async () => { const u = await getCurrentUser(); return !u || u.role !== "admin"; };

/** Clinic agreements with their month-by-month follow-up; ?choices=1 adds the customers and products to pick from. */
export async function GET(req: Request) {
  if (await guard()) return forbid();
  const withChoices = new URL(req.url).searchParams.get("choices") === "1";
  return NextResponse.json({ rows: await loadDeals(), ...(withChoices ? await dealChoices() : {}) });
}

/** New agreement: { title, client_ids, start_date, months, incentive_*, reward_*, sales_target?, notes?, items: [{ product_id, total_qty, plan? }] } */
export async function POST(req: Request) {
  if (await guard()) return forbid();
  const b = await req.json().catch(() => null) as DealInput | null;
  const err = dealError(b);
  if (err) return NextResponse.json({ error: err }, { status: 400 });
  return NextResponse.json({ id: await saveDeal(b!) });
}
