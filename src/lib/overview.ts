import { addDays, addMonths, monthEnd, r1, whole as k } from "@/lib/fmt";
import type { ProfitLine } from "@/lib/finance";
import { isCompanyLine } from "@/lib/commission";

/**
 * «نظرة على الشركة» on top of the summary: the month's headline and eight cards, one figure each. Pure: `overview-data.ts`
 * gathers the inputs. A comparison that the records cannot support is left out (null), never estimated.
 */
export type Tone = "good" | "warn" | "bad" | "plain";
export type CardId = "sales" | "margin" | "expenses" | "customers" | "products" | "reps" | "coverage" | "samples";
export type OverviewCard = { id: CardId; label: string; source: string; value: string | null; unit: string; chip: { text: string; tone: Tone } | null; sub: string; trend: number[] };
export type Headline = { title: string; tone: Tone; pct: number | null; day: number; days: number; push: string | null; support: string | null; note: string | null };

/** A «الميدان» product's month target, with the Daftra product it sells as (`p<id>`, null when not linked). */
export type TargetRow = { month: string; key: string | null; name: string; rep: string | null; target: number };
export type Coverage = { current: { pct: number | null; classes: Array<{ cls: string; pct: number | null }> }; previous: { pct: number | null }; closed: Array<{ month: string; pct: number | null }> };
type L = Pick<ProfitLine, "date" | "client_id" | "client" | "key" | "net">;

export const ACTIVE_DAYS = 90, MIN_COST_COVERAGE = 90;

/** The same calendar day a year earlier (29 February becomes the 28th). */
export function yearBefore(d: string) {
  const m = addMonths(d.slice(0, 7), -12), end = monthEnd(m), x = `${m}-${d.slice(8, 10)}`;
  return x > end ? end : x;
}
/** The first day the figures can be trusted from: the first sale, or the books' start when it is later. */
export function recordStart(saleDates: string[], booksStart?: string | null): string | null {
  let first: string | null = null;
  for (const d of saleDates) if (!first || d < first) first = d;
  return first && booksStart && booksStart > first ? booksStart : first;
}
const covers = (start: string | null, from: string) => !!start && start <= from;
const within = (lines: L[], from: string, to: string) => lines.filter(l => l.date >= from && l.date <= to);
function sumBy(lines: L[], key: (l: L) => string) { const m = new Map<string, number>(); for (const l of lines) m.set(key(l), (m.get(key(l)) || 0) + l.net); return m; }
/** The month-ends of the last `n` closed months, then today. */
export const checkpoints = (today: string, n = 6) => [...Array.from({ length: n }, (_, i) => monthEnd(addMonths(today.slice(0, 7), i - n))), today];

/** Customers whose purchases in the 90 days to `end` are worth something after returns. */
export function activeCustomers(lines: L[], end: string) {
  return [...sumBy(within(lines, addDays(end, 1 - ACTIVE_DAYS), end), l => l.client_id !== null ? `c${l.client_id}` : `n${l.client}`).values()].filter(v => v > 0.005).length;
}
/** Products by their sales in the 90 days to `end` against the same days a year earlier; null when last year is not on record. */
export function productGrowth(lines: L[], names: Record<string, string>, end: string, start: string | null) {
  const from = addDays(end, 1 - ACTIVE_DAYS), lyFrom = yearBefore(from);
  if (!covers(start, lyFrom)) return null;
  const now = sumBy(within(lines, from, end), l => l.key), ly = sumBy(within(lines, lyFrom, yearBefore(end)), l => l.key);
  const rows = [...new Set([...now.keys(), ...ly.keys()])].map(key => ({ key, name: names[key] || key, now: now.get(key) || 0, before: ly.get(key) || 0 })).filter(r => r.now > 0 || r.before > 0);
  const worst = rows.filter(r => r.now < r.before).sort((a, b) => (a.now - a.before) - (b.now - b.before))[0] || null;
  return { growing: rows.filter(r => r.now > r.before).length, all: rows.length, worst };
}

/**
 * Each targeted product's sales in its month up to `end`. Two «الميدان» products sold as one Daftra product share its sales
 * by their targets, so nothing is counted twice; a product with no Daftra link has unknown sales (null).
 */
