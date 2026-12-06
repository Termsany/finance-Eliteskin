import { addDays, daysBetween, r2, whole as k } from "@/lib/fmt";

/**
 * Financial statements from the general ledger (Daftra journal lines). Pure — no I/O.
 * Every account is assigned one statement line: by the owner's choice (ledger_map) or by its code in the chart of
 * accounts. Trial balance, income statement, balance sheet and cash flow (indirect method) all come from the same
 * lines, so they agree with each other by construction; the checks report anything that would break that.
 */
export type LAccount = { id: number; code: string; name: string };
export type LLine = { date: string; account_id: number; debit: number; credit: number };
export type Section = "asset" | "liability" | "equity" | "income" | "expense";
export type Flow = "operating" | "investing" | "financing";

export const LINES = {
  cash: { label: "النقدية وما في حكمها", section: "asset", flow: null },
  receivables: { label: "العملاء (ذمم مدينة)", section: "asset", flow: "operating" },
  ar_provision: { label: "مخصص الديون المشكوك فيها", section: "asset", flow: "operating" },
  inventory: { label: "المخزون", section: "asset", flow: "operating" },
  other_current_assets: { label: "عُهد وأرصدة مدينة أخرى", section: "asset", flow: "operating" },
  fixed_assets: { label: "الأصول الثابتة", section: "asset", flow: "investing" },
  accumulated_depreciation: { label: "مجمع الإهلاك", section: "asset", flow: "operating" },
  payables: { label: "الموردون (ذمم دائنة)", section: "liability", flow: "operating" },
  vat: { label: "ضريبة القيمة المضافة (صافي)", section: "liability", flow: "operating" },
  other_current_liabilities: { label: "مستحقات وأرصدة دائنة أخرى", section: "liability", flow: "operating" },
  eosb: { label: "مخصص مكافأة نهاية الخدمة", section: "liability", flow: "operating" },
  capital: { label: "رأس المال", section: "equity", flow: "financing" },
  partner: { label: "جاري الشريك", section: "equity", flow: "financing" },
  retained: { label: "أرباح مرحّلة", section: "equity", flow: "financing" },
  opening_balances: { label: "حساب الأرصدة الافتتاحية", section: "equity", flow: "financing" },
  equity_other: { label: "حقوق ملكية أخرى", section: "equity", flow: "financing" },
  revenue: { label: "المبيعات", section: "income", flow: null },
  sales_returns: { label: "مردودات وخصومات المبيعات", section: "income", flow: null },
  other_income: { label: "إيرادات أخرى", section: "income", flow: null },
  cogs: { label: "تكلفة المبيعات", section: "expense", flow: null },
  selling: { label: "مصروفات بيعية وتسويقية", section: "expense", flow: null },
  admin: { label: "مصروفات عمومية وإدارية", section: "expense", flow: null },
  depreciation: { label: "الإهلاك", section: "expense", flow: null },
  other_expense: { label: "مصروفات وخسائر أخرى", section: "expense", flow: null },
  finance_cost: { label: "تكاليف التمويل", section: "expense", flow: null },
  zakat: { label: "الزكاة", section: "expense", flow: null },
} as const satisfies Record<string, { label: string; section: Section; flow: Flow | null }>;
export type LineKey = keyof typeof LINES;
export const isLineKey = (s: string): s is LineKey => s in LINES;
const isPL = (k: LineKey) => LINES[k].section === "income" || LINES[k].section === "expense";

