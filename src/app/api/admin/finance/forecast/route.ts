import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { parseAmount } from "@/lib/amount";
import { updateJsonSetting } from "@/lib/json-setting";
import { loadCashBasis } from "@/lib/cash-basis";
import type { Injection, Saved } from "@/lib/forecast";

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const isM = (m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
/** A riyal amount ≥ 0 read by the shared parser ("1,5" or text is refused, never read as 15 or 0), rounded to the riyal as saved. */
const money = (v: unknown, max = 1e10) => { const r = parseAmount(v, { max }); return r.ok && r.value !== null ? Math.round(r.value) : null; };
const blank = (v: unknown) => v === null || v === undefined || v === "";

/** Everything the cash forecast runs on (Daftra + the owner's saved forecast); the page runs the forecast itself so it reacts instantly. */
export async function GET() {
  if (!(await getCurrentUser())) return forbidden();
  try { return NextResponse.json(await loadCashBasis()); }
  catch (e) { console.error("forecast GET", e); return NextResponse.json({ error: "تعذر تحميل بيانات السيولة" }, { status: 500 }); }
}

/**
 * PUT — any of:
 *  forecast: { sales: {YYYY-MM: amount}, floor, injections, opex } (opex: the usual monthly expenses, null = Daftra's average; break-even uses it too)
 *  cash_balance (when Daftra sends no bank balance), collect_pct, vat_filing.
 */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) return bad("بيانات غير صحيحة");

  if (b.forecast) {
    const f = b.forecast as Record<string, unknown>;
    const incoming: Record<string, number> = {};
    for (const [m, v] of Object.entries((f.sales as Record<string, unknown>) || {})) {
      const n = money(v); if (!isM(m) || n === null) return bad("مبيعات الشهر غير صحيحة");
      incoming[m] = n;
    }
    const floor = blank(f.floor) ? null : money(f.floor), opex = blank(f.opex) ? null : money(f.opex);
    if (!blank(f.floor) && floor === null) return bad("الحد الآمن غير صحيح");
    if (!blank(f.opex) && opex === null) return bad("المصروفات المعتادة غير صحيحة");
    const injections: Injection[] = [];
    for (const x of (Array.isArray(f.injections) ? f.injections : []).slice(0, 12) as Array<Record<string, unknown>>) {
      const amount = money(x.amount), n = Math.round(Number(x.n) || 0), rate = Number(x.rate) || 0, grace = Math.round(Number(x.grace) || 0);
      if (!isM(x.month) || amount === null || (x.kind !== "capital" && x.kind !== "loan") || n < 0 || n > 120 || rate < 0 || rate > 60 || grace < 0 || grace > 24) return bad("بيانات الضخ غير صحيحة");
      const loan = x.kind === "loan";
      injections.push({ id: String(x.id || Math.random().toString(36).slice(2, 9)).slice(0, 20), month: x.month, amount, kind: x.kind, n: loan ? Math.max(1, n) : 0, rate: loan ? rate : 0, grace: loan ? grace : 0 });
    }
    // merged into the saved months under a lock, after a strict read: a failed read or corrupt JSON saves nothing
    try {
      await updateJsonSetting<Partial<Saved>>("cash_forecast", {}, prev => {
        const sales: Record<string, number> = { ...(prev.sales || {}), ...incoming };
        for (const m of Object.keys(sales).sort().slice(0, -24)) delete sales[m];   // two years at most
        return { sales, floor, injections, opex } satisfies Saved;
      });
    } catch (e) { console.error("forecast PUT", e); return NextResponse.json({ error: "تعذر حفظ التوقع؛ لم يُغيَّر شيء مما حُفظ. أعد المحاولة بعد قليل." }, { status: 500 }); }
  }
  if (b.cash_balance !== undefined) {
    if (blank(b.cash_balance)) await query("UPDATE fin_settings SET cash_balance=NULL, cash_as_of=NULL, updated_at=now() WHERE id=1");
    else {
      const r = parseAmount(b.cash_balance, { label: "رصيد البنك", allowNegative: true });
      if (!r.ok) return bad(r.error);
      const v = r.value;
      await query("UPDATE fin_settings SET cash_balance=$1, cash_as_of=(now() AT TIME ZONE 'Asia/Riyadh')::date, updated_at=now() WHERE id=1", [v]);
    }
  }
  if (b.collect_pct !== undefined) {
    const v = Math.round(Number(b.collect_pct));
    if (!(v >= 10 && v <= 100)) return bad("نسبة التحصيل بين 10 و100");
    await query("UPDATE fin_settings SET cash_collect_pct=$1, updated_at=now() WHERE id=1", [v]);
  }
  if (b.vat_filing !== undefined) {
    if (b.vat_filing !== "monthly" && b.vat_filing !== "quarterly") return bad("دورية الإقرار غير صحيحة");
    await query("UPDATE fin_settings SET vat_filing=$1, updated_at=now() WHERE id=1", [b.vat_filing]);
  }
  return NextResponse.json({ ok: true });
}
