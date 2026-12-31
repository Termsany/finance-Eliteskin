"use client";
import { sendJson } from "@/lib/send-json";
import { LoadFailed, useLoad } from "@/components/useLoad";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Open, Tab } from "./AccountsHub";
import { sar, num, ExcelBtn } from "./kit";
import { useToast } from "@/components/Toast";
import { GoalCard } from "./goal";
import { OPENS, Overview, Ring, Trend } from "./overview";
import { Peek, PEEK_CHIP, type PeekData, type PeekTone } from "./peek";
import { tabLabel } from "@/lib/nav";
import type { OverviewCard } from "@/lib/overview";
import { MONTHS_AR as MONTHS } from "@/lib/fmt";
import type { TodayData } from "@/lib/today-data";
import type { Action } from "@/lib/today";

export function Tile({ label, value, sub, tone, onClick, hint }: { label: string; value: string; sub?: React.ReactNode; tone?: "good" | "bad" | "warn"; onClick?: () => void; hint?: string }) {
  const El = onClick ? "button" : "div";
  return <El type={onClick ? "button" : undefined} onClick={onClick} title={hint} className={`group min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--card)] px-4 py-4 text-right sm:px-[18px] transition ${onClick ? "hover:border-[var(--navy)] hover:shadow-[0_4px_16px_rgba(9,35,61,.08)]" : ""}`}>
    <div className="text-[13px] font-semibold text-[var(--muted)]">{label}</div>
    <div className={`mt-1 break-words text-[20px] font-bold leading-tight tabular-nums sm:text-[26px] ${tone === "bad" ? "text-red-700" : "text-[var(--navy)]"}`}>{value}</div>
    {sub && <div className={`mt-1 text-[12.5px] ${tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-700" : "text-[var(--muted)]"}`}>{sub}</div>}
  </El>;
}

