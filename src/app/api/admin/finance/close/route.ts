import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { loadInput, riyadhToday } from "@/lib/finance";
import { drift, loadLedger, monthFigures, type MonthFigures } from "@/lib/ledger-data";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
type Row = { month: string; figures: MonthFigures; closed_at: string; closed_by: string };

/** Closed months, each with the figures that moved in Daftra since it was closed. */
export async function GET() {
  if (!(await getCurrentUser())) return forbidden();
  try {
    const rows = (await query<Row>("SELECT month, figures, closed_at::text, closed_by FROM closed_months ORDER BY month DESC")).rows;
    if (!rows.length) return NextResponse.json({ months: [] });
    const today = riyadhToday();
    const [inp, L] = await Promise.all([loadInput(today), loadLedger(today)]);
    return NextResponse.json({ months: rows.map(r => ({ ...r, changes: drift(r.figures, monthFigures(inp, L, r.month)) })) });
  } catch (e) {
    console.error("close GET", e);
    return NextResponse.json({ error: "تعذر تحميل الأشهر المقفلة" }, { status: 500 });
  }
}

/** Close a month ({ month: "YYYY-MM" }) — or close it again to accept the current figures. Only a month that has ended. */
export async function POST(req: Request) {
  const u = await getCurrentUser(); if (!u) return forbidden();
  const b = await req.json().catch(() => null) as { month?: unknown } | null;
  const m = String(b?.month ?? "");
  const today = riyadhToday();
  if (!MONTH.test(m) || m >= today.slice(0, 7)) return NextResponse.json({ error: "يُقفل الشهر بعد انتهائه فقط" }, { status: 400 });
  try {
    const [inp, L] = await Promise.all([loadInput(today), loadLedger(today)]);
    const figures = monthFigures(inp, L, m);
    await query("INSERT INTO closed_months(month, figures, closed_by) VALUES($1,$2,$3) ON CONFLICT(month) DO UPDATE SET figures=$2, closed_at=now(), closed_by=$3", [m, JSON.stringify(figures), u.name]);
    await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'month_close','closed_months',$2,$3)", [u.id, m, JSON.stringify(figures)]).catch(e => console.error("audit log", e));
    return NextResponse.json({ ok: true, figures });
  } catch (e) {
    console.error("close POST", e);
    return NextResponse.json({ error: "تعذر إقفال الشهر" }, { status: 500 });
  }
}

/** Reopen a month ({ month }). */
export async function DELETE(req: Request) {
  const u = await getCurrentUser(); if (!u) return forbidden();
  const b = await req.json().catch(() => null) as { month?: unknown } | null;
  const m = String(b?.month ?? "");
  if (!MONTH.test(m)) return NextResponse.json({ error: "شهر غير صحيح" }, { status: 400 });
  await query("DELETE FROM closed_months WHERE month=$1", [m]);
  await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id) VALUES($1,'month_reopen','closed_months',$2)", [u.id, m]).catch(e => console.error("audit log", e));
  return NextResponse.json({ ok: true });
}
