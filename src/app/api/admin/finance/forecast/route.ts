import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { getSetting, setSetting } from "@/lib/settings";
import { computeFinance, loadInput } from "@/lib/finance";
import { addMonths } from "@/lib/collections";
import { loadPlanInputs, readOpts } from "@/lib/cash-plan-data";
import type { Injection, Saved } from "@/lib/forecast";

const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
const isM = (m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
const money = (v: unknown, max = 1e10) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n) : null; };

async function readSaved(): Promise<Saved> {
  const raw = await getSetting("cash_forecast").catch(() => null);
  try { const j = raw ? JSON.parse(raw) : null; return { sales: j?.sales || {}, floor: j?.floor ?? null, injections: Array.isArray(j?.injections) ? j.injections : [] }; }
  catch { return { sales: {}, floor: null, injections: [] }; }
}

/** The live cash inputs from Daftra, the owner's saved forecast, and the actual net sales of the last months (to prefill and to check the forecast). */
export async function GET() {
  if (!(await getCurrentUser())) return forbid();
  try {
    const inputs = await loadPlanInputs();
    const cur = inputs.today.slice(0, 7), from = `${addMonths(cur, -12)}-01`;
    const fin = computeFinance(await loadInput(inputs.today), from, inputs.today);
    const actual = Object.fromEntries((fin.monthly as Array<{ m: string; sales: number }>).map(m => [String(m.m), Math.round(m.sales)]));
    return NextResponse.json({ inputs, opts: readOpts(inputs, {}), saved: await readSaved(), actual, fixed_monthly: fin.fixed_monthly });
  } catch (e) { console.error("forecast GET", e); return NextResponse.json({ error: "تعذر تحميل بيانات التوقع" }, { status: 500 }); }
}

/** PUT { sales: {YYYY-MM: amount}, floor, injections } — saves the forecast. Past months are kept so the forecast can be compared with what was sold. */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbid();
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  const prev = await readSaved();
  const sales: Record<string, number> = { ...prev.sales };
  for (const [m, v] of Object.entries((b.sales as Record<string, unknown>) || {})) {
    const n = money(v); if (!isM(m) || n === null) return NextResponse.json({ error: "مبيعات الشهر غير صحيحة" }, { status: 400 });
    sales[m] = n;
  }
  for (const m of Object.keys(sales).sort().slice(0, -24)) delete sales[m];   // keep two years at most
  const floor = b.floor === null || b.floor === undefined || b.floor === "" ? null : money(b.floor);
  if (b.floor !== null && b.floor !== undefined && b.floor !== "" && floor === null) return NextResponse.json({ error: "الحد الآمن غير صحيح" }, { status: 400 });
  const injections: Injection[] = [];
  for (const x of (Array.isArray(b.injections) ? b.injections : []).slice(0, 12) as Array<Record<string, unknown>>) {
    const amount = money(x.amount), n = Math.round(Number(x.n) || 0), rate = Number(x.rate) || 0, grace = Math.round(Number(x.grace) || 0);
    if (!isM(x.month) || amount === null || (x.kind !== "capital" && x.kind !== "loan") || n < 0 || n > 120 || rate < 0 || rate > 60 || grace < 0 || grace > 24)
      return NextResponse.json({ error: "بيانات الضخ غير صحيحة" }, { status: 400 });
    injections.push({ id: String(x.id || Math.random().toString(36).slice(2, 9)).slice(0, 20), month: x.month, amount, kind: x.kind, n: x.kind === "loan" ? Math.max(1, n) : 0, rate: x.kind === "loan" ? rate : 0, grace: x.kind === "loan" ? grace : 0 });
  }
  const saved: Saved = { sales, floor, injections };
  await setSetting("cash_forecast", JSON.stringify(saved));
  return NextResponse.json({ ok: true, saved });
}
