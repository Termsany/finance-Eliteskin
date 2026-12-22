/**
 * The owner's daily summary («الملخص»), pure. One builder feeds both the summary page and the morning report, so the two never differ.
 * Every figure is handed in by the server from the engines the rest of the app runs on (cash balance, cash forecast, collection plan,
 * budget, the month's order, clinic agreements, samples, VAT): nothing is recalculated here, only read, ranked and worded.
 */
import { addDays, r2, whole as k } from "@/lib/fmt";
import { ordersAr } from "@/lib/supply";

export type Level = "danger" | "warn" | "info";
export type Action = {
  id: string; level: Level; title: string; text: string;
  /** the money at stake, used to rank the list (null: no figure) */
  amount: number | null;
  tab: string; cta: string; party?: string; kind?: "client" | "supplier"; href?: string;
};
/** action id → the first day it shows again */
export type Hidden = Record<string, string>;


export type ActionsIn = {
  today: string; month_label: string;
  /** customers with overdue money, as the collection plan groups them */
  overdue: Array<{ key: string; party: string; overdue: number; oldest: number }>;
  /** supplier invoices due within a week (overdue included), after nothing: the gross amounts */
  ap_week: Array<{ party: string; unpaid: number; late: boolean }>;
  /** the month's order when it is still to be approved */
  order: { total: number; count: number; cash_ok: boolean | null; pay_month: string | null } | null;
  /** the first forecast month under the safe floor */
  cash_below: { label: string; balance: number; floor: number; months_away: number } | null;
  below_cost: { lines: number; loss: number };
  deals: Array<{ id: number; title: string; progress: number; at_stake: number; ending?: number; done?: number }>;
  samples: Array<{ level: Level; title: string }>;
  vat: { amount: number; label: string; this_month: boolean } | null;
  sync_error: string | null;
  /** documents the last (successful) sync could not read from Daftra: their stored copy was kept */
  sync_skipped?: number;
  cost_coverage: number;
  /** the month's profit against its target from the year's goal (past the 10th); `missing` when no goal covers this month */
  goal?: { missing: boolean; target: number; expected: number; actual: number; day: number } | null;
  /** the next season, from the purchase plan: what it orders before the season starts, and the first order's day */
  season?: { label: string; start: string; days_away: number; total: number; count: number; first: string | null } | null;
  /** products that run out before an order placed today could arrive (from the purchase plan) */
  short?: Array<{ key: string; name: string; run_out: string; days: number }>;
  /** customers and products that lost money in real profit over the last 90 days */
  losing?: { clients: number; products: number; loss: number; names: string[] } | null;
  /** regular customers who stopped ordering (from «أين نركّز البيع»), the biggest first: monthly real profit stopped */
  lapsed?: Array<{ name: string; monthly: number; last_order: string | null }> | null;
  /** this month's sales beyond their product's discount limit */
  discounts?: { count: number; cost: number; items: string[] } | null;
  /** promises to pay that fall due today (with their grace days), and those broken in the last 30 days */
  promises?: { due: Array<{ party: string; left: number }>; broken: Array<{ party: string; left: number; date: string }> } | null;
  /** commissions by tier: reps close to the next tier in the period's last days, and what the last closed period earned */
  /**
   * the expense budget: headings over this month's budget or well ahead of their usual pace, headings over the year to date, and
   * `missing` when the fiscal year (`year`: its first month, `label`: its name) has no approved budget
   */
  opex_budget?: { year: string; label: string; missing: boolean;
    month: Array<{ label: string; state: "over" | "ahead"; actual: number; budget: number; expected: number; gap: number }>;
    ytd: Array<{ label: string; actual: number; budget: number; gap: number }> } | null;
  commission?: { period: string; days_left: number; near: Array<{ rep: string; need: number; rate: number }>; due: { key: string; label: string; amount: number; reps: number } | null } | null;
};

