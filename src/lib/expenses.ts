/**
 * Daftra expenses, read for the owner: which heading each account belongs to, where the money goes,
 * what recurs every month, and what deserves a look. Pure — the page runs it in the browser on every filter.
 */
import type { Treatment } from "@/lib/finance";
import { addMonths, daysBetween as days, monthEnd as last, monthLabel as mName, r2, whole as k } from "@/lib/fmt";

export type CatKey = "salaries" | "rent" | "marketing" | "samples" | "travel" | "shipping" | "fees" | "other";
export const CATS: Record<CatKey, { label: string; color: string; icon: string }> = {
  salaries: { label: "الرواتب والأجور", color: "#09233d", icon: "reps" },
  rent: { label: "الإيجار والمرافق", color: "#2c6f97", icon: "clinic" },
  marketing: { label: "التسويق والفعاليات", color: "#c8a56a", icon: "events" },
  samples: { label: "العينات والهدايا", color: "#80bbd9", icon: "gift" },
  travel: { label: "السفر والتنقل", color: "#7a6aa8", icon: "travel" },
  shipping: { label: "الشحن والتوصيل", color: "#8e6c3a", icon: "products" },
  fees: { label: "الرسوم الحكومية والبنكية", color: "#b42318", icon: "receipt" },
  other: { label: "مصروفات أخرى", color: "#8a93a0", icon: "wallet" },
};
export const CAT_KEYS = Object.keys(CATS) as CatKey[];
export const isCat = (k: unknown): k is CatKey => typeof k === "string" && k in CATS;

// Checked in this order: a bank fee is a fee before "عمولة" makes it pay, and an allowance is pay before "نقل" makes it shipping.
const RULES: Array<[CatKey, RegExp]> = [
  ["fees", /بنك|بنكي|مصرف/i],
  ["salaries", /رواتب|راتب|أجور|اجور|أجر|بدل|تأمينات|تامينات|gosi|مكافأ|مكافا|حوافز|حافز|عمول|نهاية الخدمة|إجازات|اجازات|موظف/i],
  ["samples", /عين|هدايا|هدية|samples?/i],
  ["marketing", /تسويق|دعاي|إعلان|اعلان|فعالي|معارض|معرض|مؤتمر|رعاية|حملات|سوشيال|marketing/i],
  ["shipping", /شحن|توصيل|نقل|بريد|أرامكس|ارامكس|سمسا|aramex|smsa|dhl/i],
  ["travel", /سفر|تذاكر|طيران|فندق|فنادق|تنقل|مواصلات|وقود|بنزين|محروقات|سيار|انتقال/i],
  ["rent", /إيجار|ايجار|كهرباء|مياه|إنترنت|انترنت|اتصالات|هاتف|جوال|مكتب|مرافق|صيانة|نظافة|ضيافة|قرطاسية/i],
  ["fees", /رسوم|حكومي|تأشير|تاشير|إقامة|اقامة|جوازات|بلدية|غرفة|ترخيص|تراخيص|اشتراك|زكاة|قوى|مقيم|غرامات|غرامة/i],
];
/** The heading an account name (or an entry's description) most likely belongs to. */
export function suggestCategory(text: string): CatKey {
  for (const [k, re] of RULES) if (re.test(text || "")) return k;
  return "other";
}

export type XEntry = { id: number; date: string; amount: number; tax: number; account_id: number | null; account: string; code: string;
  vendor: string; note: string; treatment: Treatment; cat: CatKey; part?: number; parts?: number };
export type Filter = { cat?: CatKey; vendor?: string; account?: number | null; ids?: number[] };
export type Alert = { kind: "spike" | "duplicate" | "new" | "missing" | "review"; level: "danger" | "warn" | "info"; title: string; text: string; filter?: Filter; amount: number };
export type Recurring = { account_id: number | null; account: string; cat: CatKey; monthly: number; day: number; months: number };

