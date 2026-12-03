import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
const guard = async () => { const u = await getCurrentUser(); return !u || u.role !== "admin"; };
import { loadInsights, loadSampleInputs } from "@/lib/samples-data";
import { drill } from "@/lib/sample-insights";
import { riyadhToday } from "@/lib/riyadh-day";

/** Samples and promotion analysis for the 12 months ending ?month=YYYY-MM; with ?product=ID, where that product's samples went that month. */
export async function GET(req: Request) {
  if (await guard()) return forbid();
  const sp = new URL(req.url).searchParams;
  const month = sp.get("month") || riyadhToday().slice(0, 7);
  if (sp.get("product")) {
    const d = await loadSampleInputs(riyadhToday());
    return NextResponse.json({ rows: drill(d.samples, Number(sp.get("product")), month) });
  }
  return NextResponse.json(await loadInsights(month));
}
