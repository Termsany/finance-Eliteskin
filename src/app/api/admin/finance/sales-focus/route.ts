import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { loadSalesFocus } from "@/lib/sales-focus-data";

/** «أين نركّز البيع»: the last 12 months, read-only. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return forbidden();
  try {
    return NextResponse.json(await loadSalesFocus());
  } catch (e) {
    console.error("sales focus:", e);
    return NextResponse.json({ error: "تعذر تحميل توصيات البيع" }, { status: 500 });
  }
}