/** Everything that needs the owner today: one list, the most serious first and, within a level, the biggest amount first. */
export function buildActions(x: ActionsIn): Action[] {
  const out: Action[] = [];
  if (x.sync_error !== null) out.push({ id: "sync", level: "danger", title: "فشل آخر تحديث من دفترة", text: x.sync_error || "الأرقام المعروضة قد تكون قديمة.", amount: null, tab: "summary", cta: "الإعدادات", href: "/settings" });
  else if ((x.sync_skipped || 0) > 0) out.push({ id: "sync-skipped", level: "warn", title: `تعذّرت قراءة ${x.sync_skipped} مستند من دفترة`, text: "بقيت نسخته السابقة كما هي، وقد تكون الأرقام ناقصة إلى أن تنجح قراءته. تُعاد المحاولة تلقائياً في المزامنة التالية.", amount: null, tab: "summary", cta: "افتح الملخص" });

  const late = [...x.overdue].filter(p => p.overdue > 0).sort((a, b) => b.overdue - a.overdue);
  // the two biggest by name (three when only one would be left over), the rest in one line
  const named = late.length === 3 ? 3 : 2;
  for (const p of late.slice(0, named))
    out.push({ id: `ar:${p.key}`, level: p.oldest > 60 ? "danger" : "warn", title: `${p.party}: ${k(p.overdue)} ر.س متأخرة`, text: `أقدم فاتورة متأخرة منذ ${p.oldest} يوماً.`, amount: r2(p.overdue), tab: "clients", cta: "افتح الكشف", party: p.party, kind: "client" });
  if (late.length > named) {
    const rest = late.slice(named), sum = rest.reduce((s, p) => s + p.overdue, 0);
    out.push({ id: "ar:rest", level: rest.some(p => p.oldest > 60) ? "danger" : "warn", title: `${rest.length} عملاء آخرون متأخرون بمبلغ ${k(sum)} ر.س`, text: rest.slice(0, 3).map(p => `${p.party} ${k(p.overdue)}`).join("، "), amount: r2(sum), tab: "clients", cta: "افتح التحصيل" });
  }

  if (x.ap_week.length) {
    const by = new Map<string, number>(); for (const o of x.ap_week) by.set(o.party, (by.get(o.party) || 0) + o.unpaid);
    const top = [...by.entries()].sort((a, b) => b[1] - a[1]), sum = x.ap_week.reduce((s, o) => s + o.unpaid, 0);
    out.push({ id: "ap:week", level: x.ap_week.some(o => o.late) ? "danger" : "warn", title: `${k(sum)} ر.س للموردين مستحقة حتى ${addDays(x.today, 7)}`, text: top.slice(0, 3).map(([n, v]) => `${n} ${k(v)}`).join("، "),
      amount: r2(sum), tab: "suppliers", cta: "افتح الموردين", ...(top.length === 1 ? { party: top[0][0], kind: "supplier" as const } : {}) });
  }

  if (x.cash_below) {
    const c = x.cash_below;
    out.push({ id: `cash:${c.label}`, level: c.balance < 0 || c.months_away <= 1 ? "danger" : "warn", title: `الرصيد ينزل عن الحد الآمن في ${c.label}`,
      text: `المتوقع ${k(c.balance)} ر.س والحد الآمن ${k(c.floor)} ر.س.`, amount: r2(c.floor - c.balance), tab: "cash", cta: "افتح توقع النقد" });
  }

  if (x.order && x.order.count > 0)
    out.push({ id: `order:${x.month_label}`, level: "warn", title: `طلب ${x.month_label}: ${x.order.count} صنف بقيمة ${k(x.order.total)} ر.س`,
      text: x.order.cash_ok === null ? "راجع الكميات المقترحة واعتمدها." : x.order.cash_ok ? `الرصيد المتوقع في ${x.order.pay_month} يتحمّله — راجع الكميات واعتمدها.` : `يُنزل الرصيد المتوقع في ${x.order.pay_month} عن الحد الآمن — راجع الكميات قبل الاعتماد.`,
      amount: r2(x.order.total), tab: "products", cta: "راجع الطلب" });

  if (x.below_cost.lines > 0)
    out.push({ id: "below-cost", level: "danger", title: `${x.below_cost.lines} سطر بيع بأقل من التكلفة هذا الشهر`, text: `خسارة فعلية ${k(x.below_cost.loss)} ر.س.`, amount: r2(x.below_cost.loss), tab: "products", cta: "افتح حارس الأسعار" });

  for (const d of x.deals.slice(0, 3))
    out.push(d.ending !== undefined ? { id: `deal:${d.id}`, level: "warn", title: `اتفاقية ${d.title} تنتهي ${d.ending ? `بعد ${d.ending} يوماً` : "اليوم"} ولم يتحقق التزامها`,
      text: `المنفَّذ ${Math.round(d.done ?? 0)}% من الالتزام.`, amount: d.at_stake > 0 ? r2(d.at_stake) : null, tab: "deals", cta: "افتح الاتفاقية" }
      : { id: `deal:${d.id}`, level: "warn", title: `اتفاقية ${d.title} متأخرة عن الخطة`, text: `المنفَّذ ${Math.round(d.progress)}% مما يُفترض حتى اليوم.`, amount: d.at_stake > 0 ? r2(d.at_stake) : null, tab: "deals", cta: "افتح الاتفاقية" });

  const sm = x.samples.filter(s => s.level !== "info");
  if (sm.length)
    out.push({ id: "samples", level: sm.some(s => s.level === "danger") ? "danger" : "warn", title: sm.length === 1 ? sm[0].title : `${sm.length} تنبيهات في العينات والدعاية`,
      text: sm.length === 1 ? "راجع صفحة العينات والدعاية." : sm.slice(0, 2).map(s => s.title).join("، "), amount: null, tab: "samples", cta: "افتح العينات" });

  if (x.vat && x.vat.amount > 0)
    out.push({ id: `vat:${x.vat.label}`, level: x.vat.this_month ? "warn" : "info", title: `إقرار ضريبي يُدفع في ${x.vat.label}: ${k(x.vat.amount)} ر.س تقريباً`, text: x.vat.this_month ? "احجز المبلغ قبل موعد الإقرار." : "يُدفع الشهر القادم — احسب حسابه في السيولة.", amount: r2(x.vat.amount), tab: "vat", cta: "افتح الضريبة" });

  if (x.cost_coverage < 90)
    out.push({ id: "coverage", level: "info", title: `تكلفة ${Math.round(x.cost_coverage)}% فقط من المبيعات معروفة`, text: "قد يظهر الربح أعلى من حقيقته: أصناف بيعت دون فاتورة شراء لها في دفترة.", amount: null, tab: "products", cta: "افتح المنتجات" });

  const g = x.goal;
  if (g?.missing)
    out.push({ id: `goal:none:${x.today.slice(0, 4)}`, level: "info", title: "لا يوجد هدف ربح لهذه السنة", text: "اعتمد هدف السنة ليُوزَّع على الأشهر بحسب المواسم، ويظهر هدف كل شهر هنا.", amount: null, tab: "summary", cta: "حدّد الهدف", href: "#goal" });
  else if (g && g.day >= 10 && g.actual < g.expected)
    out.push({ id: `goal:${x.today.slice(0, 7)}`, level: g.actual < 0 ? "danger" : "warn", title: `ربح الشهر أقل من الخطة بـ${k(g.expected - g.actual)} ر.س`,
      text: `المحقق ${k(g.actual)} ر.س، والمفترض حتى اليوم ${k(g.expected)} من هدف الشهر ${k(g.target)}.`, amount: r2(g.expected - g.actual), tab: "summary", cta: "افتح هدف السنة", href: "#goal" });

  const s = x.season;
  // from the first order for the season, or six weeks before it
  if (s && s.total > 0 && s.days_away >= 0 && (s.days_away <= 42 || (s.first !== null && s.first <= addDays(x.today, 14)))) {
    const late = s.first !== null && s.first <= x.today;
    out.push({ id: `season:${s.start}`, level: late ? "warn" : "info", title: `اشترِ لـ${s.label} قبل ${s.start}`,
      text: `خطة الشراء تطلب قبله ${ordersAr(s.count)} بقيمة ${k(s.total)} ر.س، ${s.count === 1 ? (late ? "مستحق الآن" : `في ${s.first}`) : `${s.count === 2 ? "أولهما" : "أولها"} ${late ? "مستحق الآن" : `في ${s.first}`}`}.`,
      amount: r2(s.total), tab: "products", cta: "افتح خطة الشراء" });
  }

  const sh = x.short || [];
  if (sh.length)
    out.push({ id: `short:${x.today}`, level: "danger", title: sh.length === 1 ? `${sh[0].name} ينفد قبل أن يصل طلب جديد` : `${sh.length} أصناف تنفد قبل أن يصل طلب جديد`,
      text: sh.slice(0, 3).map(p => `${p.name}: ينفد ${p.run_out}، وأقرب طلب يصل بعده بـ${p.days} يوماً`).join(" · ") + (sh.length > 3 ? ` و${sh.length - 3} أخرى` : "") + ". اطلبها اليوم أو من مورد أسرع.",
      amount: null, tab: "products", cta: "راجع طلب الشهر" });

  const l = x.losing;
  if (l && l.clients + l.products > 0)
    out.push({ id: `losing:${x.today.slice(0, 7)}`, level: "warn", title: `${l.clients ? `${l.clients} عملاء` : ""}${l.clients && l.products ? " و" : ""}${l.products ? `${l.products} أصناف` : ""} بخسارة حقيقية في آخر 90 يوماً`,
      text: `بعد العينات والحوافز والعمولة وتكلفة الأموال: ${l.names.slice(0, 3).join("، ")}.`, amount: r2(l.loss), tab: "pnl", cta: "افتح الربح الحقيقي" });

  const lp = x.lapsed || [];
  if (lp.length)
    out.push({ id: `lapsed:${x.today.slice(0, 7)}`, level: "warn",
      title: lp.length === 1 ? `${lp[0].name} انقطع عن الشراء` : `${lp.length} عملاء منتظمين انقطعوا عن الشراء`,
      text: `أكبرهم: ${lp.slice(0, 3).map(c => `${c.name} (${k(c.monthly)} ر.س ربحاً في الشهر${c.last_order ? `، آخر طلب ${c.last_order}` : ""})`).join("، ")}.`,
      amount: r2(lp.reduce((t, c) => t + c.monthly, 0)), tab: "pnl", cta: "افتح أين نركّز البيع" });

  const ds = x.discounts;
  if (ds && ds.count > 0)
    out.push({ id: `disc:${x.today.slice(0, 7)}`, level: "warn", title: `خصومات هذا الشهر تجاوزت حد الصنف: ${k(ds.cost)} ر.س`,
      text: `${ds.count} سطر بيع فوق أقصى خصم مسموح، في: ${ds.items.slice(0, 3).join("، ")}${ds.items.length > 3 ? "، وغيرها" : ""}.`,
      amount: r2(ds.cost), tab: "products", cta: "افتح الخصومات" });

  const pm = x.promises;
  if (pm?.broken.length)
    out.push({ id: `promise:broken:${x.today}`, level: "danger",
      title: pm.broken.length === 1 ? `${pm.broken[0].party} أخلف وعده بالسداد` : `${pm.broken.length} وعود بالسداد أُخلفت`,
      text: `${pm.broken.slice(0, 3).map(b => `${b.party}: ${k(b.left)} ر.س كانت موعودة في ${b.date}`).join("، ")}.`,
      amount: r2(pm.broken.reduce((t, b) => t + b.left, 0)), tab: "clients", cta: "افتح التحصيل" });
  if (pm?.due.length)
    out.push({ id: `promise:due:${x.today}`, level: "info",
      title: pm.due.length === 1 ? `حلّ موعد وعد ${pm.due[0].party} بالسداد` : `${pm.due.length} وعود بالسداد حلّ موعدها`,
      text: `${pm.due.slice(0, 3).map(d => `${d.party}: ${k(d.left)} ر.س`).join("، ")}. تابعوا الدفعة إن لم تصل.`,
      amount: r2(pm.due.reduce((t, d) => t + d.left, 0)), tab: "clients", cta: "افتح التحصيل" });

  const ob = x.opex_budget, cur = x.today.slice(0, 7);
  if (ob?.month.length) {
    const over = ob.month.filter(b => b.state === "over"), one = ob.month[0];
    out.push({ id: `budget:month:${cur}`, level: over.length ? "warn" : "info",
      title: ob.month.length === 1 ? `${one.label}: ${one.state === "over" ? `تجاوز موازنة الشهر بـ${k(one.gap)} ر.س` : `يسبق المعتاد بـ${k(one.gap)} ر.س`}`
        : `${ob.month.length} بنود مصروفات ${over.length === ob.month.length ? "تجاوزت موازنة الشهر" : "فوق موازنة الشهر أو تسبق المعتاد"}`,
      text: `${ob.month.slice(0, 3).map(b => b.state === "over" ? `${b.label}: صُرف ${k(b.actual)} من ${k(b.budget)} ر.س` : `${b.label}: صُرف ${k(b.actual)} ر.س، والمعتاد حتى اليوم ${k(b.expected)}`).join("، ")}.`,
      amount: r2(ob.month.reduce((t, b) => t + b.gap, 0)), tab: "expenses", cta: "افتح الموازنة" });
  }
  if (ob?.ytd.length)
    out.push({ id: `budget:ytd:${cur}`, level: "warn", title: `مصروفات السنة حتى اليوم فوق الموازنة بـ${k(ob.ytd.reduce((t, b) => t + b.gap, 0))} ر.س`,
      text: `${ob.ytd.slice(0, 3).map(b => `${b.label}: ${k(b.actual)} من ${k(b.budget)} ر.س`).join("، ")}.`,
      amount: r2(ob.ytd.reduce((t, b) => t + b.gap, 0)), tab: "expenses", cta: "افتح الموازنة" });
  if (ob?.missing)
    out.push({ id: `budget:none:${ob.year}`, level: "info", title: `لا توجد موازنة مصروفات معتمدة لسنة ${ob.label}`,
      text: "اعتمد الموازنة المقترحة أو عدّلها، ليُتابَع كل بند شهرياً وتُبنى عليها توقعات السيولة وهدف الربح.", amount: null, tab: "expenses", cta: "افتح الموازنة" });

  const c = x.commission;
  if (c?.near.length)
    out.push({ id: `comm:near:${c.period}`, level: "info", title: c.near.length === 1 ? `${c.near[0].rep} قريب من شريحة ${c.near[0].rate}%` : `${c.near.length} مناديب قريبون من الشريحة التالية`,
      text: `باقٍ ${c.days_left} أيام على نهاية الفترة. ينقص: ${c.near.slice(0, 3).map(n => `${n.rep} ${k(n.need)} ر.س`).join("، ")}.`, amount: null, tab: "commissions", cta: "افتح العمولات" });
  if (c?.due && c.due.amount > 0)
    out.push({ id: `comm:due:${c.due.key}`, level: "info", title: `عمولات ${c.due.label}: ${k(c.due.amount)} ر.س`,
      text: `مستحقة لـ${c.due.reps} ${c.due.reps === 1 ? "مندوب" : "مناديب"} بحسب شرائح الإنجاز.`, amount: r2(c.due.amount), tab: "commissions", cta: "افتح العمولات" });

  const rank = { danger: 0, warn: 1, info: 2 } as const;
  // a failed sync comes first: every other figure depends on it
  return out.sort((a, b) => Number(b.id === "sync") - Number(a.id === "sync") || rank[a.level] - rank[b.level] || (b.amount ?? -1) - (a.amount ?? -1));
}