const DOT: Record<Action["level"], string> = { danger: "bg-red-700", warn: "bg-orange-600", info: "bg-[var(--muted)]" };
const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const longDate = (d: string) => { const t = new Date(`${d}T12:00:00Z`); return `${DAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); return !(m >= 0) ? "" : m < 1 ? "الآن" : m < 60 ? `قبل ${m} دقيقة` : m < 1440 ? `قبل ${Math.round(m / 60)} ساعة` : `قبل ${Math.round(m / 1440)} يوم`; };
const money = (n: number | null) => n === null ? "—" : num(n);
const Rs = () => <span className="text-[13px] font-medium text-[var(--muted)]">ر.س</span>;

type Card = "cash" | "ar" | "ap" | "stock";
type Tone = PeekTone;
const CHIP = PEEK_CHIP;
/** How an item of today's list is marked when it is not the first. */
const LEVEL: Record<Action["level"], [string, Tone]> = { danger: ["عاجل", "bad"], warn: ["يحتاج متابعة", "warn"], info: ["للعلم", "plain"] };
const CARD = "flex min-w-0 flex-col rounded-2xl border border-[var(--border)] bg-[var(--card)] px-[18px] py-4 text-right";

/**
 * «الملخص»: the owner's morning page. Always today and the current month (no period), built by the same server builder as the morning
 * report. It opens with the month's verdict in one sentence, then the three things that need the owner today, the cash up to the
 * month's end against the safe floor, what customers owe, what is owed and the stock, and the company at a glance. Every card opens
 * its few details beside the page (`Peek`) and the full section is one step from there. Below: is the month on track, the year's
 * goal, the last six months and the rest of today's list.
 */
export function Summary({ go, open, pickMonth, stamp, excel }: { go: (t: Tab) => void; open: Open; pickMonth: (m: string) => void; stamp: string; excel: string }) {
  const toast = useToast(), router = useRouter();
  const { d: t, err, load, setD: setT } = useLoad<TodayData>("/api/admin/finance/today"), first = useRef(stamp);
  const [peek, setPeek] = useState<PeekData | null>(null), shut = () => setPeek(null);
  // a sync brought new figures
  useEffect(() => { if (first.current !== stamp) { first.current = stamp; void load(); } }, [load, stamp]);

  async function act(id: string | null, mode: "snooze" | "done" | "restore") {
    const r = await sendJson("/api/admin/finance/today", { id, mode });
    const j = await r.json().catch(() => null);
    if (r.ok && j?.money) { setT(j); toast(mode === "snooze" ? "أُجِّل إلى الغد" : mode === "done" ? "أُخفي أسبوعاً، ويعود إن بقي قائماً" : "أُعيدت كل البنود", "success"); }
    else toast(j?.error || "تعذر الحفظ", "error");
  }
  async function copy() {
    if (!t) return;
    try { await navigator.clipboard.writeText(t.briefing.text); toast("نُسخ التقرير، والصقه حيث تشاء", "success"); } catch { toast("تعذر النسخ", "error"); }
  }

  if (err) return <LoadFailed error={err} retry={() => void load()} />;
  if (!t) return <div className="space-y-5"><div className="grid gap-3.5 sm:grid-cols-4">{[0, 1, 2, 3].map(i => <div key={i} className="h-40 animate-pulse rounded-2xl bg-[var(--card)]" />)}</div><div className="h-28 animate-pulse rounded-2xl bg-[var(--card)]" /><div className="h-72 animate-pulse rounded-2xl bg-[var(--card)]" /></div>;
  const m = t.money, b = t.budget;
  const ahead = m.cash.ahead, apLater = Math.max(0, m.ap.total - m.ap.week - m.ap.month);

  const cards: Array<{ id: Card; label: string; value: number | null; bad?: boolean; chip: [string, Tone]; sub: string; viz: React.ReactNode }> = [
    { id: "cash", label: "الرصيد اليوم", value: m.cash.total, bad: m.cash.total !== null && m.cash.total < 0,
      chip: [m.cash.ok === false ? "دون الحد الآمن" : m.cash.ok ? "فوق الحد الآمن" : "لا رصيد", m.cash.ok === false ? "bad" : m.cash.ok ? "good" : "plain"],
      sub: m.cash.verdict, viz: <Spark values={ahead.map(a => a.balance)} floor={m.cash.floor} title="الرصيد المتوقع في نهاية الأشهر القادمة" /> },
    { id: "ar", label: "لك لدى العملاء", value: m.ar.total,
      chip: m.ar.overdue > 0 ? [`${num(m.ar.overdue)} متأخرة`, "warn"] : ["لا متأخرات", "good"],
      sub: m.ar.overdue > 0 ? `المتأخر لدى ${m.ar.overdue_parties} عميل` : "كل الفواتير في موعدها", viz: <Share part={m.ar.overdue} whole={m.ar.total} color="bg-orange-600" title="حصة المتأخر من الإجمالي" /> },
    { id: "ap", label: "عليك للموردين", value: m.ap.total,
      chip: m.ap.week > 0 ? [`${num(m.ap.week)} هذا الأسبوع`, m.ap.overdue > 0 ? "warn" : "plain"] : ["لا مستحقات هذا الأسبوع", "plain"],
      sub: m.ap.offsets > 0 ? `الرصيد في دفترة · مقاصة مفتوحة للعلم ${num(m.ap.offsets)} ر.س` : "الرصيد في دفترة", viz: <Share part={m.ap.week} whole={m.ap.total} color="bg-[var(--navy)]" title="حصة المستحق هذا الأسبوع" /> },
    { id: "stock", label: "المخزون بالتكلفة", value: m.stock.value,
      chip: m.stock.cover !== null ? [`تغطية ${m.stock.cover} شهر`, "plain"] : ["التغطية غير معروفة", "plain"],
      sub: m.stock.order.count > 0 ? `طلب الشهر ${num(m.stock.order.total)} ر.س ${m.stock.order.approved ? "معتمد" : "بانتظار الاعتماد"}` : "لا طلب هذا الشهر",
      viz: <Share part={Math.min(m.stock.cover ?? 0, 6)} whole={6} color="bg-[var(--sky)]" title="التغطية بالأشهر من ستة" /> },
  ];
  const rows = (k: string, v: number | null, color?: string) => ({ k, v, color });
  const detail: Record<Card, { title: string; tab: Tab; link: string; rows: Array<{ k: string; v: number | null; color?: string }> }> = {
    cash: { title: "تفاصيل الرصيد", tab: "cash", link: "توقع النقد", rows: [rows("البنك", m.cash.bank), rows("الحد الآمن", m.cash.floor),
      ...ahead.slice(1, 2).map(a => rows(`المتوقع نهاية ${a.label}`, a.balance, a.balance < m.cash.floor ? "text-red-700" : undefined))] },
    ar: { title: "تفاصيل ما لك لدى العملاء", tab: "clients", link: "العملاء والتحصيل", rows: [rows("لم يحن موعده", m.ar.buckets.current ?? 0), rows("1–30 يوماً", m.ar.buckets["1-30"] ?? 0),
      rows("31–90 يوماً", (m.ar.buckets["31-60"] ?? 0) + (m.ar.buckets["61-90"] ?? 0), "text-orange-800"), rows("أكثر من 90 يوماً", m.ar.buckets["90+"] ?? 0, "text-red-700")] },
    ap: { title: "تفاصيل ما عليك للموردين", tab: "suppliers", link: "الموردون", rows: [rows("متأخر السداد", m.ap.overdue, m.ap.overdue > 0 ? "text-red-700" : undefined),
      rows("مستحق هذا الأسبوع", Math.max(0, m.ap.week - m.ap.overdue), "text-orange-800"), rows("خلال 30 يوماً", m.ap.month), rows("لاحقاً", apLater), rows("مقاصة مفتوحة (للعلم، لا تُخصم)", m.ap.offsets)] },
    stock: { title: "تفاصيل المخزون", tab: "products", link: "المنتجات والأسعار", rows: [rows("قيمة المخزون", m.stock.value), rows("متوسط تكلفة المبيعات الشهرية", m.stock.cogs_avg),
      rows(`طلب ${m.stock.order.label}`, m.stock.order.count > 0 ? m.stock.order.total : null)] },
  };
  const h = t.overview?.headline, a0 = ahead[0], top = t.actions.list.slice(0, 3), rest = t.actions.list.slice(3);
  const run = (a: Action) => a.href === "#goal" ? toGoal() : a.href ? router.push(a.href) : a.party && a.kind ? open(a.kind, a.party) : go(a.tab as Tab);
  const chipOf = (a: Action, i: number): [string, Tone] => i === 0 ? ["الأهم اليوم", "top"] : LEVEL[a.level];
  const peekAction = (a: Action, i: number) => setPeek({ title: a.title, value: a.amount !== null ? num(a.amount) : null, unit: "ر.س", chip: chipOf(a, i), why: a.text,
    primary: { label: a.cta, run: () => { shut(); run(a); } },
    more: [{ label: "ذكّرني غدًا", title: "يُخفى حتى الغد", run: () => { shut(); void act(a.id, "snooze"); } }, { label: "تم", title: "يُخفى أسبوعًا، ويعود إن بقي قائمًا", run: () => { shut(); void act(a.id, "done"); } }] });
  const peekMoney = (id: Card) => { const c = cards.find(x => x.id === id)!, x = detail[id];
    setPeek({ title: c.label, value: money(c.value), unit: "ر.س", chip: c.chip, why: c.sub, rows: x.rows.map(r => ({ k: r.k, v: money(r.v), color: r.color })), primary: { label: `افتح ${x.link}`, run: () => { shut(); go(x.tab); } } }); };
  const flow = (title: string, value: number, sign: string, why: string, pick: (a: typeof a0) => number) => setPeek({ title, value: `${sign}${num(value)}`, unit: "ر.س", why,
    rows: ahead.map(a => ({ k: a.label, v: `${sign}${num(pick(a))}` })), primary: { label: "افتح توقع النقد", run: () => { shut(); go("cash"); } } });
  const peekTile = (c: OverviewCard) => setPeek({ title: c.label, value: c.value, unit: c.unit, chip: c.chip ? [c.chip.text, c.chip.tone] : null, why: c.sub,
    extra: <div className="rounded-xl bg-[var(--bg)] px-3.5 py-3">{c.trend.length > 1 && <><div className="text-[13px] text-[var(--muted)]">الاتجاه في الأشهر الأخيرة، والأحدث إلى اليسار</div><div className="flex"><Trend values={c.trend} /></div></>}
      <div className="mt-1 text-[12.5px] text-[var(--muted)]">المصدر: {c.source}</div></div>,
    primary: c.id === "coverage" ? (t.overview?.coverage_url ? { label: "افتح التغطية في «الميدان»", href: t.overview.coverage_url } : undefined) : { label: `افتح ${tabLabel(OPENS[c.id])}`, run: () => { const to = OPENS[c.id as keyof typeof OPENS]; shut(); go(to); } } });
  const gap = a0 && m.cash.total !== null ? a0.balance - m.cash.floor : null;
  const cell = "flex min-w-0 flex-col gap-1 rounded-2xl border border-[var(--border)] bg-[var(--card)] px-4 py-3.5 text-right";

  return <div className="fx-stage space-y-7">
    {/* the month in one sentence */}
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 flex-[1_1_420px]">
        <div className="text-[13px] text-[var(--muted)]">{longDate(t.today)} · {t.month.label}: اليوم {b.day} من {b.days}{stamp && <> · آخر مزامنة مع دفترة {ago(stamp)}</>}</div>
        <h2 className="mt-1 text-[24px] font-bold leading-snug text-[var(--navy)] sm:text-[30px]">{h?.title || "ملخص اليوم"}</h2>
        {h && (h.push || h.support) && <div className="mt-2 space-y-0.5 text-[14px] text-[var(--ink-soft)]">
          {h.push && <p><span className="font-semibold text-[var(--navy)]">أكبر دافع:</span> {h.push}</p>}
          {h.support && <p><span className="font-semibold text-orange-800">يحتاج إلى دعم:</span> {h.support}</p>}
        </div>}
        {h?.note && <p className="mt-2 text-[12.5px] text-[var(--muted)]">{h.note}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        {h && h.pct !== null && <Ring pct={h.pct} />}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void copy()} className="fx-glass h-10 rounded-[10px] px-4 text-sm font-semibold text-[var(--navy)]" title="نص التقرير الصباحي نفسه الذي يُرسَل تلقائياً">انسخ التقرير</button>
          <a href="/report/month" target="_blank" rel="noreferrer" className="fx-glass flex h-10 items-center rounded-[10px] px-4 text-sm font-semibold text-[var(--navy)]" title="تقرير شهري من صفحتين للشركاء، يُطبع أو يُحفظ PDF">تقرير الشركاء</a>
          <ExcelBtn href={excel} />
        </div>
      </div>
    </header>

    {/* 1 — what needs the owner today: the first three of the ranked list */}
    <section aria-labelledby="need-title">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 id="need-title" className="text-[17px] font-bold text-[var(--navy)]">يحتاج قرارك اليوم</h3>
        <span className="text-[12.5px] text-[var(--muted)]">{top.length > 0 && "مرتبة بالأهم، وكل بطاقة تفتح تفاصيلها هنا"}{t.actions.hidden > 0 && <>{top.length > 0 && " · "}<button type="button" onClick={() => void act(null, "restore")} className="font-semibold text-[var(--navy)] hover:underline">أعد {t.actions.hidden} مخفي</button></>}</span></div>
      {t.missing.length > 0 && <p role="alert" className="mb-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200">تعذرت قراءة: {t.missing.join("، ")}. قد تنقص القائمة بنوداً. <button type="button" onClick={() => void load()} className="font-bold underline">إعادة المحاولة</button></p>}
      {!top.length ? <div className={`${CARD} items-center py-7 text-sm text-[var(--muted)]`}>لا شيء عاجل اليوم</div>
        : <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">{top.map((a, i) => { const [text, tone] = chipOf(a, i);
          return <button key={a.id} type="button" onClick={() => peekAction(a, i)} className={`${CARD} gap-1.5`}>
            <span className={`self-start rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${CHIP[tone]}`}>{text}</span>
            <span className="mt-1 text-[15px] font-semibold leading-snug text-[var(--ink)]">{a.title}</span>
            {a.amount !== null && <span className="text-[28px] font-bold leading-tight tabular-nums text-[var(--navy)]"><span dir="ltr">{num(a.amount)}</span> <Rs /></span>}
            <span className="line-clamp-2 text-[13.5px] leading-6 text-[var(--ink-soft)]">{a.text}</span>
            <span className="mt-auto pt-1 text-[13.5px] font-bold text-[var(--sky-deep)]">{a.cta} ‹</span>
          </button>; })}</div>}
    </section>

    {/* 2 — the cash from today to the month's end, against the safe floor */}
    <section aria-labelledby="cash-title" className="fx-panel rounded-[24px] px-5 py-5 sm:px-6">
      <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-2"><h3 id="cash-title" className="text-[17px] font-bold text-[var(--navy)]">{a0 ? `النقد حتى آخر ${a0.label}` : "النقد"}</h3>
        <span className="text-[13px] text-[var(--ink-soft)]">{m.cash.verdict}</span></div>
      {m.cash.total === null || !a0 ? <button type="button" onClick={() => go("cash")} className={`${cell} w-full`}><span className="text-[14px] text-[var(--ink-soft)]">لا يوجد رصيد مسجَّل. افتح توقع النقد لتسجيله ‹</span></button>
        : <><div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <button type="button" onClick={() => peekMoney("cash")} className={cell}><span className="text-[13.5px] text-[var(--muted)]">الرصيد اليوم</span><span dir="ltr" className="text-right text-[22px] font-bold tabular-nums text-[var(--navy)] sm:text-[24px]">{num(m.cash.total)}</span></button>
          <button type="button" onClick={() => flow("متوقع يدخل", a0.in, "+", "تحصيل الفواتير المفتوحة في مواعيدها والمبيعات المتوقعة، كما في توقع النقد.", a => a.in)} className={cell}><span className="text-[13.5px] text-[var(--muted)]">متوقع يدخل</span><span dir="ltr" className="text-right text-[22px] font-bold tabular-nums text-[var(--navy)] sm:text-[24px]">+{num(a0.in)}</span></button>
          <button type="button" onClick={() => flow("مستحق يخرج", a0.out, "−", "الموردون والبضاعة والمصروفات والضريبة والأقساط، كما في توقع النقد.", a => a.out)} className={cell}><span className="text-[13.5px] text-[var(--muted)]">مستحق يخرج</span><span dir="ltr" className="text-right text-[22px] font-bold tabular-nums text-[var(--navy)] sm:text-[24px]">−{num(a0.out)}</span></button>
          <button type="button" onClick={() => flow("الرصيد آخر الشهر", a0.balance, "", `الحد الآمن ${num(m.cash.floor)} ر.س.`, a => a.balance)} className="fx-solid flex min-w-0 flex-col gap-1 rounded-2xl px-4 py-3.5 text-right"><span className="fx-dim text-[13.5px]">الرصيد آخر الشهر</span><span dir="ltr" className="text-right text-[22px] font-bold tabular-nums sm:text-[24px]">{num(a0.balance)}</span></button>
        </div>
        {gap !== null && <p className="mt-3 text-[13px] text-[var(--ink-soft)]">{gap >= 0 ? "فوق" : "دون"} الحد الآمن (<span dir="ltr" className="tabular-nums">{num(m.cash.floor)}</span>) بمبلغ <b dir="ltr" className={`tabular-nums ${gap < 0 ? "text-red-700" : "text-[var(--ink)]"}`}>{num(Math.abs(gap))}</b> ر.س</p>}</>}
    </section>

    {/* 3 — what customers owe, what is owed, and the stock */}
    <section aria-label="المستحقات والمخزون">
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
        {cards.filter(c => c.id !== "cash").map(c => <button key={c.id} type="button" onClick={() => peekMoney(c.id)} className={CARD}>
          <div className="flex w-full items-center justify-between gap-2"><span className="text-[13.5px] font-semibold text-[var(--muted)]">{c.label}</span>
            <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${CHIP[c.chip[1]]}`}>{c.chip[0]}</span></div>
          <div className="mt-1.5 text-[26px] font-bold tabular-nums leading-tight text-[var(--navy)]"><span dir="ltr">{money(c.value)}</span> <Rs /></div>
          <div className="mt-1 line-clamp-2 min-h-[2.4em] text-[13px] text-[var(--ink-soft)]">{c.sub}</div>
          <div className="mt-2">{c.viz}</div>
        </button>)}
      </div>
    </section>

    {/* 4 — the company at a glance */}
    {t.overview && <Overview data={t.overview} peek={peekTile} />}

    <div className="flex flex-wrap items-start gap-5">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
        {/* 2 — is the month on track */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
          <h3 className="mb-3.5 text-[16px] font-bold text-[var(--navy)]">هل الشهر على المسار؟</h3>
          {t.health && <button type="button" onClick={() => go("pnl")} className={`mb-4 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-right text-[13px] font-semibold ${t.health.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-900"}`}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${t.health.ok ? "bg-emerald-600" : "bg-red-600"}`} /><span className="min-w-0 flex-1">{t.health.text}</span><span className="shrink-0 text-[12px] underline">الربح والخسارة ‹</span></button>}
          <Pace label="المبيعات قبل الضريبة" t={b.sales} />
          <Collect c={t.collect} go={go} frac={b.day / b.days} />
          <Pace label="صافي الربح" t={b.profit} />
          <Breakeven be={b.breakeven} />
          <div className="text-[12px] text-[var(--muted)]">الخط الذهبي = ما يُفترض بلوغه حتى اليوم بوتيرة متساوية.</div>
        </section>

        <GoalCard stamp={stamp} />

        {/* 3 — the trend */}
        <Months data={t.chart} today={t.today} onOpen={mm => { pickMonth(mm); go("pnl"); }} />
      </div>

      {/* the rest of today's list, after the three cards above */}
      {(rest.length > 0 || t.actions.more > 0) && <aside className="min-w-0 flex-[1_1_360px] rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
        <div className="flex items-center justify-between gap-2"><h3 className="text-[16px] font-bold text-[var(--navy)]">باقي قائمة اليوم</h3>
          <span className="text-[12px] text-[var(--muted)]">{rest.length} بنود</span></div>
        <div className="mt-2">{rest.map(a => <div key={a.id} className="flex items-start gap-2.5 border-t border-[var(--border)] py-3 first:border-t-0">
          <span className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${DOT[a.level]}`} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold text-[var(--ink)]">{a.title}</div>
            <div className="mt-0.5 text-[12.5px] text-[var(--muted)]">{a.text}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button type="button" onClick={() => run(a)} className="rounded-lg bg-[var(--sky-soft)] px-2.5 py-1.5 text-[12.5px] font-semibold text-[var(--navy)] hover:bg-[var(--sky-border)]">{a.cta}</button>
              <button type="button" onClick={() => void act(a.id, "snooze")} title="أخفه حتى الغد" className="rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-2.5 py-1.5 text-[12.5px] text-[var(--muted)] hover:text-[var(--navy)]">غداً</button>
              <button type="button" onClick={() => void act(a.id, "done")} title="أخفه أسبوعاً" className="rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-2.5 py-1.5 text-[12.5px] text-[var(--muted)] hover:text-emerald-700">تم</button>
            </div>
          </div>
          {a.amount !== null && <span className="shrink-0 whitespace-nowrap text-[13px] font-bold tabular-nums text-[var(--navy)]">{num(a.amount)}</span>}
        </div>)}</div>
        {t.actions.more > 0 && <div className="mt-1 border-t border-[var(--border)] pt-3 text-center text-[12px] text-[var(--muted)]">و{t.actions.more} بنود أقل أهمية تظهر بعد إنجاز ما فوقها</div>}
      </aside>}
    </div>
    {peek && <Peek d={peek} onClose={shut} />}
  </div>;
}

