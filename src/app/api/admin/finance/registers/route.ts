import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { balanceSheet, fyStartOf, trialBalance } from "@/lib/ledger";
import { loadLedger } from "@/lib/ledger-data";
import { depreciate, eosb, zakatEstimate } from "@/lib/registers";
import { r2 } from "@/lib/fmt";
import { costBasis, loadInput } from "@/lib/finance";
import { stockAging } from "@/lib/period-tools";
import { getSetting, setSetting } from "@/lib/settings";

const DAY = /^20\d\d-\d\d-\d\d$/;

/** Fixed assets with their depreciation for [from, to], staff with their end-of-service at `to`, and a zakat estimate — each next to the books. */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const sp = new URL(req.url).searchParams, from = sp.get("from") || "", to = sp.get("to") || "";
  if (!DAY.test(from) || !DAY.test(to) || from > to) return NextResponse.json({ error: "فترة غير صحيحة" }, { status: 400 });
  const [a, e, L, inp, shelfRaw] = await Promise.all([
    query<{ id: number; name: string; cost: number; salvage: number; life_months: number; start: string }>("SELECT id, name, cost::float8, salvage::float8, life_months, start_date::text start FROM fixed_assets ORDER BY start_date, id"),
    query<{ id: number; name: string; salary: number; hired: string; left_on: string | null }>("SELECT id, name, salary::float8, hired::text, left_on::text FROM staff_eosb ORDER BY hired, id"),
    loadLedger(to), loadInput(to), getSetting("shelf_months"),
  ]);
  // stock on hand (Daftra's quantity) aged first-in-first-out against the purchase lines, at the moving-average cost
  const shelf = Math.min(Math.max(Math.round(Number(shelfRaw)) || 24, 3), 120);
  const cb = costBasis(inp.purchases, inp.products, to, undefined, { sales: inp.sales });
  const aging = stockAging(inp.products.filter(p => p.stock > 0).map(p => ({ key: `p${p.id}`, name: p.name, qty: p.stock, unit: cb.cost({ product_id: p.id, item: p.name, quantity: 1, net: 0, tax: 0 }) })),
    inp.purchases.flatMap(d => d.lines.map(l => ({ key: cb.keyOf(l), date: d.date, qty: l.quantity }))), to, shelf);
  const assets = a.rows.map(x => ({ ...x, ...depreciate(x, from, to) }));
  const staff = e.rows.map(x => ({ ...x, ...eosb(x, to) }));
  const tb = trialBalance(L.accounts, L.lines, from, to, L.map);
  const closing = (k: string) => r2(tb.filter(r => r.line === k).reduce((s, r) => s + r.closing, 0));
  const moved = (k: string) => r2(tb.filter(r => r.line === k).reduce((s, r) => s + r.debit - r.credit, 0));
  const sum = <T,>(xs: T[], f: (x: T) => number) => r2(xs.reduce((s, x) => s + f(x), 0));
  const fyStart = fyStartOf(to, L.fy), bs = balanceSheet(L.accounts, L.lines, to, fyStart, L.map);
  const netFixed = r2(bs.lines.fixed_assets.amount + bs.lines.accumulated_depreciation.amount);
  const zakat = zakatEstimate({ equity: bs.equity, long_term_liabilities: bs.lines.eosb.amount, net_fixed_assets: netFixed, net_profit: bs.current_profit });
  return NextResponse.json({
    assets, staff,
    totals: {
      cost: sum(assets, x => x.cost), charge: sum(assets, x => x.charge), accumulated: sum(assets, x => x.accumulated), book_value: sum(assets, x => x.book_value),
      eosb: sum(staff, x => x.amount),
    },
    aging: { ...aging, rows: aging.rows.slice(0, 40), shelf_months: shelf, books_inventory: closing("inventory") },
    books: { fixed_assets: closing("fixed_assets"), accumulated: r2(-closing("accumulated_depreciation")), depreciation: moved("depreciation"), eosb: r2(-closing("eosb")), zakat_booked: moved("zakat") },
    zakat: { ...zakat, fy_start: fyStart, equity: bs.equity, eosb: bs.lines.eosb.amount, net_fixed_assets: netFixed, net_profit: bs.current_profit },
  });
}

/** Adds or edits an asset ({ kind: "asset", name, cost, salvage, life_months, start }) or a staff member ({ kind: "staff", name, salary, hired }). */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  const id = b.id ? Number(b.id) : null, name = String(b.name || "").trim().slice(0, 200);
  if ((!name && b.kind !== "shelf") || (id !== null && !Number.isSafeInteger(id))) return NextResponse.json({ error: "أدخل الاسم" }, { status: 400 });
  if (b.kind === "asset") {
    const cost = Number(b.cost), salvage = Number(b.salvage || 0), life = Math.round(Number(b.life_months)), start = String(b.start || "");
    if (!(cost > 0) || !(salvage >= 0) || salvage >= cost || !(life >= 1 && life <= 600) || !DAY.test(start)) return NextResponse.json({ error: "أدخل التكلفة والعمر بالأشهر وتاريخ الشراء" }, { status: 400 });
    if (id) await query("UPDATE fixed_assets SET name=$2, cost=$3, salvage=$4, life_months=$5, start_date=$6 WHERE id=$1", [id, name, cost, salvage, life, start]);
    else await query("INSERT INTO fixed_assets (name, cost, salvage, life_months, start_date) VALUES ($1,$2,$3,$4,$5)", [name, cost, salvage, life, start]);
  } else if (b.kind === "shelf") {
    const m = Math.round(Number(b.months));
    if (!(m >= 3 && m <= 120)) return NextResponse.json({ error: "عمر غير صحيح" }, { status: 400 });
    await setSetting("shelf_months", String(m)); return NextResponse.json({ ok: true });
  } else if (b.kind === "staff") {
    const salary = Number(b.salary), hired = String(b.hired || "");
    if (!(salary > 0) || !DAY.test(hired)) return NextResponse.json({ error: "أدخل الراتب وتاريخ التعيين" }, { status: 400 });
    if (id) await query("UPDATE staff_eosb SET name=$2, salary=$3, hired=$4 WHERE id=$1", [id, name, salary, hired]);
    else await query("INSERT INTO staff_eosb (name, salary, hired) VALUES ($1,$2,$3)", [name, salary, hired]);
  } else return NextResponse.json({ error: "نوع غير معروف" }, { status: 400 });
  return NextResponse.json({ ok: true });
}

/** Removes an asset or a staff member ({ kind, id }). */
export async function DELETE(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { kind?: unknown; id?: unknown } | null;
  const id = Number(b?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  const table = b?.kind === "asset" ? "fixed_assets" : b?.kind === "staff" ? "staff_eosb" : null;
  if (!table) return NextResponse.json({ error: "نوع غير معروف" }, { status: 400 });
  await query(`DELETE FROM ${table} WHERE id=$1`, [id]);
  return NextResponse.json({ ok: true });
}
