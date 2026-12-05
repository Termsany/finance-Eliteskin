import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { getCompany, saveCompany } from "@/lib/statement-data";


/** The company's details printed on customer documents (name, VAT number, bank account…). */
export async function GET() { return (await getCurrentUser()) ? NextResponse.json(await getCompany()) : forbidden(); }
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  const vat = String(b.vat ?? "").trim();
  if (vat && !/^\d{15}$/.test(vat)) return NextResponse.json({ error: "يجب أن يتكون الرقم الضريبي من 15 رقمًا" }, { status: 400 });
  return NextResponse.json(await saveCompany(b));
}