/** A small line of the coming month-end balances, with the safety floor dashed. */
function Spark({ values, floor, title }: { values: number[]; floor: number; title: string }) {
  if (values.length < 2) return <div className="h-[34px]" />;
  const lo = Math.min(...values, floor), hi = Math.max(...values, floor), span = hi - lo || 1;
  const y = (v: number) => 30 - (v - lo) / span * 26;
  const pts = values.map((v, i) => `${i * 120 / (values.length - 1)},${y(v)}`).join(" ");
  const bad = values.some(v => v < floor);
  return <svg width="100%" height="34" viewBox="0 0 120 34" preserveAspectRatio="none" role="img" aria-label={title}><title>{title}</title>
    <line x1="0" x2="120" y1={y(floor)} y2={y(floor)} stroke="var(--champagne)" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
    <polyline points={pts} fill="none" stroke={bad ? "#b42318" : "var(--navy)"} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
  </svg>;
}

/** A thin share bar (part of whole). */
function Share({ part, whole, color, title }: { part: number; whole: number; color: string; title: string }) {
  const p = whole > 0 ? Math.max(0, Math.min(100, part / whole * 100)) : 0;
  return <div className="flex h-[34px] items-center" title={title}><div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg)] ring-1 ring-[var(--border)]">
    <div className={`h-full rounded-full ${color}`} style={{ width: `${p}%` }} /></div></div>;
}

