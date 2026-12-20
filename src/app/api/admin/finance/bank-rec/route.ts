import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { trialBalance } from "@/lib/ledger";
import { loadLedger } from "@/lib/ledger-data";
import { matchBank, type StRow } from "@/lib/bank-rec";
import { r2 } from "@/lib/fmt";
import { parseAmount } from "@/lib/amount";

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
  // Every statement row must be readable: a bad row is refused, not dropped (the page reads the file and drops only blank lines).
  const rows: StRow[] = [];
  for (const x of b.rows as unknown[]) {
    const r = (x && typeof x === "object" ? x : {}) as Record<string, unknown>, amount = parseAmount(r.amount, { allowNegative: true, allowZero: false });
    if (!DAY.test(String(r.date || "")) || !amount.ok) return NextResponse.json({ error: `سطر في كشف البنك بتاريخ أو مبلغ غير صحيح (السطر ${rows.length + 1}).` }, { status: 400 });
    rows.push({ date: String(r.date), amount: r2(amount.value!), description: String(r.description || "").slice(0, 200) });
  }
  // The closing balance is optional; when sent it must be a readable amount (never silently ignored).
  const cl = parseAmount(b.closing, { label: "الرصيد الختامي حسب الكشف", allowNegative: true, allowBlank: true });
  if (!cl.ok) return NextResponse.json({ error: cl.error }, { status: 400 });
  const closing = cl.value;
  const [mv, bal] = await Promise.all([
    query<{ date: string; entry_id: string; description: string; amount: number }>(
      "SELECT entry_date::text date, entry_id, description, (debit-credit)::float8 amount FROM daftra_journal_entries WHERE account_id=$1 AND entry_date BETWEEN $2 AND $3 AND debit<>credit ORDER BY entry_date", [id, from, to]),
    query<{ b: number }>("SELECT COALESCE(SUM(debit-credit),0)::float8 b FROM daftra_journal_entries WHERE account_id=$1 AND entry_date<=$2", [id, to]),
  ]);
  const m = matchBank(rows, mv.rows.map(r => ({ ...r, entry_id: Number(r.entry_id) })), Math.min(Math.max(Number(b.days) || 5, 0), 30));
  const books = r2(bal.rows[0]?.b ?? 0);
  // Book balance + what the bank has and the books don't − what the books have and the bank hasn't cleared = the bank's balance.
  const adjusted = r2(books + m.totals.only_bank - m.totals.only_books);
  return NextResponse.json({ ...m, book_balance: books, adjusted, closing, diff: closing !== null ? r2(closing - adjusted) : null });
}
