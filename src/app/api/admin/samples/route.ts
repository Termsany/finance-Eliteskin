import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { repMonthSummary } from "@/lib/samples";
import { loadBudgets } from "@/lib/budgets";
import { riyadhToday } from "@/lib/riyadh-day";


/** List all reps with current month budget/usage, or a specific month via ?month=YYYY-MM */
export async function GET(req: Request) {
  const u = await getCurrentUser(); if (!u) return forbidden();
  const url = new URL(req.url);
  const month = url.searchParams.get("month") || riyadhToday().slice(0, 7);
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: "شهر غير صحيح" }, { status: 400 });
  const reps = (await query<{ id: number; name: string; product_id: string | null; product_name: string | null; active: boolean }>(
    `SELECT r.id, r.name, r.product_id::text, p.name as product_name, r.active
     FROM reps r LEFT JOIN daftra_products p ON p.id = r.product_id WHERE r.active ORDER BY r.name`)).rows
    .map(r => ({ ...r, product_id: r.product_id ? Number(r.product_id) : null }));

  const summaries = await Promise.all(reps.map(async r => {
    const s = await repMonthSummary(r.id, month);
    return { ...r, ...s };
  }));

  // handovers: custody issues and returns from «الميدان», and the ones typed here before the switch
  const records = (await query<{ id: string; rep_name: string; on_date: string; units: string; cost: string; over_budget: boolean; override_reason: string | null; notes: string; product_name: string | null }>(
    `SELECT id, rep_name, on_date::text, units::text, cost::text, over_budget, override_reason, notes, product_name
     FROM sample_handovers WHERE month=$1 ORDER BY on_date DESC, id DESC`, [month])).rows
    .map(r => ({ ...r, units: Number(r.units), cost: Number(r.cost) }));

  return NextResponse.json({ month, reps: summaries, records, budgets: await loadBudgets(month) });
}