const month = (d: string) => d.slice(0, 7);
const DAY = 864e5;
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export function monthsOf(from: string, to: string) { const out: string[] = []; for (let m = month(from); m <= month(to) && out.length < 240; m = addMonths(m, 1)) out.push(m); return out; }
const acctKey = (e: Pick<XEntry, "account_id">) => String(e.account_id ?? "none");

/** The period of the same length right before [from, to]. */
export function previousRange(from: string, to: string): [string, string] {
  // whole calendar months compare with the same number of whole months before
  if (from.endsWith("-01") && to === last(month(to))) { const n = monthsOf(from, to).length, s = addMonths(month(from), -n); return [`${s}-01`, last(addMonths(month(from), -1))]; }
  const len = days(from, to) + 1, end = new Date(Date.parse(`${from}T00:00:00Z`) - DAY), start = new Date(end.getTime() - (len - 1) * DAY);
  return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)];
}

/**
 * Accounts that show up nearly every month: the floor the company pays whatever it sells.
 * Looks at up to six closed months before `today`'s month (at least three are needed).
 */
export function recurring(entries: XEntry[], today: string): { list: Recurring[]; floor: number; months: string[]; avg: number } {
  const cur = month(today), first = entries.reduce((m, e) => e.date < m ? e.date : m, today);
  const months = Array.from({ length: 6 }, (_, i) => addMonths(cur, i - 6)).filter(m => m >= month(first));
  if (months.length < 3) return { list: [], floor: 0, months, avg: 0 };
  const set = new Set(months), need = Math.max(3, Math.ceil(months.length * 0.75));
  const by = new Map<string, { e: XEntry; per: Map<string, number>; days: number[] }>();
  let total = 0;
  for (const e of entries) {
    if (e.treatment !== "opex" || !set.has(month(e.date))) continue;
    total += e.amount;
    const x = by.get(acctKey(e)) || by.set(acctKey(e), { e, per: new Map(), days: [] }).get(acctKey(e))!;
    x.per.set(month(e.date), (x.per.get(month(e.date)) || 0) + e.amount); x.days.push(Number(e.date.slice(8, 10)));
  }
  const list = [...by.values()].filter(x => x.per.size >= need).map(x => ({ account_id: x.e.account_id, account: x.e.account, cat: x.e.cat,
    monthly: r2(median([...x.per.values()])), day: Math.round(median(x.days)), months: x.per.size })).sort((a, b) => b.monthly - a.monthly);
  return { list, floor: r2(list.reduce((s, r) => s + r.monthly, 0)), months, avg: r2(total / months.length) };
}

export type SalesByMonth = Record<string, number>;
const sum = (xs: XEntry[]) => r2(xs.reduce((s, e) => s + e.amount, 0));
const match = (e: XEntry, f: Filter) => (!f.cat || e.cat === f.cat) && (f.vendor === undefined || e.vendor === f.vendor)
  && (f.account === undefined || e.account_id === f.account) && (!f.ids || f.ids.includes(e.id));

