import { r2 } from "@/lib/fmt";

/**
 * The profit-and-cash page's reasoning, kept pure so it runs in the browser and is tested:
 *  - the waterfall from sales down to net profit, with the expenses split by heading
 *  - why profit changed against the period before (volume, margin, each expense heading, other income)
 *  - which product earns money and why a product loses
 *  - where the company's money is now (cash, receivables, stock, less what it owes)
 */
export type PL = { sales: number; cogs: number; gross: number; opex: number; other_income: number; net: number };
export type CatAmt = { cat: string; label: string; color: string; amount: number; prev: number };

const k = (n: number) => Math.round(Math.abs(n)).toLocaleString("en-US");
const p1 = (n: number) => `${(Math.round(n * 10) / 10).toFixed(1)}%`;

/* ─── waterfall ─── */
export type Step = { key: string; label: string; amount: number; kind: "total" | "minus" | "plus"; color: string; from: number; to: number };

/** Sales → cost of goods → gross profit → each expense heading → other income → net profit. A heading the expense split misses is shown as «غير مصنفة» so the steps always add up. */
export function waterfall(x: PL, cats: CatAmt[]): Step[] {
  const out: Step[] = [];
  let run = 0;
  const total = (key: string, label: string, v: number, color: string) => { out.push({ key, label, amount: r2(v), kind: "total", color, from: 0, to: r2(v) }); run = v; };
  const move = (key: string, label: string, v: number, color: string) => {
    if (Math.abs(v) < 0.5) return;
    out.push({ key, label, amount: r2(Math.abs(v)), kind: v < 0 ? "minus" : "plus", color, from: r2(run), to: r2(run + v) }); run += v;
  };
  total("sales", "المبيعات", x.sales, "#123755");
  move("cogs", "تكلفة البضاعة", -x.cogs, "#c92f36");
  total("gross", "مجمل الربح", x.gross, "#80bbd9");
  const shown = cats.filter(c => c.amount > 0).sort((a, b) => b.amount - a.amount);
  for (const c of shown) move(`cat:${c.cat}`, c.label, -c.amount, c.color);
  move("unsorted", "مصروفات غير مصنفة", -(x.opex - shown.reduce((s, c) => s + c.amount, 0)), "#5f6b7a");
  move("other", "إيرادات أخرى", x.other_income, "#1aa865");
  total("net", "صافي الربح", x.net, x.net < 0 ? "#c92f36" : "#1aa865");
  return out;
}

/* ─── why profit changed ─── */
export type Driver = { key: string; label: string; amount: number; text: string };

/**
 * Splits the change in net profit into causes that add up exactly:
 * volume = (sales − previous sales) × previous gross margin; margin = sales × (gross margin − previous gross margin);
 * each expense heading = −(its change); other income = its change.
 */
export function profitChange(cur: PL, prev: PL | null | undefined, cats: CatAmt[]) {
  if (!prev || (prev.sales === 0 && prev.net === 0 && prev.opex === 0)) return null;
  const gmP = prev.sales ? prev.gross / prev.sales : 0, gmC = cur.sales ? cur.gross / cur.sales : 0;
  const ds = cur.sales - prev.sales;
  const ds_pct = prev.sales ? ds / prev.sales * 100 : null;
  const d: Driver[] = [];
  d.push({ key: "volume", label: ds >= 0 ? "زيادة المبيعات" : "انخفاض المبيعات", amount: r2(ds * gmP),
    text: `${ds >= 0 ? "ارتفعت" : "انخفضت"} المبيعات ${k(ds)} ر.س${ds_pct !== null ? ` (${p1(Math.abs(ds_pct))})` : ""}` });
  d.push({ key: "margin", label: gmC >= gmP ? "تحسّن هامش الربح" : "تراجع هامش الربح", amount: r2(cur.sales * (gmC - gmP)),
    text: `هامش مجمل الربح ${gmC >= gmP ? "ارتفع" : "انخفض"} من ${p1(gmP * 100)} إلى ${p1(gmC * 100)}` });
  let catSum = 0;
  for (const c of cats) {
    const ch = c.amount - c.prev; catSum += ch;
    d.push({ key: `cat:${c.cat}`, label: c.label, amount: r2(-ch), text: `${c.label} ${ch >= 0 ? "زادت" : "قلّت"} ${k(ch)} ر.س` });
  }
  const rest = cur.opex - prev.opex - catSum;
  d.push({ key: "unsorted", label: "مصروفات غير مصنفة", amount: r2(-rest), text: `مصروفات أخرى ${rest >= 0 ? "زادت" : "قلّت"} ${k(rest)} ر.س` });
  const doth = cur.other_income - prev.other_income;
  d.push({ key: "other", label: "الإيرادات الأخرى", amount: r2(doth), text: `الإيرادات الأخرى ${doth >= 0 ? "زادت" : "قلّت"} ${k(doth)} ر.س` });
  const delta = r2(cur.net - prev.net);
  const drivers = d.filter(x => Math.abs(x.amount) >= 1).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  const main = delta < 0 ? drivers.find(x => x.amount < 0) : drivers.find(x => x.amount > 0);
  const summary = Math.abs(delta) < 1 ? "صافي الربح لم يتغير تقريباً عن الفترة السابقة."
    : `${delta < 0 ? "انخفض" : "ارتفع"} صافي الربح ${k(delta)} ر.س عن الفترة السابقة${main ? `، وأكبر سبب: ${main.text} (${main.amount < 0 ? "−" : "+"}${k(main.amount)} ر.س من الربح).` : "."}`;
  return { delta, prev_net: prev.net, drivers, main: main ?? null, summary };
}

