import { r2, whole as k } from "@/lib/fmt";
import { incomeStatement, trialBalance, type LAccount, type LineKey, type LLine } from "@/lib/ledger";

/**
 * The books (Daftra's general ledger) against the analytical view built from invoices, kept pure so it is tested:
 *  - net profit from the journal, and a bridge that explains every riyal between it and the invoice figure
 *  - VAT per month from the VAT accounts (215), with settlements to the authority set apart
 *  - the inventory account (1203) against stock × average cost
 *  - the doubtful-debt provision suggested by the age of open invoices, and the year-end entries that are missing
 */
export type BookPL = { revenue: number; cogs: number; gross: number; opex: number; other: number; zakat: number; net: number };
export type InvPL = { sales: number; cogs: number; opex: number; other_income: number; net: number };

/** Income statement for [from, to] from the journal, folded to the invoice view's headings. */
export function bookPL(accounts: LAccount[], lines: LLine[], from: string, to: string, map: Record<number, LineKey> = {}): BookPL {
  const is = incomeStatement(trialBalance(accounts, lines, from, to, map));
  const v = (x: LineKey) => is.lines[x].amount;
  return { revenue: is.net_revenue, cogs: r2(v("cogs")), gross: is.gross, opex: r2(v("selling") + v("admin") + v("depreciation")),
    other: r2(v("other_income") - v("other_expense") - v("finance_cost")), zakat: r2(v("zakat")), net: is.net };
}

export type BridgeRow = { key: "revenue" | "cogs" | "opex" | "other" | "zakat"; label: string; invoices: number; books: number; effect: number; why: string };
/**
 * Each row: what the invoices say, what the books say, and how much the difference moves net profit (books − invoices).
 * The effects add up exactly to the difference in net profit, because both nets are built from the same headings.
 */
export function profitBridge(inv: InvPL, b: BookPL) {
  const rows: BridgeRow[] = [];
  const add = (key: BridgeRow["key"], label: string, i: number, bk: number, sign: 1 | -1, why: (d: number) => string) => {
    const effect = r2((bk - i) * sign);
    rows.push({ key, label, invoices: r2(i), books: r2(bk), effect, why: Math.abs(effect) < 1 ? "متطابق" : why(r2(bk - i)) });
  };
  add("revenue", "المبيعات", inv.sales, b.revenue, 1, d => d > 0
    ? `الدفاتر أعلى بـ${k(d)}: إيراد مسجّل بقيد يدوي أو فاتورة خارج الفترة، أو مرتجع لم يُقيَّد بعد.`
    : `الدفاتر أقل بـ${k(-d)}: مرتجعات أو خصومات مقيدة في الحسابات (412) لم تظهر في الفواتير، أو فواتير بلا قيد.`);
  add("cogs", "تكلفة البضاعة", inv.cogs, b.cogs, -1, d => d > 0
    ? `تكلفة الدفاتر أعلى بـ${k(d)}: تسوية جرد أو تالف أو عينات حُمّلت على التكلفة، أو متوسط تكلفة مختلف في دفترة.`
    : `تكلفة الدفاتر أقل بـ${k(-d)}: أصناف بيعت دون قيد تكلفة في دفترة (تكلفة صفرية)، أو تكلفة شراء لم تُقيَّد.`);
  add("opex", "المصروفات التشغيلية", inv.opex, b.opex, -1, d => d > 0
    ? `مصروفات الدفاتر أعلى بـ${k(d)}: قيود يدوية (استحقاقات، إهلاك، رواتب) لا تمرّ بسندات الصرف.`
    : `مصروفات الدفاتر أقل بـ${k(-d)}: سندات صرف صُنّفت هنا مصروفًا وقُيّدت في دفترة على حساب ميزانية، أو العكس.`);
  add("other", "إيرادات ومصروفات أخرى", inv.other_income, b.other, 1, d => d > 0
    ? `الدفاتر أعلى بـ${k(d)}: إيرادات أخرى بقيود يدوية.`
    : `الدفاتر أقل بـ${k(-d)}: مصروفات أخرى أو تكاليف تمويل في الدفاتر.`);
  add("zakat", "الزكاة", 0, b.zakat, -1, d => `زكاة مقيدة بـ${k(d)} لا تظهر في الفواتير.`);
  const diff = r2(b.net - inv.net);
  return { rows, invoices_net: r2(inv.net), books_net: r2(b.net), diff, explained: r2(rows.reduce((s, r) => s + r.effect, 0)) };
}
export type ProfitBridge = ReturnType<typeof profitBridge>;