/** Everything the expenses page shows for [from, to], with `f` narrowing the lists (not the headline). */
export function analyze(all: XEntry[], from: string, to: string, today: string, sales: SalesByMonth, f: Filter = {}) {
  const inR = (e: XEntry) => e.date >= from && e.date <= to;
  const [pf, pt] = previousRange(from, to);
  const range = all.filter(inR), opex = range.filter(e => e.treatment === "opex");
  const prevOpex = all.filter(e => e.treatment === "opex" && e.date >= pf && e.date <= pt);
  const total = sum(opex), prev = sum(prevOpex), hasPrev = all.some(e => e.date < from);
  const months = monthsOf(from, to);
  // sales are known by month: a month the range covers in part counts by its share of days
  const part = (m: string) => {
    const last = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
    const a = from > `${m}-01` ? Number(from.slice(8, 10)) : 1, b = to.slice(0, 7) === m ? Number(to.slice(8, 10)) : last;
    return Math.max(0, Math.min(1, (b - a + 1) / last));
  };
  const salesIn = r2(months.reduce((s, m) => s + (sales[m] || 0) * part(m), 0)), monthsEq = months.reduce((s, m) => s + part(m), 0);

  const byCat = CAT_KEYS.map(cat => {
    const xs = opex.filter(e => e.cat === cat), amount = sum(xs), before = sum(prevOpex.filter(e => e.cat === cat));
    const acc = new Map<string, { account_id: number | null; account: string; code: string; amount: number; n: number }>();
    for (const e of xs) { const a = acc.get(acctKey(e)) || acc.set(acctKey(e), { account_id: e.account_id, account: e.account, code: e.code, amount: 0, n: 0 }).get(acctKey(e))!; a.amount += e.amount; a.n++; }
    return { cat, amount, n: xs.length, share: total ? r2(amount / total * 100) : 0, prev: before, delta: hasPrev ? r2(amount - before) : null,
      of_sales: salesIn ? r2(amount / salesIn * 100) : null,
      accounts: [...acc.values()].map(a => ({ ...a, amount: r2(a.amount) })).sort((a, b) => b.amount - a.amount) };
  }).filter(c => c.amount > 0 || c.prev > 0).sort((a, b) => b.amount - a.amount);

  // 12 months ending with the period, so a one-month view still shows its context
  const trendMonths = Array.from({ length: 12 }, (_, i) => addMonths(month(to), i - 11)).filter(m => all.some(e => month(e.date) <= m));   // from the first month with an expense
  const trend = trendMonths.map(m => {
    const xs = all.filter(e => e.treatment === "opex" && month(e.date) === m && match(e, { ...f, ids: undefined }));
    const row: Record<string, number | string | boolean> = { m, total: sum(xs), sales: r2(sales[m] || 0), in: months.includes(m) };
    for (const c of CAT_KEYS) row[c] = sum(xs.filter(e => e.cat === c));
    return row;
  });

  // each heading month by month (operating expenses only, whatever the list is narrowed to); a month well above the heading's usual is marked
  const table = (() => {
    const rows = CAT_KEYS.map(cat => {
      const amounts = trendMonths.map(m => sum(all.filter(e => e.treatment === "opex" && e.cat === cat && month(e.date) === m)));
      const cells = amounts.map((amount, i) => {
        const others = amounts.filter((v, j) => j !== i && v > 0), usual = median(others);
        return { m: trendMonths[i], amount, high: others.length >= 3 && amount > usual * 1.5 && amount - usual >= 100 };
      });
      return { cat, cells, total: r2(amounts.reduce((x, y) => x + y, 0)) };
    }).filter(r => r.cells.some(c => c.amount !== 0)).sort((x, y) => y.total - x.total);
    return { months: trendMonths, rows, totals: trendMonths.map((_, i) => r2(rows.reduce((x, r) => x + r.cells[i].amount, 0))) };
  })();

  const vend = new Map<string, { vendor: string; amount: number; n: number; cats: Set<CatKey> }>();
  for (const e of opex) { if (!e.vendor) continue; const v = vend.get(e.vendor) || vend.set(e.vendor, { vendor: e.vendor, amount: 0, n: 0, cats: new Set() }).get(e.vendor)!; v.amount += e.amount; v.n++; v.cats.add(e.cat); }
  const vendors = [...vend.values()].map(v => ({ vendor: v.vendor, amount: r2(v.amount), n: v.n, share: total ? r2(v.amount / total * 100) : 0, cats: [...v.cats] })).sort((a, b) => b.amount - a.amount);

  // every expense account in the period (operating and cost of sales), largest first: the whole of what was spent
  const accMap = new Map<string, { account_id: number | null; account: string; code: string; treatment: Treatment; cat: CatKey; amount: number; n: number }>();
  for (const e of range) {
    if (e.treatment === "exclude") continue;
    const key = `${acctKey(e)}:${e.treatment}`;
    const x = accMap.get(key) || accMap.set(key, { account_id: e.account_id, account: e.account, code: e.code, treatment: e.treatment, cat: e.cat, amount: 0, n: 0 }).get(key)!;
    x.amount += e.amount; x.n++;
  }
  const spentTotal = sum(range.filter(e => e.treatment !== "exclude"));
  const accounts = [...accMap.values()].filter(x => Math.abs(x.amount) >= 0.01)
    .map(x => ({ ...x, amount: r2(x.amount), share: spentTotal ? r2(x.amount / spentTotal * 100) : 0 })).sort((a, b) => b.amount - a.amount);
  const exAcc = new Map<string, { account_id: number | null; account: string; code: string; amount: number; n: number }>();
  for (const e of range) if (e.treatment === "exclude") { const x = exAcc.get(acctKey(e)) || exAcc.set(acctKey(e), { account_id: e.account_id, account: e.account, code: e.code, amount: 0, n: 0 }).get(acctKey(e))!; x.amount += e.amount; x.n++; }
  const excludedAccounts = [...exAcc.values()].map(x => ({ ...x, amount: r2(x.amount) })).sort((a, b) => b.amount - a.amount);

  const rec = recurring(all, today);
  const cogs = sum(range.filter(e => e.treatment === "cogs")), excluded = sum(range.filter(e => e.treatment === "exclude"));
  // the page follows operating expenses: cost of sales and left-out entries are listed only when their own account is opened
  const list = range.filter(e => match(e, f) && (e.treatment === "opex" || f.account !== undefined)).sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);

  return {
    total, prev, delta: hasPrev ? r2(total - prev) : null, delta_pct: hasPrev && prev ? r2((total - prev) / prev * 100) : null,
    months: months.length, monthly_avg: r2(total / Math.max(1, monthsEq)), sales: salesIn, of_sales: salesIn ? r2(total / salesIn * 100) : null,
    n: opex.length, cogs, excluded, byCat, table, spent: spentTotal, accounts, cogs_accounts: accounts.filter(x => x.treatment === "cogs"), excluded_accounts: excludedAccounts, trend, vendors, recurring: rec, list, list_total: sum(list.filter(e => e.treatment === "opex")),
    alerts: alerts(all, range, from, to, today, total, rec.list),
  };
}

