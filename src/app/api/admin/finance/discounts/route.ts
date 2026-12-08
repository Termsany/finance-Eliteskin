import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { loadDiscounts } from "@/lib/discounts-data";

const DAY = /^20\d\d-\d\d-\d\d$/;

/** «أين تذهب الخصومات» for ?from=&to= (read-only). */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const sp = new URL(req.url).searchParams, from = sp.get("from") || "", to = sp.get("to") || "";
  if (!DAY.test(from) || !DAY.test(to) || from > to) return NextResponse.json({ error: "فترة غير صحيحة" }, { status: 400 });
  try { return NextResponse.json(await loadDiscounts(from, to)); }
  catch (e) { console.error("discounts:", e); return NextResponse.json({ error: "تعذر تحميل الخصومات" }, { status: 500 }); }
}