type Target = import("@/lib/budget").Target;
const track = (pct: number, ok: boolean, mark: number | null) => <div className="relative h-2.5 rounded-md bg-[var(--bg)] ring-1 ring-[var(--border)]">
  <div className={`absolute inset-y-0 start-0 rounded-md ${ok ? "bg-[var(--navy)]" : "bg-orange-600"}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
  {mark !== null && <div className="absolute -inset-y-1 w-[3px] rounded-sm bg-[var(--champagne)]" style={{ insetInlineStart: `calc(${Math.min(100, mark)}% - 1px)` }} title="ما يُفترض بلوغه حتى اليوم" />}
</div>;
const badge = (ok: boolean, yes = "على المسار", no = "دون المطلوب") => <span className={`font-semibold ${ok ? "text-emerald-700" : "text-orange-800"}`}>{ok ? yes : no}</span>;
const row = "mb-4 block w-full text-right";

const toGoal = () => document.getElementById("goal")?.scrollIntoView({ behavior: "smooth", block: "start" });

/** A month target (from the year's profit goal) against where it should be by today. */
function Pace({ label, t }: { label: string; t: Target }) {
  if (t.target === null) return <div className={`${row} flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--border-strong)] px-3 py-2.5`}>
    <span className="text-[13.5px]"><b className="font-semibold">{label}</b> · <b className="tabular-nums">{sar(t.actual)}</b> حتى اليوم</span>
    <button type="button" onClick={toGoal} className="text-[12.5px] font-semibold text-[var(--navy)] hover:underline">حدّد هدف السنة ↓</button></div>;
  const ok = !!t.on_track;
  return <div className={row}>
    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-[13.5px]"><span className="font-semibold">{label}</span>
      <span className="text-[var(--muted)]"><b className="tabular-nums text-[var(--ink)]">{num(t.actual)}</b> من <button type="button" onClick={toGoal} title="هدف هذا الشهر من «هدف السنة»" className="tabular-nums underline decoration-dotted hover:text-[var(--navy)]">{num(t.target)}</button>{t.projected !== null && <> · المتوقع <span className="tabular-nums">{num(t.projected)}</span></>} · {badge(ok)}</span></div>
    {track(t.pct || 0, ok, t.target ? (t.expected_by_now || 0) / t.target * 100 : null)}
  </div>;
}

function Collect({ c, go, frac }: { c: TodayData["collect"]; go: (t: Tab) => void; frac: number }) {
  const ok = c.pct !== null && c.pct >= frac * 100;
  return <button type="button" onClick={() => go("collections")} className={`${row} group`}>
    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-[13.5px]"><span className="font-semibold group-hover:text-[var(--navy)]">التحصيل</span>
      <span className="text-[var(--muted)]"><b className="tabular-nums text-[var(--ink)]">{num(c.done)}</b> من <span className="tabular-nums">{num(c.target)}</span>{c.overdue > 0 && <> · <span className="text-red-700">متأخر <span className="tabular-nums">{num(c.overdue)}</span></span></>}{c.pct !== null && <> · {badge(ok)}</>}</span></div>
    {track(c.pct || 0, ok, frac * 100)}
    <div className="mt-1 text-[11.5px] text-[var(--muted)]">أمس {sar(c.yesterday)} · المطلوب اليوم {sar(c.due_today)}</div>
  </button>;
}

function Breakeven({ be }: { be: import("@/lib/budget").Budget["breakeven"] }) {
  if (be.sales === null) return <div className={`${row} text-[13px] text-[var(--muted)]`}><b className="font-semibold text-[var(--ink)]">نقطة التعادل</b> · يلزم هامش ربح معروف لحسابها.</div>;
  return <div className={row}>
    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-[13.5px]"><span className="font-semibold">نقطة التعادل</span>
      <span className="text-[var(--muted)]"><b className="tabular-nums text-[var(--ink)]">{num(be.sales)}</b> · {be.reached ? "كل بيع بعدها ربح" : <>يتبقى <span className="tabular-nums">{num(be.remaining)}</span></>} · {badge(be.reached, "تم تجاوزها", "لم تُبلَغ بعد")}</span></div>
    {track(be.covered_pct || 0, be.reached, null)}
    <div className="mt-1 text-[11.5px] text-[var(--muted)]">مصروفات {sar(be.fixed)} ÷ هامش {Math.round(be.gross_margin || 0)}%</div>
  </div>;
}

/** The last six months: one metric at a time, a month picked shows its figures, and opens in «الربح والخسارة». */
function Months({ data, today, onOpen }: { data: TodayData["chart"]; today: string; onOpen: (m: string) => void }) {
  const [metric, setMetric] = useState<"sales" | "net">("sales");
  const [pick, setPick] = useState(Math.max(0, data.length - 2));
  if (!data.length) return null;
  const cur = today.slice(0, 7), sel = data[Math.min(pick, data.length - 1)];
  const max = Math.max(1, ...data.map(x => Math.abs(x[metric])));
  const name = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1];
  const short = (v: number) => Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : num(v);
  const margin = sel.sales ? Math.round(sel.net / sel.sales * 100) : null;
  return <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-[16px] font-bold text-[var(--navy)]">آخر ستة أشهر</h3>
      <div role="group" aria-label="المؤشر" className="flex rounded-[10px] bg-[var(--bg)] p-[3px] ring-1 ring-[var(--border)]">
        {([["sales", "المبيعات"], ["net", "صافي الربح"]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={metric === k} onClick={() => setMetric(k)}
          className={`rounded-lg px-3.5 py-1.5 text-[13px] font-semibold ${metric === k ? "bg-[var(--card)] text-[var(--navy)] shadow-[0_1px_3px_rgba(0,0,0,.08)]" : "text-[var(--muted)]"}`}>{l}</button>)}
      </div></div>
    <div className="mt-[18px] flex h-[180px] items-end gap-3.5 border-b border-[var(--border)]">
      {data.map((x, i) => { const v = x[metric], on = i === pick, h = Math.max(4, Math.abs(v) / max * 140);
        return <button key={x.m} type="button" onClick={() => setPick(i)} aria-pressed={on} aria-label={`${name(x.m)}: ${num(v)} ر.س`} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
          <span className={`text-[11.5px] tabular-nums ${v < 0 ? "text-red-700" : "text-[var(--muted)]"}`}>{short(v)}</span>
          <span className={`block w-full max-w-[46px] rounded-t-lg rounded-b-sm transition ${v < 0 ? (on ? "bg-red-700" : "bg-red-200") : on ? "bg-[var(--navy)]" : "bg-[var(--sky-border)] hover:bg-[var(--sky)]"} ${x.m === cur ? "opacity-85" : ""}`} style={{ height: h }} />
        </button>; })}
    </div>
    <div className="mt-2 flex gap-3.5">{data.map(x => <span key={x.m} className="flex-1 text-center text-[12px] text-[var(--muted)]">{name(x.m)}</span>)}</div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--bg)] px-3 py-2.5 text-[13px]">
      <span>{name(sel.m)}: المبيعات <b className="tabular-nums">{num(sel.sales)}</b> ر.س · صافي الربح <b className={`tabular-nums ${sel.net < 0 ? "text-red-700" : ""}`}>{num(sel.net)}</b> ر.س{margin !== null && <> · الهامش {margin}%</>}{sel.m === cur && " (حتى اليوم)"}</span>
      <button type="button" onClick={() => onOpen(sel.m)} className="text-[12.5px] font-semibold text-[var(--navy)] hover:underline">افتحه في الربح والخسارة ‹</button>
    </div>
  </section>;
}
