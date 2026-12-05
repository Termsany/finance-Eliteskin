import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { syncIfStale, syncRunning } from "@/lib/daftra";
import { computeFinance, loadInput, riyadhToday } from "@/lib/finance";
import { prevKpi, prevRange } from "@/lib/fin-ai";
import { openBySupplier } from "@/lib/offsets";
import { loadOrders } from "@/lib/offsets-data";
import { booksView, loadLedger } from "@/lib/ledger-data";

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
  const [inp, sync] = await Promise.all([loadInput(today), query("SELECT started_at, finished_at, ok, message, invoices FROM daftra_sync WHERE id=1")]);
  const fin = computeFinance(inp, from, to);
  // same-length period right before this one, for "better or worse than last time"
  const pr = prevRange(fin.period.from, to, fin.books_start);
  const prev = pr ? prevKpi(computeFinance(inp, pr[0], pr[1]), pr[0], pr[1]) : null;
  // how many sales invoices the mirror holds, how many fall before the books start (left out of P&L) and in this period
  const bs = fin.books_start || "";
  const docs = { total: inp.sales.length, before_start: bs ? inp.sales.filter(s => s.date < bs).length : 0, in_period: inp.sales.filter(s => s.date >= fin.period.from && s.date <= to).length };
  // supplier offsets owed to us (price differences not yet deducted) — used to show the real net on the supplier pages
  const offOrders = await loadOrders().catch(() => []);
  const offMap = openBySupplier(offOrders);
  const offsets = { open: Math.round(Object.values(offMap).reduce((s, v) => s + v, 0) * 100) / 100, bySupplier: offMap };
  // the books (journal) for the same period: the official net profit, and why it differs from the invoice view
  const L = await loadLedger(to).catch(e => { console.error("ledger load", e); return null; });
  const books = L && booksView(L, fin.period.from, to, today, fin.period.months, fin.kpi, {
    stock_value: fin.pricing.reduce((s, p) => s + Math.max(0, p.stock_value || 0), 0), ar_open: fin.ar.open,
    vat_months: fin.monthly.map(m => ({ m: String(m.m), vat_out: Number(m.vat_out), vat_in: Number(m.vat_in) })) });
  return NextResponse.json({ ...fin, books, docs, offsets, prev, link: null, sync: { ...sync.rows[0], running: syncRunning() }, today });
  } catch (e) {
    console.error("finance GET error:", e);
    return NextResponse.json({ error: "تعذر تحميل البيانات المالية" }, { status: 500 });
  }
}