const OTHER_PARTY = /(أطراف|اطراف|ذمم)\s+(مدينة|دائنة)\s+(أخرى|اخرى)|مدينون\s+(آخرون|اخرون)|دائنون\s+(آخرون|اخرون)|تمارا|تابي|tamara|tabby/i;
const SELLING = /تسويق|دعاي|إعلان|اعلان|عمول|شحن|هدايا|عينات|معارض/;
/** Statement line from the chart-of-accounts code (1 assets · 2 liabilities · 3 equity · 4 revenue · 5 expenses). null = can't tell. */
export function defaultLine(a: LAccount): LineKey | null {
  const c = a.code.trim(), n = a.name;
  const dep = /إهلاك|اهلاك|استهلاك/.test(n);
  if (c.startsWith("1") && dep && /مجمع|متراكم/.test(n)) return "accumulated_depreciation";
  if (c.startsWith("1") && /مشكوك|مخصص[^،]*ديون|ديون[^،]*معدوم/.test(n)) return "ar_provision";
  if (c.startsWith("2") && /نهاية الخدمة/.test(n)) return "eosb";
  if (c.startsWith("5") && dep) return "depreciation";
  if (c.startsWith("1201") || c.startsWith("1202")) return "cash";
  if (c.startsWith("1203")) return "inventory";
  // «other debtors / creditors» and payment providers (Tamara, Tabby…) sit under customers / suppliers in Daftra's chart,
  // but they are not customers or suppliers: other current assets / liabilities, so the customers' and suppliers' totals compare like with like
  if (OTHER_PARTY.test(n) && c.startsWith("1")) return "other_current_assets";
  if (OTHER_PARTY.test(n) && c.startsWith("2")) return "other_current_liabilities";
  if (c.startsWith("1204")) return "receivables";
  if (c.startsWith("11")) return "fixed_assets";
  if (c.startsWith("1")) return "other_current_assets";
  if (c.startsWith("214")) return "opening_balances";
  if (c.startsWith("215")) return "vat";
  if (c.startsWith("221")) return "payables";
  if (c.startsWith("2")) return "other_current_liabilities";
  if (c.startsWith("31")) return "capital";
  if (c.startsWith("32")) return "retained";
  if (c.startsWith("33")) return "partner";
  if (c.startsWith("3")) return "equity_other";
  if (c.startsWith("412") || /خصم مسموح/.test(n)) return "sales_returns";
  if (c.startsWith("41")) return "revenue";
  if (c.startsWith("4")) return "other_income";
  if (/زكا/.test(n)) return "zakat";
  if (/فوائد|تمويل/.test(n)) return "finance_cost";
  // freight, customs and other costs of bringing the goods in belong to their cost — as in the invoice view (51xx = cost of sales)
  if (c.startsWith("51") && /مشتريات|شحن|جمارك|جمرك|تخليص|نقل/.test(n)) return "cogs";
  if (SELLING.test(n)) return "selling";
  if (c.startsWith("51")) return "cogs";
  if (c.startsWith("54")) return "other_expense";
  if (c.startsWith("5")) return "admin";
  return null;
}

export type TbRow = { id: number; code: string; name: string; line: LineKey | null; mapped: boolean; opening: number; debit: number; credit: number; closing: number };
/** Trial balance: per account, net balance (debit − credit) before `from`, movements in [from, to], and balance at `to`. */
export function trialBalance(accounts: LAccount[], lines: LLine[], from: string, to: string, map: Record<number, LineKey> = {}): TbRow[] {
  const acc = new Map(accounts.map(a => [a.id, a]));
  const rows = new Map<number, TbRow>();
  const row = (id: number) => {
    let r = rows.get(id);
    if (!r) { const a = acc.get(id) || { id, code: "", name: `حساب ${id} (غير موجود في دليل الحسابات)` };
      r = { id, code: a.code, name: a.name, line: map[id] ?? defaultLine(a), mapped: id in map, opening: 0, debit: 0, credit: 0, closing: 0 }; rows.set(id, r); }
    return r;
  };
  for (const l of lines) {
    if (l.date > to) continue;
    const r = row(l.account_id);
    if (l.date < from) r.opening += l.debit - l.credit; else { r.debit += l.debit; r.credit += l.credit; }
  }
  return [...rows.values()].map(r => ({ ...r, opening: r2(r.opening), debit: r2(r.debit), credit: r2(r.credit), closing: r2(r.opening + r.debit - r.credit) }))
    .filter(r => r.opening || r.debit || r.credit).sort((a, b) => a.code.localeCompare(b.code) || a.id - b.id);
}

export type Detail = { id: number; code: string; name: string; amount: number };
type Agg = Record<LineKey, { amount: number; accounts: Detail[] }>;
/** Sum per statement line. `value(r)` gives each account's amount in the statement's own sign. */
function aggregate(rows: TbRow[], value: (r: TbRow, k: LineKey) => number, keep: (k: LineKey) => boolean): Agg {
  const out = Object.fromEntries((Object.keys(LINES) as LineKey[]).map(k => [k, { amount: 0, accounts: [] as Detail[] }])) as Agg;
  for (const r of rows) {
    if (!r.line || !keep(r.line)) continue;
    const v = r2(value(r, r.line)); if (!v) continue;
    const a = out[r.line]; a.amount = r2(a.amount + v); a.accounts.push({ id: r.id, code: r.code, name: r.name, amount: v });
  }
  for (const a of Object.values(out)) a.accounts.sort((x, y) => Math.abs(y.amount) - Math.abs(x.amount));
  return out;
}
/** Credit-positive for income, liabilities and equity; debit-positive for assets and expenses. */
const natural = (k: LineKey, debitMinusCredit: number) => LINES[k].section === "asset" || LINES[k].section === "expense" ? debitMinusCredit : -debitMinusCredit;

