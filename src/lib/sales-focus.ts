/**
 * «أين نركّز البيع»: from the last 12 months of invoice lines and the real profit of the same months, one action for each customer
 * that needs one, and the products worth pushing or reviewing. Pure: the loader gathers the inputs.
 */
import type { ProfitLine } from "@/lib/finance";
import type { ProfitRow } from "@/lib/profitability";
import { rateCustomer } from "@/lib/fin-rating";

export type Kind = "lapsed" | "push" | "tighten" | "review";
export const KINDS: Record<Kind, { title: string; hint: string }> = {
  lapsed: { title: "انقطع عن الشراء", hint: "عميل منتظم تجاوز موعد طلبه المعتاد بكثير." },
  push: { title: "ادفعوا البيع إليه", hint: "ربحه الحقيقي أعلى من متوسط الشركة ويدفع سريعاً، لكن مشترياته الأخيرة دون معدّله." },
  tighten: { title: "شدّدوا شروط الآجل", hint: "يتأخر في الدفع، والتأخير يكلّف الشركة تكلفة أموال." },
  review: { title: "راجعوا السعر أو الحوافز", hint: "لا يترك بيعه ربحاً كافياً بعد العينات والحوافز والعمولة." },
};
/** A regular customer: at least this many orders in the 12 months. */
export const REGULAR_ORDERS = 3;
/** Lapsed: more than this many times the customer's usual interval since the last order, and never less than `LAPSE_MIN_DAYS`. */
export const LAPSE_FACTOR = 2, LAPSE_MIN_DAYS = 45;
/** Push: pays within this many days on average, and the last 3 months are this share or less of the customer's usual pace. */
export const PUSH_DAYS = 60, PUSH_SHARE = 0.8;
/** Tighten: pays after this many days on average, or has an unpaid invoice overdue more than `OVERDUE_DAYS`. */
export const TIGHT_DAYS = 90, OVERDUE_DAYS = 60;

export type FocusIn = {
  today: string;
  /** invoice lines of the last 12 months (from computeFinance) */
  lines: ProfitLine[];
  /** real profit of the same 12 months */
  clients: ProfitRow[]; products: ProfitRow[];
  /** sales invoices and client payments, to rate how a customer pays (suggested credit limit) */
  sales: Array<{ id: number; date: string; total: number; refund: number; party_id: number | null }>;
  payments: Array<{ date: string; amount: number; client_id: number | null }>;
  /** unpaid invoices; `days` = days past due */
  open: Array<{ party_id: number | null; party: string; unpaid: number; days: number }>;
  /** product key → stock cover in months at the recent pace (null: no recent sales) */
  cover: Record<string, number | null>;
  /** product key → rep who owns it in «الميدان» */
  owners: Record<string, string>;
};

export type CustomerFocus = {
  key: string; name: string; kind: Kind;
  /** the value at stake, riyals: monthly profit stopped, profit of the missing sales, cost of the delay, or the loss */
  value: number;
  /** the reason in numbers, one sentence */
  why: string;
  /** what to tell the rep */
  todo: string;
  last_order: string | null;
  /** products to offer (push), with their reps */
  offer: Array<{ name: string; rep: string | null; margin: number }>;
  /** reps who own the products this customer buys, the biggest first */
  reps: string[];
  suggested_credit: number | null;
};
export type ProductFocus = { key: string; name: string; rep: string | null; margin: number | null; net: number; profit: number; why: string };

const DAY = 864e5;
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const r0 = (n: number) => Math.round(n);
const r1 = (n: number) => Math.round(n * 10) / 10;
const k = (n: number) => Math.round(n).toLocaleString("en-US");
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const clientKey = (l: { client_id: number | null; client: string }) => l.client_id !== null ? `c${l.client_id}` : `n${l.client}`;