/** The actions still to show today (at most `max`) and how many the owner put aside. */
export function visibleActions(all: Action[], hidden: Hidden, today: string, max = 6) {
  const shown = all.filter(a => !(hidden[a.id] && hidden[a.id] > today));
  return { list: shown.slice(0, max), more: Math.max(0, shown.length - max), hidden: all.length - shown.length };
}
/** Put an action aside: «غداً» until tomorrow, «تم» for a week (it comes back only if it is still true then). Expired entries are dropped. */
export function hideAction(hidden: Hidden, id: string, mode: "snooze" | "done" | "restore", today: string): Hidden {
  const out: Hidden = {};
  for (const [key, until] of Object.entries(hidden)) if (until > today && key !== id) out[key] = until;
  if (mode !== "restore") out[id] = addDays(today, mode === "snooze" ? 1 : 7);
  return out;
}

/** The forecast in one line under today's balance. */
export function cashVerdict(x: { balance: number | null; below: { label: string; this_month: boolean } | null; last_label: string; lowest: { label: string; balance: number } | null }) {
  if (x.balance === null) return { ok: null, text: "لم يُسجَّل رصيد بعد — أدخله من «توقع النقد»" };
  if (x.below) return { ok: false, text: x.below.this_month ? "ينزل عن الحد الآمن هذا الشهر" : `ينزل عن الحد الآمن في ${x.below.label}` };
  return { ok: true, text: `آمن حتى ${x.last_label}${x.lowest ? ` · أدناه ${k(x.lowest.balance)} في ${x.lowest.label}` : ""}` };
}