/* ─── products ─── */
export type ProdIn = { name: string; qty: number; net: number; cogs: number; gross: number; margin: number | null; cost_known: boolean };
export type PriceIn = { name: string; status: string; realized_price: number | null; avg_cost: number | null; breakeven_price: number | null };
export type ProdLine = ProdIn & {
  level: "loss" | "weak" | "ok" | "unknown"; why: string | null;
  /** its share of the operating expenses, in proportion to its sales */
  opex_share: number; after_opex: number; profit_share: number; price: number | null; cost: number | null;
};

/** Every sold product with its profit before and after its share of the expenses, most profitable first, and the reason a product loses. */
export function productProfit(rows: ProdIn[], pricing: PriceIn[], opex: number, sales: number) {
  const byName = new Map(pricing.map(p => [p.name, p]));
  const ratio = sales > 0 ? opex / sales : 0;
  const grossAll = rows.reduce((s, r) => s + Math.max(0, r.gross), 0);
  const lines: ProdLine[] = rows.filter(r => r.net !== 0 || r.qty !== 0).map(r => {
    const pr = byName.get(r.name);
    const price = r.qty > 0 ? r2(r.net / r.qty) : pr?.realized_price ?? null, cost = r.qty > 0 && r.cost_known ? r2(r.cogs / r.qty) : pr?.avg_cost ?? null;
    const opex_share = r2(r.net * ratio), after = r2(r.gross - opex_share);
    let level: ProdLine["level"] = "ok", why: string | null = null;
    if (!r.cost_known) { level = "unknown"; why = "تكلفته غير معروفة من فواتير الشراء، لذا يظهر ربحه أعلى من الحقيقي."; }
    else if (r.gross < 0) { level = "loss"; why = `يُباع بمتوسط ${k(price ?? 0)} ر.س وتكلفته ${k(cost ?? 0)} ر.س — كل وحدة تُباع بخسارة.`; }
    else if (after < 0) { level = "weak"; why = `يغطي تكلفته (هامش ${p1(r.margin ?? 0)}) لكنه لا يغطي نصيبه من المصروفات (${p1(ratio * 100)} من المبيعات).`; }
    else if (pr?.status === "below_breakeven") { level = "weak"; why = "سعر بيعه أقل من نقطة التعادل."; }
    return { ...r, level, why, opex_share, after_opex: after, profit_share: grossAll ? r2(Math.max(0, r.gross) / grossAll * 100) : 0, price, cost };
  }).sort((a, b) => b.gross - a.gross);
  const top = lines.filter(l => l.gross > 0).slice(0, 3);
  const losing = lines.filter(l => l.level === "loss");
  return {
    lines, opex_ratio: r2(ratio * 100),
    top_share: r2(top.reduce((s, l) => s + l.profit_share, 0)), top: top.map(l => l.name),
    loss: r2(losing.reduce((s, l) => s + l.gross, 0)), losing: losing.length, weak: lines.filter(l => l.level === "weak").length, unknown: lines.filter(l => l.level === "unknown").length,
  };
}

/* ─── where the money is now ─── */
export type MoneyIn = { cash: number | null; ar: number; ar_overdue: number; stock: number; ap: number; offsets: number; vat: number };
export type MoneyItem = { key: "cash" | "ar" | "stock" | "ap" | "vat"; label: string; amount: number; sign: 1 | -1; note: string };

/** What the company has now (cash, receivables, stock at cost) less what it owes (suppliers after offsets, VAT due). */
export function moneyNow(x: MoneyIn) {
  const apNet = Math.max(0, x.ap - x.offsets);
  const items: MoneyItem[] = [
    { key: "cash", label: "البنك والخزينة", amount: r2(x.cash ?? 0), sign: 1, note: x.cash === null ? "لم يُسجَّل رصيد بعد" : "متاح الآن" },
    { key: "ar", label: "لدى العملاء", amount: r2(x.ar), sign: 1, note: x.ar_overdue > 0 ? `منها ${k(x.ar_overdue)} ر.س متأخرة` : "لم يحن موعدها بعد" },
    { key: "stock", label: "في المخزون (بالتكلفة)", amount: r2(x.stock), sign: 1, note: "يتحول إلى نقد عند البيع" },
    { key: "ap", label: "للموردين بعد المقاصة", amount: r2(apNet), sign: -1, note: x.offsets > 0 ? `بعد خصم مقاصة ${k(Math.min(x.offsets, x.ap))} ر.س` : "من دفترة" },
    { key: "vat", label: "ضريبة مستحقة", amount: r2(Math.max(0, x.vat)), sign: -1, note: "للإقرار القادم" },
  ];
  const have = items.filter(i => i.sign > 0).reduce((s, i) => s + i.amount, 0), owe = items.filter(i => i.sign < 0).reduce((s, i) => s + i.amount, 0);
  // cash now vs. what is due soon: can today's cash alone pay the suppliers and the VAT?
  const quick = x.cash === null ? null : r2((x.cash ?? 0) - owe);
  return { items, have: r2(have), owe: r2(owe), net: r2(have - owe), quick };
}