/* ─── VAT from the books ─── */
export type ELine = LLine & { entry_id: number };
const lineOf = (accounts: LAccount[], map: Record<number, LineKey>, def: (a: LAccount) => LineKey | null) => {
  const byId = new Map(accounts.map(a => [a.id, a]));
  return (id: number): LineKey | null => map[id] ?? (byId.has(id) ? def(byId.get(id)!) : null);
};
/**
 * Per month: the VAT the books generated (credit − debit on the VAT accounts) and what was paid to (or received from) the
 * authority. A settlement is an entry that only touches VAT and cash — it clears the balance, it does not create VAT.
 */
export function vatBooks(accounts: LAccount[], lines: ELine[], months: string[], map: Record<number, LineKey>, def: (a: LAccount) => LineKey | null) {
  const line = lineOf(accounts, map, def);
  const touch = new Map<number, Set<LineKey | null>>();
  for (const l of lines) { const s = touch.get(l.entry_id) || new Set(); s.add(line(l.account_id)); touch.set(l.entry_id, s); }
  const settle = (id: number) => [...touch.get(id)!].every(x => x === "vat" || x === "cash");
  const out = new Map(months.map(m => [m, { m, net: 0, settled: 0 }]));
  for (const l of lines) {
    if (line(l.account_id) !== "vat") continue;
    const r = out.get(l.date.slice(0, 7)); if (!r) continue;
    if (settle(l.entry_id)) r.settled += l.debit - l.credit; else r.net += l.credit - l.debit;
  }
  return [...out.values()].map(r => ({ m: r.m, net: r2(r.net), settled: r2(r.settled) }));
}

/* ─── inventory ─── */
/** The inventory account against stock × average cost. Only meaningful for a date close to today (stock is today's). */
export function inventoryCheck(books: number, stock: number) {
  const diff = r2(books - stock);
  const pct = stock ? r2(Math.abs(diff) / stock * 100) : null;
  return { books: r2(books), stock: r2(stock), diff, level: Math.abs(diff) < Math.max(500, stock * 0.02) ? "ok" as const : Math.abs(diff) < stock * 0.1 ? "warn" as const : "danger" as const, pct };
}

/* ─── provisions ─── */
export const PROVISION_RATES: Array<[number, number, string]> = [[91, 0.25, "91–180 يومًا"], [181, 0.5, "181–365 يومًا"], [366, 1, "أكثر من سنة"]];
/** Suggested allowance for doubtful debts: a share of each open invoice by how long it is past due. */
export function doubtfulDebts(open: Array<{ unpaid: number; days: number }>) {
  const bands = PROVISION_RATES.map(([from, rate, label], i) => {
    const to = PROVISION_RATES[i + 1]?.[0] ?? Infinity;
    const amount = open.filter(o => o.days >= from && o.days < to).reduce((s, o) => s + Math.max(0, o.unpaid), 0);
    return { label, rate, amount: r2(amount), provision: r2(amount * rate) };
  });
  return { bands, total: r2(bands.reduce((s, b) => s + b.provision, 0)) };
}

export type Check = { level: "danger" | "warn" | "info"; text: string };
/** Year-end entries that look missing: depreciation, end-of-service benefits, zakat and the doubtful-debt provision. */
export function provisionChecks(x: { fixed_assets: number; depreciation: number; staff_cost: number; eosb: number; zakat: number; months: number;
  provision_needed: number; provision_booked: number }): Check[] {
  const c: Check[] = [];
  if (x.fixed_assets > 1000 && Math.abs(x.depreciation) < 1)
    c.push({ level: "warn", text: `يوجد أصول ثابتة بـ${k(x.fixed_assets)} ر.س دون أي مصروف إهلاك في الفترة — فيظهر الربح أعلى من حقيقته. اطلب من المحاسب قيد الإهلاك الشهري.` });
  if (x.staff_cost > 0 && Math.abs(x.eosb) < 1)
    c.push({ level: "warn", text: `توجد رواتب (${k(x.staff_cost)} ر.س) دون مخصص مكافأة نهاية الخدمة — وهو التزام على الشركة يتراكم كل شهر (نصف راتب عن كل سنة من السنوات الخمس الأولى).` });
  if (x.months >= 12 && Math.abs(x.zakat) < 1)
    c.push({ level: "info", text: "لا يوجد مصروف زكاة في آخر سنة. الزكاة تُستحق سنويًا وتُقيَّد مخصصًا قبل إقفال السنة." });
  if (x.provision_needed > 1000 && x.provision_booked < x.provision_needed * 0.5)
    c.push({ level: "warn", text: `فواتير عملاء متأخرة أكثر من 90 يومًا تستدعي مخصص ديون مشكوك فيها بنحو ${k(x.provision_needed)} ر.س، والمقيد ${k(x.provision_booked)} ر.س فقط.` });
  return c;
}
