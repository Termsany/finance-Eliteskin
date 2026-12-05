import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { trialBalance } from "@/lib/ledger";
import { loadLedger } from "@/lib/ledger-data";
import { matchBank, type StRow } from "@/lib/bank-rec";
import { r2 } from "@/lib/fmt";

const DAY = /^20\d\d-\d\d-\d\d$/;

/** The cash and bank accounts of the trial balance, to pick the one being reconciled. */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const to = new URL(req.url).searchParams.get("to") || "";
  if (!DAY.test(to)) return NextResponse.json({ error: "تاريخ غير صحيح" }, { status: 400 });
  const L = await loadLedger(to);
  const tb = trialBalance(L.accounts, L.lines, to, to, L.map).filter(r => r.line === "cash");
  return NextResponse.json({ accounts: tb.map(r => ({ id: r.id, code: r.code, name: r.name, balance: r.closing })) });
}

/** Matches a bank statement (rows read in the browser) against the chosen account's journal movements in [from, to]. */
export async function POST(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as { account_id?: unknown; from?: unknown; to?: unknown; rows?: unknown; closing?: unknown; days?: unknown } | null;
  const id = Number(b?.account_id), from = String(b?.from || ""), to = String(b?.to || "");
  if (!b || !Number.isSafeInteger(id) || id <= 0 || !DAY.test(from) || !DAY.test(to) || from > to || !Array.isArray(b.rows) || b.rows.length > 5000)
    return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  const rows: StRow[] = b.rows.flatMap((x): StRow[] => {
    const r = x as Record<string, unknown>, amount = Number(r?.amount), date = String(r?.date || "");
    return DAY.test(date) && Number.isFinite(amount) && amount !== 0 ? [{ date, amount: r2(amount), description: String(r?.description || "").slice(0, 200) }] : [];
  });
  const [mv, bal] = await Promise.all([
    query<{ date: string; entry_id: string; description: string; amount: number }>(
      "SELECT entry_date::text date, entry_id, description, (debit-credit)::float8 amount FROM daftra_journal_entries WHERE account_id=$1 AND entry_date BETWEEN $2 AND $3 AND debit<>credit ORDER BY entry_date", [id, from, to]),
    query<{ b: number }>("SELECT COALESCE(SUM(debit-credit),0)::float8 b FROM daftra_journal_entries WHERE account_id=$1 AND entry_date<=$2", [id, to]),
  ]);
  const m = matchBank(rows, mv.rows.map(r => ({ ...r, entry_id: Number(r.entry_id) })), Math.min(Math.max(Number(b.days) || 5, 0), 30));
  const books = r2(bal.rows[0]?.b ?? 0), closing = b.closing === null || b.closing === undefined || b.closing === "" ? null : Number(b.closing);
  // Book balance + what the bank has and the books don't − what the books have and the bank hasn't cleared = the bank's balance.
  const adjusted = r2(books + m.totals.only_bank - m.totals.only_books);
  return NextResponse.json({ ...m, book_balance: books, adjusted, closing: Number.isFinite(closing) ? closing : null, diff: closing !== null && Number.isFinite(closing) ? r2(closing - adjusted) : null });
}