export function targetSales(targets: TargetRow[], lines: L[], month: string, end: string) {
  const rows = targets.filter(t => t.month === month && t.target > 0), sold = sumBy(within(lines, `${month}-01`, end), l => l.key);
  const claimed = new Map<string, number>();
  for (const t of rows) if (t.key) claimed.set(t.key, (claimed.get(t.key) || 0) + t.target);
  return rows.map(t => ({ ...t, sales: t.key ? (sold.get(t.key) || 0) * t.target / claimed.get(t.key)! : null }));
}
/** Reps against their targets prorated by `frac`. A rep with a product whose sales are unknown cannot be judged and is counted apart; the company's own line is not a rep. */
export function repsOnTarget(rows: ReturnType<typeof targetSales>, frac: number) {
  const reps = new Map<string, { rep: string; target: number; sales: number; known: boolean }>();
  for (const r of rows) {
    if (!r.rep || isCompanyLine(r.rep)) continue;
    const x = reps.get(r.rep) || { rep: r.rep, target: 0, sales: 0, known: true };
    x.target += r.target; if (r.sales === null) x.known = false; else x.sales += r.sales;
    reps.set(r.rep, x);
  }
  const all = [...reps.values()].map(r => ({ ...r, pct: r.sales / (r.target * frac) * 100 })), judged = all.filter(r => r.known);
  const below = judged.filter(r => r.pct < 100).sort((a, b) => b.pct - a.pct);
  return { on: judged.length - below.length, all: judged.length, unknown: all.length - judged.length, nearest: below[0] || null };
}

export type OverviewIn = {
  today: string;
  /** invoice lines (returns negative) reaching back far enough for the comparisons, and the first day on record */
  lines: L[]; names: Record<string, string>; start: string | null;
  sales: { actual: number; target: number | null; expected: number | null; day: number; days: number };
  last_year: { sales: number; margin: number | null; cost_coverage: number };
  margin: number | null; cost_coverage: number;
  /** closed months, oldest first */
  months: Array<{ m: string; sales: number; gross: number; opex: number }>;
  budget: { budget: number; actual: number; expected: number } | null;
  lapsed: number | null;
  targets: TargetRow[]; targets_ok: boolean;
  /** null: «الميدان» did not answer */
  coverage: Coverage | null;
  /** measured spending on samples and promotion and the gross profit it added (90 days after against 90 before); null: not available */
  samples: { spend: number; gain: number } | null;
};

const GONE = "غير متاحة الآن";
/** The counted noun after a number: 3–10 take the plural, 11–99 the accusative, the rest (and fractions) the singular. */
const noun = (n: number, one: string, few: string, many: string) => { const t = n % 100; return Number.isInteger(n) && t >= 3 && t <= 10 ? few : Number.isInteger(n) && t >= 11 ? many : one; };
const pts = (d: number) => { const n = r1(Math.abs(d)); return `${d > 0 ? "▲" : d < 0 ? "▼" : ""} ${n} ${noun(n, "نقطة", "نقاط", "نقطة")}`.trim(); };
const sign = (d: number): Tone => d > 0 ? "good" : d < 0 ? "bad" : "plain";