/** The company in one sentence: the average monthly result of the last closed months against the break-even sales. */
export function health(months: Array<{ m: string; sales: number; net: number }>, today: string, breakEven: number | null) {
  const done = months.filter(m => m.m < today.slice(0, 7)).slice(-3);
  if (!done.length) return null;
  const net = done.reduce((s, m) => s + m.net, 0) / done.length, sales = done.reduce((s, m) => s + m.sales, 0) / done.length;
  const span = done.length === 1 ? "الشهر الماضي" : `آخر ${done.length} أشهر`;
  const be = breakEven && breakEven > 0 ? breakEven : null;
  const text = net < 0
    ? `الشركة تخسر ${k(-net)} ر.س شهرياً في المتوسط (${span})${be ? ` — التعادل عند مبيعات ${k(be)} ر.س شهرياً ومتوسطك ${k(sales)} ر.س` : ""}.`
    : `الشركة تربح ${k(net)} ر.س شهرياً في المتوسط (${span})${be ? ` — متوسط مبيعاتك ${k(sales)} ر.س ${sales >= be ? "فوق" : "دون"} نقطة التعادل ${k(be)} ر.س` : ""}.`;
  return { ok: net >= 0, avg_net: r2(net), avg_sales: r2(sales), break_even: be, text };
}

