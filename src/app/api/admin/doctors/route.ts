import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { crmConfigured, crmGet } from "@/lib/samples-data";

/** Doctor search in «الميدان» (?q=) for promotion attendees. */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  if (!crmConfigured()) return NextResponse.json({ doctors: [], error: "الربط مع «الميدان» غير مُعد." });
  const q = (new URL(req.url).searchParams.get("q") || "").trim().slice(0, 60);
  if (q.length < 2) return NextResponse.json({ doctors: [] });
  try { return NextResponse.json(await crmGet(`/api/shared/doctors?q=${encodeURIComponent(q)}`)); }
  catch (e) { console.error("doctors from al-midan:", (e as Error)?.name); return NextResponse.json({ doctors: [], error: "تعذر الاتصال بـ«الميدان»" }); }
}