export function headline(x: OverviewIn): Headline {
  const s = x.sales, frac = s.day / s.days, cur = x.today.slice(0, 7);
  const base = { day: s.day, days: s.days };
  const rows = targetSales(x.targets, x.lines, cur, x.today).filter(r => r.sales !== null).map(r => ({ name: r.name, gap: r.sales! - r.target * frac, pct: Math.round(r.sales! / (r.target * frac) * 100) }));
  const up = [...rows].sort((a, b) => b.gap - a.gap)[0], down = [...rows].sort((a, b) => a.gap - b.gap)[0];
  const push = up && up.gap >= 1 ? `${up.name}، بزيادة ${k(up.gap)} ر.س عن هدفه حتى اليوم` : null;
  const support = down && down.gap <= -1 ? `${down.name}، عند ${down.pct}% من هدفه حتى اليوم` : null;
  const crm = x.targets.filter(t => t.month === cur).reduce((t, r) => t + r.target, 0);
  const notes = [
    !crm ? "لا توجد أهداف منتجات لهذا الشهر من «الميدان»" : !x.targets_ok ? "أهداف المنتجات من آخر نسخة محفوظة؛ تعذّر تحديثها من «الميدان»" : "",
    crm && s.target && Math.abs(crm - s.target) > s.target * 0.01 ? `مجموع أهداف المنتجات في «الميدان» ${k(crm)} ر.س، وهدف الشهر هنا ${k(s.target)} ر.س` : "",
  ].filter(Boolean);
  const note = notes.join(" · ") || null;
  if (s.target === null || s.expected === null) return { ...base, title: `مبيعات الشهر حتى اليوم ${k(s.actual)} ر.س`, tone: "plain", pct: null, push, support, note };
  const gap = Math.round(s.actual - s.expected);
  return { ...base, title: gap === 0 ? "المبيعات على مسار هدف الشهر" : gap > 0 ? `متقدمون عن هدف المبيعات بـ ${k(gap)} ر.س` : `متأخرون عن هدف المبيعات بـ ${k(-gap)} ر.س`,
    tone: gap >= 0 ? "good" : "warn", pct: Math.round(s.actual / s.target * 100), push, support, note };
}