export function incomeStatement(rows: TbRow[]) {
  const g = aggregate(rows, (r, k) => natural(k, r.debit - r.credit), isPL);
  const v = (k: LineKey) => g[k].amount;
  const net_revenue = r2(v("revenue") + v("sales_returns"));   // returns carry a debit balance, so they come in negative
  const gross = r2(net_revenue - v("cogs"));
  const operating = r2(gross - v("selling") - v("admin") - v("depreciation"));
  const before_zakat = r2(operating + v("other_income") - v("other_expense") - v("finance_cost"));
  const net = r2(before_zakat - v("zakat"));
  const pct = (x: number) => net_revenue ? r2(x / net_revenue * 100) : null;
  return { lines: g, net_revenue, gross, operating, before_zakat, net, gross_margin: pct(gross), operating_margin: pct(operating), net_margin: pct(net) };
}
export type IncomeStatement = ReturnType<typeof incomeStatement>;

/** Balance sheet at `asOf`. Profit & loss accounts become this year's profit (from `fyStart`) and, before it, retained earnings. */
export function balanceSheet(accounts: LAccount[], lines: LLine[], asOf: string, fyStart: string, map: Record<number, LineKey> = {}) {
  const rows = trialBalance(accounts, lines, fyStart, asOf, map);
  const g = aggregate(rows, (r, k) => natural(k, r.closing), k => !isPL(k));
  // P&L before this financial year that no closing entry moved to retained earnings
  const prior = r2(rows.filter(r => r.line && isPL(r.line)).reduce((s, r) => s - r.opening, 0));
  const current = r2(rows.filter(r => r.line && isPL(r.line)).reduce((s, r) => s - (r.debit - r.credit), 0));
  if (prior) { g.retained.amount = r2(g.retained.amount + prior); g.retained.accounts.push({ id: 0, code: "", name: "أرباح وخسائر سنوات سابقة (من حسابات الإيرادات والمصروفات)", amount: prior }); }
  // VAT with a debit balance is money the authority owes back — show it among the assets
  const vatAsset = g.vat.amount < 0 ? r2(-g.vat.amount) : 0;
  const sum = (s: Section) => r2((Object.keys(LINES) as LineKey[]).filter(k => LINES[k].section === s && k !== "vat").reduce((t, k) => t + g[k].amount, 0));
  const assets = r2(sum("asset") + vatAsset), liabilities = r2(sum("liability") + (vatAsset ? 0 : g.vat.amount)), equity = r2(sum("equity") + current);
  const unclassified = rows.filter(r => !r.line && r.closing);
  return { as_of: asOf, fy_start: fyStart, lines: g, vat_asset: vatAsset, current_profit: current, assets, liabilities, equity,
    difference: r2(assets - liabilities - equity), unclassified: unclassified.map(r => ({ id: r.id, code: r.code, name: r.name, balance: r.closing })) };
}
export type BalanceSheet = ReturnType<typeof balanceSheet>;

/**
 * Cash flow for [from, to], indirect method. Because every entry balances, the change in cash equals the net profit plus
 * the credit-minus-debit movement of every other balance-sheet account — so nothing is estimated.
 */
export function cashFlow(rows: TbRow[]) {
  const pl = r2(rows.filter(r => r.line && isPL(r.line)).reduce((s, r) => s + r.credit - r.debit, 0));
  const g = aggregate(rows, (r) => r.credit - r.debit, k => !isPL(k) && k !== "cash");
  const unc = r2(rows.filter(r => !r.line).reduce((s, r) => s + r.credit - r.debit, 0));
  const keys = (f: Flow) => (Object.keys(LINES) as LineKey[]).filter(k => LINES[k].flow === f);
  const total = (f: Flow) => r2(keys(f).reduce((s, k) => s + g[k].amount, 0));
  const operating = r2(pl + total("operating") + unc), investing = total("investing"), financing = total("financing");
  const cash = rows.filter(r => r.line === "cash");
  const opening = r2(cash.reduce((s, r) => s + r.opening, 0)), closing = r2(cash.reduce((s, r) => s + r.closing, 0));
  const net = r2(operating + investing + financing);
  return { net_profit: pl, lines: g, unclassified: unc, operating, investing, financing, net, opening, closing, difference: r2(opening + net - closing),
    cash_accounts: cash.map(r => ({ id: r.id, code: r.code, name: r.name, opening: r.opening, closing: r.closing })) };
}
export type CashFlow = ReturnType<typeof cashFlow>;

