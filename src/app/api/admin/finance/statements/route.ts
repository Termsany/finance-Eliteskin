import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { isLineKey, statements, type LineKey } from "@/lib/ledger";

const DAY = /^20\d\d-\d\d-\d\d$/;
const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
const admin = async () => { const u = await getCurrentUser(); return u && u.role === "admin" ? u : null; };

/** Income statement, balance sheet, cash flow and trial balance for a period — from the Daftra general ledger. */
export async function GET(req: Request) {
  if (!(await admin())) return forbid();
  const sp = new URL(req.url).searchParams; const from = sp.get("from") || "", to = sp.get("to") || "";
  if (!DAY.test(from) || !DAY.test(to) || from > to) return NextResponse.json({ error: "فترة غير صحيحة" }, { status: 400 });
  try {
    const [acc, lines, map, s, sync] = await Promise.all([
      query<{ id: string; code: string; name: string }>("SELECT id, code, name FROM daftra_accounts"),
      query<{ date: string; account_id: string; debit: number; credit: number }>("SELECT entry_date::text date, account_id, debit::float8, credit::float8 FROM daftra_journal_entries WHERE entry_date <= $1", [to]),
      query<{ account_id: string; line: string }>("SELECT account_id, line FROM ledger_map"),
      query<{ fiscal_year_start: number }>("SELECT fiscal_year_start FROM fin_settings WHERE id=1"),
      query<{ finished_at: string | null }>("SELECT finished_at::text FROM daftra_sync WHERE id=1"),
    ]);
    const m: Record<number, LineKey> = {};
    for (const r of map.rows) if (isLineKey(r.line)) m[Number(r.account_id)] = r.line;
    const fy = Number(s.rows[0]?.fiscal_year_start) || 1;
    const out = statements(acc.rows.map(a => ({ id: Number(a.id), code: a.code, name: a.name })),
      lines.rows.map(l => ({ date: l.date, account_id: Number(l.account_id), debit: l.debit, credit: l.credit })), from, to, m, fy);
    return NextResponse.json({ ...out, fiscal_year_start: fy, journal_lines: lines.rowCount, synced_at: sync.rows[0]?.finished_at ?? null });
  } catch (e) {
    console.error("statements GET", e);
    return NextResponse.json({ error: "تعذر تجهيز القوائم المالية" }, { status: 500 });
  }
}

/** Change an account's statement line ({ account_id, line } — line null = back to the default), or the financial year's first month. */
export async function PUT(req: Request) {
  const u = await admin(); if (!u) return forbid();
  const b = await req.json().catch(() => null) as { account_id?: unknown; line?: unknown; fiscal_year_start?: unknown } | null;
  if (!b) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  if (b.fiscal_year_start !== undefined) {
    const m = Number(b.fiscal_year_start);
    if (!Number.isInteger(m) || m < 1 || m > 12) return NextResponse.json({ error: "شهر غير صحيح" }, { status: 400 });
    await query("UPDATE fin_settings SET fiscal_year_start=$1, updated_at=now() WHERE id=1", [m]);
  }
  if (b.account_id !== undefined) {
    const id = Number(b.account_id);
    if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "حساب غير صحيح" }, { status: 400 });
    if (b.line === null || b.line === "") await query("DELETE FROM ledger_map WHERE account_id=$1", [id]);
    else {
      const line = String(b.line);
      if (!isLineKey(line)) return NextResponse.json({ error: "بند غير صحيح" }, { status: 400 });
      await query("INSERT INTO ledger_map(account_id, line) VALUES($1,$2) ON CONFLICT(account_id) DO UPDATE SET line=$2, updated_at=now()", [id, line]);
    }
    await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'ledger_map','daftra_accounts',$2,$3)", [u.id, String(id), JSON.stringify({ line: b.line ?? null })]).catch(e => console.error("audit log", e));
  }
  return NextResponse.json({ ok: true });
}
