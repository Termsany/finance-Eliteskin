import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { syncIfStale, syncRunning } from "@/lib/daftra";
import { computeFinance, loadInput, riyadhToday } from "@/lib/finance";
import { prevKpi, prevRange } from "@/lib/fin-ai";
import { openBySupplier } from "@/lib/offsets";
import { loadOrders } from "@/lib/offsets-data";
import { booksView, loadLedger } from "@/lib/ledger-data";
import { loadRealProfit } from "@/lib/profitability-data";

const DAY = /^20\d\d-\d\d-\d\d$/;

/** Full finance picture for a period (admin only). Data is a read-only mirror of Daftra. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return forbidden();
  const sp = new URL(req.url).searchParams;
  const from = sp.get("from") || "", to = sp.get("to") || "";
  if (!DAY.test(from) || !DAY.test(to) || from > to) return NextResponse.json({ error: "فترة غير صحيحة" }, { status: 400 });
  try {
  await syncIfStale(60);
  const today = riyadhToday();
  const [inp, sync] = await Promise.all([loadInput(today), query("SELECT started_at, finished_at, ok, message, invoices, skipped FROM daftra_sync WHERE id=1")]);
  const fin = computeFinance(inp, from, to);
  // same-length period right before this one, for "better or worse than last time"
  const pr = prevRange(fin.period.from, to, fin.books_start);
  const prev = pr ? prevKpi(computeFinance(inp, pr[0], pr[1]), pr[0], pr[1]) : null;
  // how many sales invoices the mirror holds, how many fall before the books start (left out of P&L) and in this period
  const bs = fin.books_start || "";
  const docs: { total: number; before_start: number; in_period: number; returns?: { docs: number; lines: number; refunded: number } } = { total: inp.sales.length, before_start: bs ? inp.sales.filter(s => s.date < bs).length : 0, in_period: inp.sales.filter(s => s.date >= fin.period.from && s.date <= to).length };
  // supplier offsets owed to us (price differences not yet deducted) — used to show the real net on the supplier pages
  const offOrders = await loadOrders().catch(() => []);
  const offMap = openBySupplier(offOrders);
  const offsets = { open: Math.round(Object.values(offMap).reduce((s, v) => s + v, 0) * 100) / 100, bySupplier: offMap };
  // the books (journal) for the same period: the official net profit, and why it differs from the invoice view
  const L = await loadLedger(to).catch(e => { console.error("ledger load", e); return null; });
  // samples handed to reps in «العهدة» this period (issued − returned), at cost: they leave the stock without an invoice
  const moves = await query<{ product_id: string; qty: number }>(`SELECT m.product_id::text, SUM(CASE WHEN f.direction='issue' THEN f.qty ELSE -f.qty END)::float8 qty
    FROM field_custody_moves f JOIN sample_product_map m ON m.crm_product_id = f.crm_product_id WHERE m.product_id IS NOT NULL AND f.move_date BETWEEN $1 AND $2 GROUP BY 1`, [fin.period.from, to]).catch(() => ({ rows: [] as Array<{ product_id: string; qty: number }> }));
  const unitCost = new Map(fin.pricing.map(p => [p.key, p.avg_cost]));
  const samples_cost = moves.rows.reduce((t, m) => t + Math.max(0, m.qty) * (unitCost.get(`p${m.product_id}`) || 0), 0);
  const credits = inp.credits || { sale: [], purchase: [] };
  docs.returns = { docs: credits.sale.length + credits.purchase.length, lines: [...credits.sale, ...credits.purchase].reduce((t, c) => t + c.lines.length, 0),
    refunded: inp.sales.filter(d => d.refund > 0).length };
  const books = L && booksView(L, fin.period.from, to, today, fin.period.months, fin.kpi, {
    stock_value: fin.pricing.reduce((s, p) => s + Math.max(0, p.stock_value || 0), 0), ar_open: fin.ar.open, samples_cost,
    vat_months: fin.monthly.map(m => ({ m: String(m.m), vat_out: Number(m.vat_out), vat_in: Number(m.vat_in) })) });
  // «الربح الحقيقي» per customer, product and rep; the invoice lines it is built from stay on the server
  const real_profit = await loadRealProfit(inp, fin).catch(e => { console.error("real profit", e); return null; });
  const { profit_lines, ...out } = fin; void profit_lines;
  return NextResponse.json({ ...out, real_profit, books, docs, offsets, prev, link: null, sync: { ...sync.rows[0], running: syncRunning() }, today });
  } catch (e) {
    console.error("finance GET error:", e);
    return NextResponse.json({ error: "تعذر تحميل البيانات المالية" }, { status: 500 });
  }
}
