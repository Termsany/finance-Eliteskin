import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { computeFinance, loadInput, riyadhToday } from "@/lib/finance";
import { defaultLine, isLineKey, type LineKey } from "@/lib/ledger";
import { balanceRecon } from "@/lib/balance-recon";
import { appBalances, partyMatch, type MAccount, type MParty } from "@/lib/daftra-match";

/** Every balance in the app against Daftra's, as they stand today: each customer, each supplier, the totals and each account. */
export async function GET() {
  if (!(await getCurrentUser())) return forbidden();
  try {
    const today = riyadhToday();
    const [inp, acc, map, parties, diag, sync] = await Promise.all([
      loadInput(today),
      query<{ id: string; code: string; name: string; balance: number | null; entity_type: string; entity_id: string | null; journal: number | null }>(
        `SELECT a.id, a.code, a.name, a.balance::float8, a.entity_type, a.entity_id, j.net::float8 journal
         FROM daftra_accounts a LEFT JOIN (SELECT account_id, sum(debit - credit) net FROM daftra_journal_entries GROUP BY 1) j ON j.account_id = a.id`),
      query<{ account_id: string; line: string }>("SELECT account_id, line FROM ledger_map"),
      query<{ kind: string; id: string; name: string; opening: number; balance: number | null }>("SELECT kind, id, name, opening::float8, balance::float8 FROM daftra_parties").catch(() => ({ rows: [] })),
      getSetting("party_diag"),
      query<{ finished_at: string | null }>("SELECT finished_at::text FROM daftra_sync WHERE id=1"),
    ]);
    const fin = computeFinance(inp, today.slice(0, 8) + "01", today);
    const m: Record<number, LineKey> = {}; for (const r of map.rows) if (isLineKey(r.line)) m[Number(r.account_id)] = r.line;
    const accounts = acc.rows.map(a => ({ id: Number(a.id), code: a.code, name: a.name, balance: a.balance }));
    const maccounts: MAccount[] = acc.rows.map(a => { const id = Number(a.id); return { id, name: a.name, balance: a.balance, entity_type: a.entity_type || "",
      entity_id: a.entity_id ? Number(a.entity_id) : null, journal: a.journal, line: m[id] ?? defaultLine({ id, code: a.code, name: a.name }) }; });
    const P = (k: string): MParty[] => parties.rows.filter(p => p.kind === k).map(p => ({ id: Number(p.id), name: p.name, opening: p.opening, balance: p.balance }));
    const names = (docs: typeof inp.sales) => new Map(docs.filter(d => d.party_id !== null).sort((a, b) => a.date.localeCompare(b.date)).map(d => [Number(d.party_id), d.party] as [number, string]));
    const customers = partyMatch("client", appBalances(fin.ar.parties, fin.ar.credit_left, names(inp.sales)), P("client"), maccounts);
    const suppliers = partyMatch("supplier", appBalances(fin.ap.parties, fin.ap.credit_left, names(inp.purchases)), P("supplier"), maccounts);
    const net = new Map(acc.rows.filter(a => a.journal !== null).map(a => [Number(a.id), a.journal as number]));
    return NextResponse.json({ today, customers, suppliers, books: balanceRecon(accounts, net, m, fin.ar.total, fin.ap.total),
      synced: { parties: parties.rows.length, linked: maccounts.filter(a => a.entity_id).length, at: sync.rows[0]?.finished_at ?? null, fields: diag ? JSON.parse(diag).fields : null } });
  } catch (e) {
    console.error("match GET", e);
    return NextResponse.json({ error: "تعذرت المطابقة مع دفترة" }, { status: 500 });
  }
}
