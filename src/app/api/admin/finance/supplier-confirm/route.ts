import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { getSetting, setSetting } from "@/lib/settings";

type Conf = { balance: number; date: string; at: string };
const KEY = "supplier_confirm";
const read = async (): Promise<Record<string, Conf>> => { try { return JSON.parse((await getSetting(KEY)) || "{}"); } catch { return {}; } };

/** The balance a supplier confirmed on their own statement (GET ?name=…). */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const name = (new URL(req.url).searchParams.get("name") || "").trim();
  return NextResponse.json({ confirm: (await read())[name] ?? null });
}

/** Keep the supplier's confirmed balance ({ name, balance, date }); balance null removes it. */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { name?: unknown; balance?: unknown; date?: unknown } | null;
  const name = String(b?.name || "").trim().slice(0, 300), date = String(b?.date || "");
  if (!name) return NextResponse.json({ error: "اختر المورد" }, { status: 400 });
  const all = await read();
  if (b?.balance === null) delete all[name];
  else {
    const bal = Number(b?.balance);
    if (!Number.isFinite(bal) || !/^20\d\d-\d\d-\d\d$/.test(date)) return NextResponse.json({ error: "أدخل الرصيد والتاريخ" }, { status: 400 });
    all[name] = { balance: Math.round(bal * 100) / 100, date, at: new Date().toISOString() };
  }
  await setSetting(KEY, JSON.stringify(all));
  return NextResponse.json({ ok: true, confirm: all[name] ?? null });
}
