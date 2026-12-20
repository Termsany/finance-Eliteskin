import { query } from "@/lib/db";
import { finSettings } from "@/lib/fin-settings";
import { addDays, monthEnd, r2 } from "@/lib/fmt";
import { computeFinance, type Input } from "@/lib/finance";
import { defaultLine, isLineKey, trialBalance, type LAccount, type LineKey } from "@/lib/ledger";
import { bookPL, doubtfulDebts, inventoryCheck, profitBridge, provisionChecks, vatBooks, type ELine, type InvPL } from "@/lib/books";

/** The Daftra general ledger as the statements need it: chart of accounts, journal lines up to `to`, the owner's line mapping and the financial year. */
export async function loadLedger(to: string) {
  const [acc, lines, map, s] = await Promise.all([
    query<{ id: string; code: string; name: string }>("SELECT id, code, name FROM daftra_accounts"),
    query<{ date: string; entry_id: string; account_id: string; debit: number; credit: number }>(
      "SELECT entry_date::text date, entry_id, account_id, debit::float8, credit::float8 FROM daftra_journal_entries WHERE entry_date <= $1", [to]),
    query<{ account_id: string; line: string }>("SELECT account_id, line FROM ledger_map"),
    finSettings(),
  ]);
  const m: Record<number, LineKey> = {};
  for (const r of map.rows) if (isLineKey(r.line)) m[Number(r.account_id)] = r.line;
  return {
    accounts: acc.rows.map(a => ({ id: Number(a.id), code: a.code, name: a.name })) as LAccount[],
    lines: lines.rows.map(l => ({ date: l.date, entry_id: Number(l.entry_id), account_id: Number(l.account_id), debit: l.debit, credit: l.credit })) as ELine[],
    map: m, fy: Number(s?.fiscal_year_start) || 1,
  };
}
export type Ledger = Awaited<ReturnType<typeof loadLedger>>;

/** What the books say for the finance page's period, next to the invoice view: profit and its bridge, VAT, inventory and provisions. */
export function booksView(L: Ledger, from: string, to: string, today: string, months: string[], inv: InvPL,
  extra: { stock_value: number; samples_cost?: number; ar_open: Array<{ unpaid: number; days: number }>; vat_months: Array<{ m: string; vat_out: number; vat_in: number }> }) {
  if (!L.lines.length) return null;
  const pl = bookPL(L.accounts, L.lines, from, to, L.map);
  const bridge = profitBridge(inv, pl);
  const vb = vatBooks(L.accounts, L.lines, months, L.map, defaultLine);
  const vat = vb.map(b => { const i = extra.vat_months.find(x => x.m === b.m); const est = i ? r2(i.vat_out - i.vat_in) : 0; return { ...b, invoices: est, diff: r2(b.net - est) }; });

  const tb = trialBalance(L.accounts, L.lines, from, to, L.map);
  const closing = (f: (r: typeof tb[number]) => boolean) => r2(tb.filter(f).reduce((s, r) => s + r.closing, 0));
  const moved = (f: (r: typeof tb[number]) => boolean) => r2(tb.filter(f).reduce((s, r) => s + r.debit - r.credit, 0));
  const inventory = to >= addDays(today, -3) ? inventoryCheck(closing(r => r.line === "inventory"), extra.stock_value) : null;

  const dd = doubtfulDebts(extra.ar_open);
  const year = trialBalance(L.accounts, L.lines, addDays(to, -364), to, L.map);
  const first = L.lines.reduce((m, l) => l.date < m ? l.date : m, to);
  const ageMonths = Math.floor((Date.parse(to) - Date.parse(first)) / 2.63e9);
  const isExpense = (r: typeof tb[number]) => !!r.line && ["cogs", "selling", "admin", "depreciation", "other_expense"].includes(r.line);
  const checks = provisionChecks({
    fixed_assets: closing(r => r.line === "fixed_assets" && r.closing > 0),
    depreciation: moved(r => r.line === "depreciation"),
    staff_cost: moved(r => (r.line === "admin" || r.line === "selling" || r.line === "cogs") && /رواتب|أجور|اجور/.test(r.name)),
    eosb: r2(tb.filter(r => r.line === "eosb").reduce((s, r) => s + Math.abs(r.closing), 0)),
    zakat: r2(year.filter(r => r.line === "zakat").reduce((s, r) => s + r.debit - r.credit, 0)),
    months: ageMonths, provision_needed: dd.total,
    provision_booked: r2(-tb.filter(r => r.line === "ar_provision").reduce((s, r) => s + r.closing, 0)),
  });
  // samples leave the stock without an invoice: the books should carry them as a marketing expense
  const sc = r2(extra.samples_cost || 0), booked = moved(r => isExpense(r) && /عين/.test(r.name));
  if (sc > 500 && booked < sc * 0.5)
    checks.push({ level: "warn", text: `عينات سُلّمت للمناديب في الفترة بتكلفة نحو ${sc.toLocaleString("en-US", { maximumFractionDigits: 0 })} ر.س، والمقيد في الدفاتر مصروفًا للعينات ${booked.toLocaleString("en-US", { maximumFractionDigits: 0 })} ر.س. القيد المقترح: من ح/ مصروف عينات (دعاية) إلى ح/ المخزون.` });
  return { lines: L.lines.length, pl, bridge, vat, inventory, samples: { cost: sc, booked }, provisions: { ...dd, checks } };
}
export type BooksView = NonNullable<ReturnType<typeof booksView>>;

/* ─── month close ─── */
export const CLOSE_FIELDS: Array<[string, string]> = [["books_revenue", "المبيعات (الدفاتر)"], ["books_net", "صافي الربح (الدفاتر)"], ["books_vat", "ضريبة الشهر (الدفاتر)"],
  ["sales", "المبيعات (الفواتير)"], ["cogs", "تكلفة البضاعة (الفواتير)"], ["net", "صافي الربح (الفواتير)"], ["vat_out", "ضريبة المخرجات"], ["vat_in", "ضريبة المدخلات"]];
export type MonthFigures = Record<string, number>;
/** The figures a closed month keeps: the books' and the invoices'. A later change in Daftra that moves any of them is reported. */
export function monthFigures(inp: Input, L: Ledger | null, m: string): MonthFigures {
  const from = `${m}-01`, to = monthEnd(m), k = computeFinance(inp, from, to).kpi;
  const out: MonthFigures = { sales: k.sales, cogs: k.cogs, net: k.net, vat_out: k.vat_out, vat_in: k.vat_in };
  if (L?.lines.length) {
    const pl = bookPL(L.accounts, L.lines, from, to, L.map);
    out.books_revenue = pl.revenue; out.books_net = pl.net; out.books_vat = vatBooks(L.accounts, L.lines, [m], L.map, defaultLine)[0].net;
  }
  return out;
}
/** Which kept figures moved since the month was closed (≥ 1 riyal). */
export function drift(kept: MonthFigures, now: MonthFigures) {
  // compared in halalas: 16.22 − 15.22 is 0.99999… in floating point and would hide a one-riyal move
  return CLOSE_FIELDS.filter(([f]) => f in kept && Math.abs(Math.round((now[f] ?? 0) * 100) - Math.round(kept[f] * 100)) >= 100)
    .map(([f, label]) => ({ field: f, label, kept: kept[f], now: r2(now[f] ?? 0), diff: r2((now[f] ?? 0) - kept[f]) }));
}
