import { r2 } from "@/lib/fmt";

/**
 * Every customer's and supplier's balance in the app next to Daftra's own. Pure — the API feeds it the rows.
 * Daftra's figure comes, in this order, from: the party's own account in Daftra's chart of accounts (its journal
 * movement, or the balance Daftra reports on it), the balance on the customer / supplier record, or the account under
 * customers / suppliers bearing the party's exact name. A party none of them reaches is listed as "not found".
 */
export type MParty = { id: number; name: string; opening: number; balance: number | null };
export type MAccount = { id: number; name: string; balance: number | null; entity_type: string; entity_id: number | null; journal: number | null; line: string | null };
export type MRow = { id: number; name: string; app: number; daftra: number | null; diff: number | null; source: "account" | "record" | "name" | null; opening: number };

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const TYPE = { client: /client|customer|عميل/i, supplier: /supplier|vendor|مورد/i };

export function partyMatch(kind: "client" | "supplier", app: Map<number, { name: string; amount: number }>, parties: MParty[], accounts: MAccount[]) {
  const line = kind === "client" ? "receivables" : "payables", sign = kind === "client" ? 1 : -1;
  const byEntity = new Map<number, MAccount>(), byName = new Map<string, MAccount[]>();
  for (const a of accounts) {
    if (a.entity_id && TYPE[kind].test(a.entity_type)) byEntity.set(a.entity_id, a);
    if (a.line === line) { const k = clean(a.name); byName.set(k, [...(byName.get(k) || []), a]); }
  }
  const rec = new Map(parties.map(p => [p.id, p]));
  // an account's figure in the party's terms (what they owe / what is owed to them): its journal movement when the
  // mirror has any, else the size of the balance Daftra reports (its sign convention is not documented)
  const fromAccount = (a: MAccount, ref: number) => a.journal !== null ? r2(sign * a.journal) : a.balance !== null ? r2(Math.sign(ref || 1) * Math.abs(a.balance)) : null;
  const rows: MRow[] = [], usedAcc = new Set<number>();
  for (const id of new Set([...app.keys(), ...parties.map(p => p.id)])) {
    const p = rec.get(id), mine = app.get(id), amount = r2(mine?.amount || 0), name = mine?.name || p?.name || String(id);
    let daftra: number | null = null, source: MRow["source"] = null;
    const acc = byEntity.get(id), named = byName.get(clean(name));
    if (acc) { usedAcc.add(acc.id); daftra = fromAccount(acc, amount); source = daftra === null ? null : "account"; }
    if (daftra === null && p && p.balance !== null) { daftra = r2(p.balance); source = "record"; }
    if (named?.length === 1) usedAcc.add(named[0].id);
    if (daftra === null && named?.length === 1) { daftra = fromAccount(named[0], amount); source = daftra === null ? null : "name"; }
    if (!mine && daftra === null && !(p && p.opening)) continue;   // nothing on either side
    rows.push({ id, name, app: amount, daftra, diff: daftra === null ? null : r2(amount - daftra), source, opening: p?.opening || 0 });
  }
  const off = rows.filter(r => r.diff !== null && Math.abs(r.diff) >= 1);
  rows.sort((a, b) => Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0) || (a.daftra === null ? 0 : 1) - (b.daftra === null ? 0 : 1) || b.app - a.app);
  // accounts under customers / suppliers that belong to no party: their balance is in the books' total but in no party's
  const others = accounts.filter(a => a.line === line && !usedAcc.has(a.id) && !(a.entity_id && TYPE[kind].test(a.entity_type)) && a.journal !== null && Math.abs(a.journal) >= 0.01)
    .map(a => ({ id: a.id, name: a.name, amount: r2(sign * (a.journal as number)) })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  return { rows, others, totals: { parties: rows.length, matched: rows.filter(r => r.diff !== null && Math.abs(r.diff) < 1).length, off: off.length,
    unknown: rows.filter(r => r.daftra === null).length, app: r2(rows.reduce((s, r) => s + r.app, 0)), diff: r2(off.reduce((s, r) => s + (r.diff || 0), 0)) } };
}
export type PartyMatch = ReturnType<typeof partyMatch>;

/** What the app says each party owes (customers) or is owed (suppliers): its open items, less any credit left over. */
export function appBalances(parties: Array<{ id: number | null; name: string; unpaid: number }>, creditLeft: Array<{ key: string; amount: number }> = [], names: Map<number, string> = new Map()) {
  const out = new Map<number, { name: string; amount: number }>();
  for (const p of parties) if (p.id !== null) out.set(p.id, { name: p.name, amount: r2((out.get(p.id)?.amount || 0) + p.unpaid) });
  for (const c of creditLeft) { if (!c.key.startsWith("id:")) continue; const id = Number(c.key.slice(3)), o = out.get(id);
    out.set(id, { name: o?.name || names.get(id) || "", amount: r2((o?.amount || 0) - c.amount) }); }
  return out;
}