export function cards(x: OverviewIn): OverviewCard[] {
  const cur = x.today.slice(0, 7), ends = checkpoints(x.today), frac = x.sales.day / x.sales.days;
  const hasLy = covers(x.start, yearBefore(`${cur}-01`)), noLy = "لا توجد بيانات للمقارنة بالعام الماضي", lyText = "عن الفترة نفسها من العام الماضي";
  const months = x.months.filter(m => m.m < cur && covers(x.start, `${m.m}-01`)).slice(-6);
  const out: OverviewCard[] = [];

  const ly = hasLy && x.last_year.sales > 0 ? (x.sales.actual - x.last_year.sales) / x.last_year.sales * 100 : null;
  out.push({ id: "sales", label: "المبيعات هذا الشهر", source: "من دفترة", value: k(x.sales.actual), unit: "ر.س",
    chip: ly === null ? null : { text: `${ly > 0 ? "▲ " : ly < 0 ? "▼ " : ""}${Math.round(Math.abs(ly))}%`, tone: sign(ly) }, sub: ly === null ? noLy : lyText, trend: months.map(m => m.sales) });

  const costKnown = x.cost_coverage >= MIN_COST_COVERAGE, lyCost = x.last_year.cost_coverage >= MIN_COST_COVERAGE;
  const dm = x.margin !== null && hasLy && x.last_year.margin !== null && costKnown && lyCost ? r1(x.margin - x.last_year.margin) : null;
  out.push({ id: "margin", label: "هامش مجمل الربح", source: "من دفترة", value: x.margin === null ? null : `${r1(x.margin)}%`, unit: "",
    chip: dm === null ? null : { text: pts(dm), tone: sign(dm) },
    sub: x.margin === null ? "لا مبيعات هذا الشهر بعد" : dm !== null ? lyText : !costKnown ? `تكلفة ${Math.round(x.cost_coverage)}% فقط من المبيعات معروفة` : hasLy && !lyCost ? "تكلفة مبيعات العام الماضي غير مكتملة" : noLy,
    trend: months.filter(m => m.sales > 0).map(m => m.gross / m.sales * 100) });

  const b = x.budget && x.budget.budget > 0 ? x.budget : null, over = !!b && b.actual > b.budget + 0.5, fast = !!b && !over && b.actual > b.expected * 1.1;
  out.push({ id: "expenses", label: "المصروفات من الموازنة", source: "من دفترة", value: b ? `${Math.round(b.actual / b.budget * 100)}%` : null, unit: "",
    chip: b ? { text: over ? "تجاوزت الموازنة" : fast ? "أسرع من المعتاد" : "ضمن الموازنة", tone: over ? "bad" : fast ? "warn" : "good" } : null,
    sub: b ? `المتوقع حتى اليوم ${Math.round(b.expected / b.budget * 100)}%` : "لا توجد موازنة لهذا الشهر", trend: months.map(m => m.opex) });

  const ready = (e: string) => covers(x.start, addDays(e, 1 - ACTIVE_DAYS));
  const active = activeCustomers(x.lines, x.today);
  out.push({ id: "customers", label: "العملاء النشطون", source: "من دفترة", value: k(active), unit: noun(active, "عميل", "عملاء", "عميلًا"),
    chip: x.lapsed === null ? null : x.lapsed > 0 ? { text: `المتوقفون: ${x.lapsed}`, tone: "warn" } : { text: "لا متوقفين", tone: "good" },
    sub: "اشتروا خلال آخر 90 يومًا", trend: ends.filter(ready).map(e => activeCustomers(x.lines, e)) });

  const g = productGrowth(x.lines, x.names, x.today, x.start);
  out.push({ id: "products", label: "المنتجات النامية", source: "من دفترة", value: g && g.all ? String(g.growing) : null, unit: g && g.all ? `من ${g.all}` : "",
    chip: g?.worst ? { text: `▼ ${g.worst.name}`, tone: "bad" } : g && g.all ? { text: "لا تراجع", tone: "good" } : null,
    sub: !g ? noLy : g.worst ? "الأكثر تراجعًا في 90 يومًا عن العام الماضي" : "آخر 90 يومًا مقارنة بالعام الماضي",
    trend: ends.map(e => productGrowth(x.lines, x.names, e, x.start)?.growing).filter((v): v is number => v !== undefined) });

  const reps = repsOnTarget(targetSales(x.targets, x.lines, cur, x.today), frac);
  const history = months.map(m => repsOnTarget(targetSales(x.targets, x.lines, m.m, monthEnd(m.m)), 1)).filter(r => r.all > 0).map(r => r.on);
  const apart = reps.unknown ? ` · ${reps.unknown} بلا ربط بدفترة` : "";
  out.push({ id: "reps", label: "المناديب على الهدف", source: "الهدف من الميدان", value: reps.all ? String(reps.on) : null, unit: reps.all ? `من ${reps.all}` : "",
    chip: !reps.all ? null : reps.nearest ? { text: `${Math.round(reps.on / reps.all * 100)}%`, tone: "warn" } : { text: "الجميع على الهدف", tone: "good" },
    sub: !reps.all ? `لا توجد أهداف مناديب قابلة للقياس هذا الشهر${apart}` : `${reps.nearest ? `الأقرب: ${reps.nearest.rep} عند ${Math.floor(reps.nearest.pct)}%` : "حتى اليوم"}${apart}`, trend: history });

  const c = x.coverage, cp = c?.current.pct ?? null, dc = cp !== null && c?.previous.pct != null ? r1(cp - c.previous.pct) : null, a = c?.current.classes.find(q => q.cls === "A")?.pct ?? null;
  out.push({ id: "coverage", label: "تغطية الأطباء", source: "من الميدان", value: cp === null ? null : `${Math.round(cp)}%`, unit: "",
    chip: dc === null ? null : { text: pts(dc), tone: sign(dc) },
    sub: !c ? GONE : cp === null ? "لا توجد زيارات مطلوبة هذا الشهر" : `${a !== null ? `فئة A: ${Math.round(a)}% · ` : ""}عن اليوم نفسه من الشهر الماضي`,
    trend: (c?.closed || []).map(q => q.pct).filter((v): v is number => v !== null) });

  const s = x.samples, per = s && s.spend > 0 ? s.gain / s.spend : null;
  out.push({ id: "samples", label: "عائد العينات والدعاية", source: "من دفترة والميدان", value: per === null ? null : per.toFixed(1), unit: per === null ? "" : "ر.س لكل ريال",
    chip: per === null ? null : per >= 1 ? { text: "يغطي تكلفته", tone: "good" } : { text: "دون تكلفته", tone: "warn" },
    sub: !s ? GONE : per === null ? "لا يوجد صرف اكتملت مدة قياسه" : "ربح إضافي خلال 90 يومًا من الصرف", trend: [] });
  return out;
}

export const overview = (x: OverviewIn) => ({ headline: headline(x), cards: cards(x) });
export type Overview = ReturnType<typeof overview>;