/** First day of the financial year that contains `d`, for a year starting in month `m` (1–12). */
export function fyStartOf(d: string, m = 1) {
  const y = Number(d.slice(0, 4)), mo = Number(d.slice(5, 7));
  return `${mo >= m ? y : y - 1}-${String(m).padStart(2, "0")}-01`;
}
/** The period of the same length right before [from, to]. */
export function priorPeriod(from: string, to: string): [string, string] {
  const end = addDays(from, -1);
  return [addDays(end, -daysBetween(from, to)), end];
}

export type Check = { level: "danger" | "warn" | "info"; text: string };
/** Everything the owner needs: the three statements for [from, to] with the period before it, the trial balance and the checks. */
export function statements(accounts: LAccount[], lines: LLine[], from: string, to: string, map: Record<number, LineKey> = {}, fyMonth = 1) {
  const tb = trialBalance(accounts, lines, from, to, map);
  const [pf, pt] = priorPeriod(from, to);
  const ptb = trialBalance(accounts, lines, pf, pt, map);
  const bs = balanceSheet(accounts, lines, to, fyStartOf(to, fyMonth), map);
  const bsOpen = balanceSheet(accounts, lines, addDays(from, -1), fyStartOf(addDays(from, -1), fyMonth), map);
  const is = incomeStatement(tb), cf = cashFlow(tb);
  const totals = { opening: r2(tb.reduce((s, r) => s + r.opening, 0)), debit: r2(tb.reduce((s, r) => s + r.debit, 0)), credit: r2(tb.reduce((s, r) => s + r.credit, 0)), closing: r2(tb.reduce((s, r) => s + r.closing, 0)) };
  const checks: Check[] = [];
  if (Math.abs(totals.debit - totals.credit) > 0.05 || Math.abs(totals.closing) > 0.05)
    checks.push({ level: "danger", text: `ميزان المراجعة غير متزن: المدين ${k(totals.debit)} والدائن ${k(totals.credit)}. يوجد قيد ناقص الطرف في دفترة.` });
  if (bs.unclassified.length) checks.push({ level: "danger", text: `${bs.unclassified.length} حساب غير مصنّف في أي قائمة (${bs.unclassified.slice(0, 3).map(a => a.name).join("، ")}). اختر له بندًا من ميزان المراجعة.` });
  if (Math.abs(bs.difference) > 0.05) checks.push({ level: "danger", text: `المركز المالي غير متوازن بفرق ${k(bs.difference)} ر.س.` });
  if (Math.abs(cf.difference) > 0.05) checks.push({ level: "danger", text: `التدفقات النقدية مختلفة عن حركة النقدية الفعلية بـ ${k(cf.difference)} ر.س.` });
  const ob = bs.lines.opening_balances.amount;
  if (Math.abs(ob) >= 1) checks.push({ level: "warn", text: `رصيد حساب الأرصدة الافتتاحية ${k(ob)} ر.س، والمفترض أن يكون صفرًا بعد توزيع الأرصدة الافتتاحية على حساباتها (رأس المال، الأرباح المرحّلة…). اتفق مع المحاسب على القيد.` });
  for (const c of cf.cash_accounts) if (c.closing < -1) checks.push({ level: "danger", text: `${c.name} رصيده سالب (${k(c.closing)} ر.س) — وهذا غير ممكن في خزينة أو بنك، ما يعني وجود قبض غير مسجّل أو صرف مسجّل مرتين.` });
  if (bs.lines.inventory.amount < -1) checks.push({ level: "danger", text: `رصيد المخزون سالب (${k(bs.lines.inventory.amount)} ر.س) — يوجد بيع دون فاتورة شراء أو جرد غير مسجّل.` });
  if (!tb.some(r => r.line === "cogs" && r.debit > 0) && is.lines.revenue.amount > 0) checks.push({ level: "warn", text: "توجد مبيعات دون تكلفة مبيعات في الفترة — فيظهر مجمل الربح أعلى من حقيقته." });
  return { period: { from, to }, prior: { from: pf, to: pt }, trial_balance: { rows: tb, totals }, income: is, income_prior: incomeStatement(ptb),
    balance: bs, balance_open: bsOpen, cash_flow: cf, checks, lines: LINES };
}
export type Statements = ReturnType<typeof statements>;
