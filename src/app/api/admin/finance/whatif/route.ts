import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { riyadhToday } from "@/lib/finance";
import { approveDecision, saveDecisions } from "@/lib/whatif-data";

/** PUT { decisions: [...] } saves the «ماذا لو» decisions (the page runs them; the forecast GET returns them). */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { decisions?: unknown } | null;
  if (!b || !Array.isArray(b.decisions)) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  return NextResponse.json({ ok: true, decisions: await saveDecisions(b.decisions) });
}

/** POST { id, gm (0–1), base: { YYYY-MM: sales } } approves a saved decision: its costs become expected expenses, its sales join the forecast. */
export async function POST(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { id?: unknown; gm?: unknown; base?: Record<string, unknown> } | null;
  const gm = Number(b?.gm);
  if (!b || typeof b.id !== "string" || !(gm > 0 && gm < 1)) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  const base = Object.fromEntries(Object.entries(b.base || {}).filter(([m, v]) => /^20\d\d-\d\d$/.test(m) && Number(v) >= 0).map(([m, v]) => [m, Number(v)]));
  try {
    const r = await approveDecision(b.id, riyadhToday(), gm, base);
    return "error" in r ? NextResponse.json(r, { status: 400 }) : NextResponse.json(r);
  } catch (e) { console.error("whatif approve", e); return NextResponse.json({ error: "تعذر اعتماد القرار" }, { status: 500 }); }
}
