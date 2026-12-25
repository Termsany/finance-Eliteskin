import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { type PromoType } from "@/lib/samples";
import { productBudget } from "@/lib/budgets";
import { recordId } from "@/lib/request-ids";
import { isDay } from "@/lib/amount";
import { riyadhToday } from "@/lib/riyadh-day";

const TYPES: PromoType[] = ["pms", "lunch", "rtd", "other"];
/** A doctor picked from «الميدان»: client_id is the Daftra customer of their clinic, used to measure the return. */
type Attendee = { id: string; name: string; clinic: string; client_id: number | null };

export async function GET(req: Request) {
  const u = await getCurrentUser(); if (!u) return forbidden();
  const url = new URL(req.url);
  const month = url.searchParams.get("month") || riyadhToday().slice(0, 7);
  const repId = url.searchParams.get("rep_id");
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month) || (repId && !recordId(repId))) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  const where = repId ? "AND pe.rep_id=$2" : "";
  const vals: unknown[] = [month];
  if (repId) vals.push(Number(repId));
  const rows = (await query<{ id: number; rep_id: number; rep_name: string; month: string; expense_date: string; promo_type: PromoType; other_desc: string; amount: string; place: string; doctors: string; attendees: number; notes: string; over_budget: boolean; override_reason: string | null; product_id: string | null; product_name: string | null; attendees_json: Attendee[] }>(
    `SELECT pe.id, pe.rep_id, r.name as rep_name, pe.month, pe.expense_date::text, pe.promo_type, pe.other_desc, pe.amount::text, pe.place, pe.doctors, pe.attendees, pe.notes, pe.over_budget, pe.override_reason, pe.product_id, p.name product_name, pe.attendees_json
     FROM promo_expenses pe JOIN reps r ON r.id = pe.rep_id LEFT JOIN daftra_products p ON p.id = pe.product_id WHERE pe.month=$1 ${where} ORDER BY pe.expense_date DESC`, vals)).rows
    .map(r => ({ ...r, product_id: r.product_id ? Number(r.product_id) : null, amount: Number(r.amount), doctors: JSON.parse(r.doctors || "[]") as string[] }));
  return NextResponse.json({ month, expenses: rows });
}

export async function POST(req: Request) {
  const u = await getCurrentUser(); if (!u) return forbidden();
  const b = await req.json().catch(() => null) as { rep_id?: number; expense_date?: string; promo_type?: string; other_desc?: string; amount?: number; place?: string; doctors?: string[]; attendees?: number; product_id?: number | null; attendee_list?: Attendee[]; notes?: string; override_reason?: string } | null;
  if (!b?.rep_id || !b.expense_date || !b.promo_type || !b.amount || b.amount <= 0) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  // the budget check below compares the amount, so it must be a real number (a text amount would slip through it)
  if (typeof b.amount !== "number" || !Number.isFinite(b.amount) || b.amount > 1e9 || !recordId(b.rep_id) || !isDay(String(b.expense_date)) || (b.product_id && !recordId(b.product_id))) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  if (!TYPES.includes(b.promo_type as PromoType)) return NextResponse.json({ error: "نوع غير صحيح" }, { status: 400 });
  if (b.promo_type === "other" && !b.other_desc?.trim()) return NextResponse.json({ error: "يُرجى كتابة وصف النوع." }, { status: 400 });

  const month = b.expense_date.slice(0, 7);
  const rep = (await query<{ product_id: string | null }>("SELECT product_id FROM reps WHERE id=$1", [b.rep_id])).rows[0];
  if (!rep) return NextResponse.json({ error: "المندوب غير موجود" }, { status: 400 });
  const productId = b.product_id ? Number(b.product_id) : rep.product_id ? Number(rep.product_id) : null;
  // the month's promotion budget is the product's; spend not tied to a product has no budget to check
  const budget = productId ? await productBudget(productId, month) : null;
  const limit = budget?.promo_budget ?? 0, usedAmount = budget?.promo_used ?? 0;
  const overBudget = productId != null && b.amount > limit - usedAmount;
  if (overBudget && !b.override_reason?.trim()) {
    return NextResponse.json({ error: "المبلغ يتجاوز ميزانية الدعاية للصنف، يُرجى كتابة سبب التجاوز.", over_budget: true, budget: limit, used: usedAmount, requested: b.amount }, { status: 400 });
  }

  const list = (Array.isArray(b.attendee_list) ? b.attendee_list : []).slice(0, 50).map(a => ({
    id: String(a.id || "").slice(0, 64), name: String(a.name || "").trim().slice(0, 120), clinic: String(a.clinic || "").trim().slice(0, 160),
    client_id: Number.isFinite(Number(a.client_id)) && a.client_id ? Number(a.client_id) : null })).filter(a => a.name);
  const names = [...list.map(a => a.name), ...(b.doctors || []).map(d => String(d).trim())].filter(Boolean);
  const doctors = JSON.stringify([...new Set(names)].slice(0, 50));
  const attendees = Math.max(Number(b.attendees) || 0, list.length);
  const r = await query<{ id: number }>(
    `INSERT INTO promo_expenses(rep_id, month, expense_date, promo_type, other_desc, amount, place, doctors, attendees, notes, over_budget, override_reason, product_id, attendees_json)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,
            $13, $14::jsonb) RETURNING id`,
    [b.rep_id, month, b.expense_date, b.promo_type, (b.other_desc || "").trim().slice(0, 200), Math.round(b.amount * 100) / 100, (b.place || "").trim().slice(0, 200), doctors, attendees, (b.notes || "").trim().slice(0, 500), overBudget, overBudget ? b.override_reason!.trim().slice(0, 500) : null, productId, JSON.stringify(list)]);
  return NextResponse.json({ id: r.rows[0].id, over_budget: overBudget });
}
