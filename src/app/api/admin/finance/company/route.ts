import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { getCompany, saveCompany } from "@/lib/statement-data";

const admin = async () => { const u = await getCurrentUser(); return u && u.role === "admin" && !u.manager ? u : null; };
const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });

/** The company's details printed on customer documents (name, VAT number, bank account…). */
export async function GET() { return (await admin()) ? NextResponse.json(await getCompany()) : forbid(); }
export async function PUT(req: Request) {
  if (!(await admin())) return forbid();
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  const vat = String(b.vat ?? "").trim();
  if (vat && !/^\d{15}$/.test(vat)) return NextResponse.json({ error: "يجب أن يتكون الرقم الضريبي من 15 رقمًا" }, { status: 400 });
  return NextResponse.json(await saveCompany(b));
}
