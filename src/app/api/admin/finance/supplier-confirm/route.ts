import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { isDay, parseAmount } from "@/lib/amount";
import { readJsonSetting, updateJsonSetting } from "@/lib/json-setting";

type Conf = { balance: number; date: string; at: string };
const KEY = "supplier_confirm";
const READ_FAIL = "تعذرت قراءة التأكيدات المحفوظة؛ لم يُغيَّر شيء. أعد المحاولة بعد قليل.";
const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const nameOf = (v: unknown) => String(v ?? "").trim().slice(0, 300);

/** The balance a supplier confirmed on their own statement (GET ?name=…). */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const name = nameOf(new URL(req.url).searchParams.get("name"));
  try { return NextResponse.json({ confirm: (await readJsonSetting<Record<string, Conf>>(KEY, {}))[name] ?? null }); }
  catch (e) { console.error("supplier-confirm GET", e); return NextResponse.json({ error: READ_FAIL }, { status: 500 }); }
}

/**
 * Keep the supplier's confirmed balance ({ name, balance, date }). Saving only: a missing, blank, null or unreadable balance is
 * refused and the saved confirmation stays as it was (an old page sent null — what NaN becomes in JSON — to delete). Use DELETE to remove.
 */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { name?: unknown; balance?: unknown; date?: unknown } | null;
  const name = nameOf(b?.name);
  if (!name) return bad("اختر المورد.");
  if (b?.balance === null || b?.balance === undefined) return bad("أدخل الرصيد حسب كشف المورد. لحذف التأكيد استخدم زر «احذف».");
  const bal = parseAmount(b.balance, { label: "الرصيد حسب كشف المورد", allowNegative: true });
  if (!bal.ok) return bad(bal.error);
  if (!isDay(b.date)) return bad("أدخل تاريخ الكشف بصيغة صحيحة.");
  const conf: Conf = { balance: Math.round(bal.value! * 100) / 100, date: b.date, at: new Date().toISOString() };
  try {
    await updateJsonSetting<Record<string, Conf>>(KEY, {}, all => ({ ...all, [name]: conf }));
    return NextResponse.json({ ok: true, confirm: conf });
  } catch (e) { console.error("supplier-confirm PUT", e); return NextResponse.json({ error: READ_FAIL }, { status: 500 }); }
}

/** ?name=… removes that supplier's confirmation (the page asks first). */
export async function DELETE(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const name = nameOf(new URL(req.url).searchParams.get("name"));
  if (!name) return bad("اختر المورد.");
  try {
    await updateJsonSetting<Record<string, Conf>>(KEY, {}, all => { const next = { ...all }; delete next[name]; return next; });
    return NextResponse.json({ ok: true, confirm: null });
  } catch (e) { console.error("supplier-confirm DELETE", e); return NextResponse.json({ error: READ_FAIL }, { status: 500 }); }
}