/** What deserves a look in the period, most serious first. */
export function alerts(all: XEntry[], range: XEntry[], from: string, to: string, today: string, total: number, rec: Recurring[]): Alert[] {
  const out: Alert[] = [], opex = range.filter(e => e.treatment === "opex"), focus = month(to) > month(today) ? month(today) : month(to);
  const firstM = all.reduce((m, e) => month(e.date) < m ? month(e.date) : m, focus);

  // 1) a heading well above its last three months
  const prior = [1, 2, 3].map(i => addMonths(focus, -i)).filter(m => m >= firstM);
  if (prior.length >= 2) for (const cat of CAT_KEYS) {
    const inM = (m: string) => all.filter(e => e.treatment === "opex" && e.cat === cat && month(e.date) === m).reduce((s, e) => s + e.amount, 0);
    const now = inM(focus), avg = prior.reduce((s, m) => s + inM(m), 0) / prior.length;
    if (now > avg * 1.3 && now - avg >= 1000)
      out.push({ kind: "spike", level: now > avg * 2 ? "danger" : "warn", amount: r2(now - avg), filter: { cat },
        title: `${CATS[cat].label}: ${k(now)} ر.س في ${mName(focus)}`, text: `أعلى من متوسط الأشهر الثلاثة السابقة (${k(avg)} ر.س) بمقدار ${k(now - avg)} ر.س${month(today) === focus ? "، والشهر لم ينتهِ بعد" : ""}.` });
  }

  // 2) the same amount to the same party within three days
  const seen = new Set<number>(), cand = range.filter(e => e.treatment !== "exclude" && e.amount >= 100).sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 0; i < cand.length; i++) {
    const a = cand[i]; if (seen.has(a.id)) continue;
    const who = (e: XEntry) => e.vendor ? `v:${e.vendor}` : `a:${acctKey(e)}:${e.note}`;
    const twins = cand.slice(i + 1).filter(b => !seen.has(b.id) && b.id !== a.id && Math.abs(b.amount - a.amount) < 0.01 && who(b) === who(a) && days(a.date, b.date) <= 3);
    if (!twins.length) continue;
    [a, ...twins].forEach(e => seen.add(e.id));
    out.push({ kind: "duplicate", level: "warn", amount: r2(a.amount * twins.length), filter: { ids: [a.id, ...twins.map(t => t.id)] },
      title: `قيد قد يكون مكرراً: ${k(a.amount)} ر.س × ${twins.length + 1}`, text: `${a.vendor || a.account}${a.note ? ` — ${a.note}` : ""}، بين ${a.date} و${twins[twins.length - 1].date}. تحقّق في دفترة من أنه ليس مسجلاً مرتين.` });
  }

  // 3) an account or a party paid for the first time
  if (all.some(e => e.date < from)) {
    const before = all.filter(e => e.date < from), accB = new Set(before.map(acctKey)), venB = new Set(before.map(e => e.vendor));
    const fresh = (key: (e: XEntry) => string, known: Set<string>) => { const m = new Map<string, XEntry[]>(); for (const e of opex) if (key(e) && !known.has(key(e))) (m.get(key(e)) || m.set(key(e), []).get(key(e))!).push(e); return [...m.values()]; };
    for (const xs of fresh(acctKey, accB)) { const amt = sum(xs); if (amt >= 500) out.push({ kind: "new", level: "info", amount: amt, filter: { account: xs[0].account_id },
      title: `حساب جديد: ${xs[0].account}`, text: `أول مرة يُصرف عليه — ${k(amt)} ر.س في ${xs.length} ${xs.length === 1 ? "قيد" : "قيود"}. تأكد من أن بنده (${CATS[xs[0].cat].label}) صحيح.` }); }
    for (const xs of fresh(e => e.vendor, venB)) { const amt = sum(xs); if (amt >= 500) out.push({ kind: "new", level: "info", amount: amt, filter: { vendor: xs[0].vendor },
      title: `جهة جديدة: ${xs[0].vendor}`, text: `أول تعامل معها — ${k(amt)} ر.س.` }); }
  }

  // 4) a monthly expense that has not been recorded yet
  const dayNow = Number(today.slice(8, 10));
  for (const r of rec) {
    const has = all.some(e => e.treatment === "opex" && acctKey(e) === String(r.account_id ?? "none") && month(e.date) === focus);
    const late = focus < month(today) || dayNow > r.day + 5;
    if (!has && late) out.push({ kind: "missing", level: "info", amount: r.monthly, filter: { account: r.account_id },
      title: `${r.account}: لم يُسجَّل في ${mName(focus)}`, text: `يتكرر شهرياً بنحو ${k(r.monthly)} ر.س، ويُسجَّل عادةً حوالي يوم ${r.day}. ربما لم يُدخَل في دفترة بعد.` });
  }

  // 5) money left out of the expenses that may belong in them
  const ex = new Map<string, XEntry[]>(); for (const e of range) if (e.treatment === "exclude") (ex.get(acctKey(e)) || ex.set(acctKey(e), []).get(acctKey(e))!).push(e);
  for (const xs of ex.values()) { const amt = sum(xs); if (amt >= Math.max(5000, total * 0.05)) out.push({ kind: "review", level: "info", amount: amt, filter: { account: xs[0].account_id },
    title: `مستبعد من المصروفات: ${xs[0].account} (${k(amt)} ر.س)`, text: `حسابه في دليل الحسابات ليس من حسابات المصروفات (${xs[0].code || "بلا رمز"}). إن كان مصروفاً فعلاً فغيّر معاملته.` }); }
  const loose = sum(range.filter(e => e.treatment === "opex" && e.account_id === null));
  if (loose >= 100) out.push({ kind: "review", level: "info", amount: loose, filter: { account: null },
    title: `مصروفات بلا حساب في دفترة: ${k(loose)} ر.س`, text: "حُسبت مصروفاً تشغيلياً، ووُزِّعت على البنود من بيانها. الأدق أن يُحدَّد لها حساب في دفترة." });

  const rank = { danger: 0, warn: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level] || b.amount - a.amount);
}