export function salesFocus(x: FocusIn) {
  const from = addDays(x.today, -364), recent = addDays(x.today, -89);
  const lines = x.lines.filter(l => l.date >= from && l.date <= x.today);
  const total = x.clients.reduce((a, r) => ({ net: a.net + r.net, profit: a.profit + r.profit }), { net: 0, profit: 0 });
  const avgMargin = total.net > 0 ? total.profit / total.net * 100 : 0;

  // ── each customer's orders, recent sales and products
  type C = { dates: Set<string>; net: number; recent: number; first: string; last: string; products: Map<string, number> };
  const byClient = new Map<string, C>();
  for (const l of lines) {
    const ck = clientKey(l), c = byClient.get(ck) || byClient.set(ck, { dates: new Set(), net: 0, recent: 0, first: l.date, last: l.date, products: new Map() }).get(ck)!;
    c.dates.add(l.date); c.net += l.net; if (l.date >= recent) c.recent += l.net;
    if (l.date < c.first) c.first = l.date; if (l.date > c.last) c.last = l.date;
    c.products.set(l.key, (c.products.get(l.key) || 0) + l.net);
  }

  // the products with the best real margin, to offer to customers who don't buy them yet
  const best = x.products.filter(p => p.level === "ok" && p.margin !== null && p.margin > avgMargin && p.net > 0 && p.cost_known)
    .sort((a, b) => b.margin! - a.margin!);
  const rep = (key: string) => x.owners[key] || null;

  const out: CustomerFocus[] = [];
  for (const row of x.clients) {
    const c = byClient.get(row.key);
    if (!c || row.net <= 0) continue;
    const id = row.key.startsWith("c") ? Number(row.key.slice(1)) : null;
    const reps = [...new Set([...c.products.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => rep(p)).filter((r): r is string => !!r))];
    const base = { key: row.key, name: row.name, last_order: c.last, offer: [] as CustomerFocus["offer"], reps, suggested_credit: null as number | null };

    // 1) lapsed: a regular customer well past their usual interval
    const dates = [...c.dates].sort();
    if (dates.length >= REGULAR_ORDERS && row.profit > 0) {
      const gaps = dates.slice(1).map((d, i) => days(dates[i], d)), usual = Math.max(1, median(gaps)), since = days(c.last, x.today);
      if (since > Math.max(LAPSE_FACTOR * usual, LAPSE_MIN_DAYS)) {
        const monthly = row.profit / 12;
        out.push({ ...base, kind: "lapsed", value: r0(monthly),
          why: `يطلب عادةً كل ${r0(usual)} يوماً، ولم يطلب منذ ${since} يوماً (آخر طلب ${c.last}). كان يترك ${k(monthly)} ر.س ربحاً حقيقياً في الشهر.`,
          todo: "زيارة أو اتصال لمعرفة سبب التوقف واستعادة الطلب." });
        continue;
      }
    }

    // 2) review: loses money, or doesn't cover its share of the overheads
    if (row.level === "loss" || row.level === "weak") {
      const inc = ([["العينات", row.samples], ["حوافز الاتفاقيات", row.deals], ["العمولة", row.comm], ["مصروفات الترويج", row.promo]] as const)
        .filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
      out.push({ ...base, kind: "review", value: r0(row.level === "loss" ? -row.profit : Math.max(0, row.net * avgMargin / 100 - row.profit)),
        why: `${row.why}${inc ? ` أكبر بنود الحوافز عليه: ${inc[0]} ${k(inc[1])} ر.س.` : ""}`,
        todo: row.level === "loss" ? "إيقاف الخصم الإضافي أو تقليل العينات والحوافز حتى يعود رابحاً." : "رفع السعر تدريجياً أو ربط الحوافز بكمية أكبر." });
      continue;
    }

    // 3) tighten: slow to pay, or has old overdue money
    const late = id === null ? [] : x.open.filter(o => o.party_id === id && o.days > OVERDUE_DAYS);
    const lateSum = late.reduce((t, o) => t + o.unpaid, 0), oldest = Math.max(0, ...late.map(o => o.days));
    if ((row.days !== null && row.days > TIGHT_DAYS) || lateSum > 0) {
      const rate = id === null ? null : rateCustomer(
        x.sales.filter(d => d.party_id === id).map(d => ({ id: d.id, date: d.date, total: Math.max(0, d.total - d.refund) })),
        x.payments.filter(p => p.client_id === id).map(p => ({ date: p.date, amount: p.amount, invoice_id: null })));
      const parts = [row.days !== null ? `يدفع بعد ${row.days} يوماً في المتوسط` : "", lateSum > 0 ? `عليه ${k(lateSum)} ر.س متأخرة منذ ${oldest} يوماً` : ""].filter(Boolean);
      out.push({ ...base, kind: "tighten", value: r0(row.money), suggested_credit: rate?.suggested_credit ?? null,
        why: `${parts.join("، و")}. كلّف التأخير ${k(row.money)} ر.س من تكلفة الأموال خلال السنة.`,
        todo: `${lateSum > 0 ? "تحصيل المتأخر قبل أي طلب جديد" : "تقصير مدة الآجل"}${rate?.suggested_credit ? `، وحدّ ائتمان لا يتجاوز ${k(rate.suggested_credit)} ر.س` : ""}.` });
      continue;
    }

    // 4) push: profitable, pays fast, but buying less lately
    const months = Math.min(12, Math.max(1, days(c.first, x.today) / 30.4));
    const usual3 = c.net / months * 3;
    if (row.margin !== null && row.margin > avgMargin && row.days !== null && row.days <= PUSH_DAYS && months >= 4 && c.recent <= usual3 * PUSH_SHARE) {
      const gap = usual3 - c.recent;
      const offer = best.filter(p => !c.products.has(p.key)).slice(0, 3).map(p => ({ name: p.name, rep: rep(p.key), margin: r1(p.margin!) }));
      out.push({ ...base, kind: "push", value: r0(gap * row.margin / 100), offer,
        why: `هامشه الحقيقي ${r1(row.margin)}% (متوسط الشركة ${r1(avgMargin)}%) ويدفع خلال ${row.days} يوماً، لكن مبيعات آخر 3 أشهر ${k(c.recent)} ر.س مقابل ${k(usual3)} ر.س في المعتاد.`,
        todo: offer.length ? `زيارة لاستعادة معدله، وعرض: ${offer.map(o => o.name).join("، ")}.` : "زيارة لاستعادة معدل مشترياته." });
    }
  }
  out.sort((a, b) => b.value - a.value);

  // ── products: worth pushing (high margin, rising, stock enough) and needing review (loss or weak)
  const prodRecent = new Map<string, number>(), prodNet = new Map<string, number>();
  for (const l of lines) { prodNet.set(l.key, (prodNet.get(l.key) || 0) + l.net); if (l.date >= recent) prodRecent.set(l.key, (prodRecent.get(l.key) || 0) + l.net); }
  const push: ProductFocus[] = [], review: ProductFocus[] = [];
  for (const p of x.products) {
    const net = prodNet.get(p.key) || 0, last3 = prodRecent.get(p.key) || 0, prev = (net - last3) / 3, cover = x.cover[p.key] ?? null;
    if (p.level === "ok" && p.cost_known && p.margin !== null && p.margin > avgMargin && net > 0 && last3 > prev && cover !== null && cover >= 1.5)
      push.push({ key: p.key, name: p.name, rep: rep(p.key), margin: p.margin, net: p.net, profit: p.profit,
        why: `هامش حقيقي ${r1(p.margin)}%، ومبيعات آخر 3 أشهر ${k(last3)} ر.س مقابل ${k(prev)} ر.س لكل 3 أشهر قبلها، والمخزون يكفي ${cover} شهراً.` });
    else if (p.level === "loss" || p.level === "weak")
      review.push({ key: p.key, name: p.name, rep: rep(p.key), margin: p.margin, net: p.net, profit: p.profit, why: p.why });
  }
  push.sort((a, b) => b.profit - a.profit); review.sort((a, b) => a.profit - b.profit);

  const count = (kd: Kind) => out.filter(c => c.kind === kd).length;
  return {
    from, to: x.today, avg_margin: Math.round(avgMargin * 10) / 10,
    customers: out, products: { push, review },
    counts: { lapsed: count("lapsed"), push: count("push"), tighten: count("tighten"), review: count("review") } as Record<Kind, number>,
  };
}
export type SalesFocus = ReturnType<typeof salesFocus>;

/** The follow-up list to send to the reps: grouped by rep (the owner of the customer's biggest product), the biggest value first. */
export function followUpText(f: SalesFocus, limit = 30) {
  const rows = f.customers.slice(0, limit);
  const by = new Map<string, CustomerFocus[]>();
  for (const c of rows) { const r = c.reps[0] || "بدون مندوب"; (by.get(r) || by.set(r, []).get(r)!).push(c); }
  const out = [`قائمة المتابعة — ${f.to}`];
  for (const [r, cs] of [...by.entries()].sort((a, b) => b[1].length - a[1].length)) {
    out.push("", `◆ ${r}`);
    cs.forEach((c, i) => out.push(`${i + 1}. ${c.name} — ${KINDS[c.kind].title}: ${c.todo}`));
  }
  if (f.products.push.length) {
    out.push("", "أصناف تستحق الدفع:");
    for (const p of f.products.push.slice(0, 5)) out.push(`• ${p.name}${p.rep ? ` (${p.rep})` : ""}`);
  }
  return out.join("\n");
}
