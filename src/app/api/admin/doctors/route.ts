import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
const guard = async () => { const u = await getCurrentUser(); return !u || u.role !== "admin"; };
import { crmConfigured, crmGet } from "@/lib/samples-data";

/** Doctor search in «الميدان» (?q=) for promotion attendees. */
export async function GET(req: Request) {
  if (await guard()) return forbid();
  if (!crmConfigured()) return NextResponse.json({ doctors: [], error: "الربط مع «الميدان» غير مُعد." });
  const q = (new URL(req.url).searchParams.get("q") || "").trim().slice(0, 60);
  if (q.length < 2) return NextResponse.json({ doctors: [] });
  try { return NextResponse.json(await crmGet(`/api/shared/doctors?q=${encodeURIComponent(q)}`)); }
  catch (e) { return NextResponse.json({ doctors: [], error: e instanceof Error ? e.message : "تعذر الاتصال بـ«الميدان»" }); }
}
