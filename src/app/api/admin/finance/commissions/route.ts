import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { loadInput, riyadhToday } from "@/lib/finance";
import { loadCommissions, refreshRates, saveCommSettings } from "@/lib/commission-data";

/** The reps' commissions for a fiscal year (`?from=YYYY-MM`, its first month): targets from «الميدان», sales from Daftra, the owner's tiers. */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const from = new URL(req.url).searchParams.get("from");
  try { return NextResponse.json(await loadCommissions(await loadInput(riyadhToday()), from && /^20\d\d-\d\d$/.test(from) ? from : null)); }
  catch (e) { console.error("commissions GET", e); return NextResponse.json({ error: "تعذر تحميل العمولات" }, { status: 500 }); }
}

/** { tiers: [{ from, rate }], reps: { name: tiers }, basis: invoiced | collected, period: month | quarter } */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  const s = await saveCommSettings(b);
  // pricing reads each product's rate: recompute it with the new tiers now
  await refreshRates(await loadInput(riyadhToday())).catch(e => console.error("commission rates", e));
  return NextResponse.json({ ok: true, settings: s });
}