/** Collection this month: what came in against everything that should (collected + still required). */
export function collectionMeter(x: { done: number; required: number; overdue: number; yesterday: number; due_today: number }) {
  const target = x.done + x.required;
  return { ...x, target: r2(target), pct: target > 0 ? r2(x.done / target * 100) : null };
}

export type TodayText = {
  today: string;
  cash: { total: number | null; verdict: string };
  ar: { total: number; overdue: number; overdue_parties: number };
  ap: { total: number; week: number };
  collect: { yesterday: number; due_today: number; done: number };
  month: { sales: number; net: number; sales_target: number | null };
  actions: Action[];
};
/** The morning report: the same figures and the same list as the summary page, as plain text. */
export function briefingText(x: TodayText) {
  const p: string[] = [`☀️ صباح الخير — ملخص ${x.today}`];
  if (x.cash.total !== null) p.push(`• الرصيد اليوم: ${k(x.cash.total)} ر.س (${x.cash.verdict})`);
  p.push(`• لك لدى العملاء: ${k(x.ar.total)} ر.س${x.ar.overdue > 0 ? ` · متأخر ${k(x.ar.overdue)} ر.س لدى ${x.ar.overdue_parties} عميل` : ""}`);
  p.push(`• عليك للموردين: ${k(x.ap.total)} ر.س${x.ap.week > 0 ? ` · منها ${k(x.ap.week)} ر.س هذا الأسبوع` : ""}`);
  p.push(`• التحصيل: أمس ${k(x.collect.yesterday)} ر.س · المطلوب اليوم ${k(x.collect.due_today)} ر.س · منذ بداية الشهر ${k(x.collect.done)} ر.س`);
  p.push(`• الشهر: مبيعات ${k(x.month.sales)} ر.س${x.month.sales_target && x.month.sales_target > 0 ? ` (${Math.round(x.month.sales / x.month.sales_target * 100)}% من الهدف)` : ""} · صافي الربح ${k(x.month.net)} ر.س`);
  if (x.actions.length) p.push(`\n🔔 قائمة اليوم:\n${x.actions.map(a => `- ${a.title}`).join("\n")}`);
  else p.push("\n✅ لا توجد أمور عاجلة اليوم.");
  return { title: `ملخص ${x.today}`, text: p.join("\n") };
}
