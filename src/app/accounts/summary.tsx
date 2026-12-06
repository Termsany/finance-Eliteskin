"use client";
import { useCallback, useEffect, useState } from "react";
import { sendJson } from "@/lib/send-json";
import { useRouter } from "next/navigation";
import type { Open, Tab } from "./AccountsHub";
import { sar, num, ExcelBtn } from "./kit";
import { useToast } from "@/components/Toast";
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
type Tone = "good" | "warn" | "bad" | "plain";
const CHIP: Record<Tone, string> = { good: "bg-emerald-50 text-emerald-800", warn: "bg-orange-50 text-orange-800", bad: "bg-red-50 text-red-800", plain: "bg-[var(--bg)] text-[var(--ink-soft)]" };

/**
 * «الملخص»: the owner's morning page. Always today and the current month (no period), built by the same server builder as the morning
 * report: where the money is today (four cards, one opened below), whether the month is on track, the last six months and one ranked
 * list of what needs the owner.
 */
export function Summary({ go, open, pickMonth, stamp, excel }: { go: (t: Tab) => void; open: Open; pickMonth: (m: string) => void; stamp: string; excel: string }) {
  const toast = useToast(), router = useRouter();
  const [t, setT] = useState<TodayData | null>(null);
  const [err, setErr] = useState(false);
  const [card, setCard] = useState<Card>("cash");
  const load = useCallback(async () => {
    const r = await fetch("/api/admin/finance/today", { cache: "no-store" }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (r?.ok && j?.money) { setT(j); setErr(false); } else setErr(true);
  }, []);
  useEffect(() => { void load(); }, [load, stamp]);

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

  if (err && !t) return <div className="rounded-2xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">تعذر تحميل الملخص. <button type="button" onClick={() => void load()} className="font-bold underline">إعادة المحاولة</button></div>;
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
    { id: "ap", label: "عليك للموردين", value: m.ap.net,
      chip: m.ap.week > 0 ? [`${num(m.ap.week)} هذا الأسبوع`, m.ap.overdue > 0 ? "warn" : "plain"] : ["لا مستحقات هذا الأسبوع", "plain"],
      sub: m.ap.offsets > 0 ? `بعد مقاصة ${num(m.ap.offsets)} ر.س` : "الرصيد في دفترة", viz: <Share part={m.ap.week} whole={m.ap.total} color="bg-[var(--navy)]" title="حصة المستحق هذا الأسبوع" /> },
    { id: "stock", label: "المخزون بالتكلفة", value: m.stock.value,
      chip: m.stock.cover !== null ? [`تغطية ${m.stock.cover} شهر`, "plain"] : ["التغطية غير معروفة", "plain"],
      sub: m.stock.order.count > 0 ? `طلب الشهر ${num(m.stock.order.total)} ر.س ${m.stock.order.approved ? "معتمد" : "بانتظار الاعتماد"}` : "لا طلب هذا الشهر",
      viz: <Share part={Math.min(m.stock.cover ?? 0, 6)} whole={6} color="bg-[var(--sky)]" title="التغطية بالأشهر من ستة" /> },
  ];
  const rows = (k: string, v: number | null, color?: string) => ({ k, v, color });
  const detail: Record<Card, { title: string; tab: Tab; link: string; rows: Array<{ k: string; v: number | null; color?: string }> }> = {
    cash: { title: "تفاصيل الرصيد", tab: "cash", link: "توقع النقد", rows: [rows("البنك", m.cash.bank), rows("الخزينة", m.cash.treasury), rows("الحد الآمن", m.cash.floor),
      ...ahead.slice(1, 2).map(a => rows(`المتوقع نهاية ${a.label}`, a.balance, a.balance < m.cash.floor ? "text-red-700" : undefined))] },
    ar: { title: "تفاصيل ما لك لدى العملاء", tab: "clients", link: "العملاء والتحصيل", rows: [rows("لم يحن موعده", m.ar.buckets.current ?? 0), rows("1–30 يوماً", m.ar.buckets["1-30"] ?? 0),
      rows("31–90 يوماً", (m.ar.buckets["31-60"] ?? 0) + (m.ar.buckets["61-90"] ?? 0), "text-orange-800"), rows("أكثر من 90 يوماً", m.ar.buckets["90+"] ?? 0, "text-red-700")] },
    ap: { title: "تفاصيل ما عليك للموردين", tab: "suppliers", link: "الموردون", rows: [rows("متأخر السداد", m.ap.overdue, m.ap.overdue > 0 ? "text-red-700" : undefined),
      rows("مستحق هذا الأسبوع", Math.max(0, m.ap.week - m.ap.overdue), "text-orange-800"), rows("خلال 30 يوماً", m.ap.month), rows("لاحقاً", apLater), rows("مقاصة لم تُخصم بعد", m.ap.offsets)] },
    stock: { title: "تفاصيل المخزون", tab: "products", link: "المنتجات والأسعار", rows: [rows("قيمة المخزون", m.stock.value), rows("متوسط تكلفة المبيعات الشهرية", m.stock.cogs_avg),
      rows(`طلب ${m.stock.order.label}`, m.stock.order.count > 0 ? m.stock.order.total : null)] },
  };
  const d = detail[card];

  return <div className="space-y-5">
    {/* greeting */}
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-[13px] text-[var(--muted)]">{longDate(t.today)} · {t.month.label}: اليوم {b.day} من {b.days}{stamp && <> · آخر مزامنة مع دفترة {ago(stamp)}</>}</div>
        <h2 className="mt-1 text-[22px] font-bold text-[var(--navy)] sm:text-[26px]">صباح الخير — ملخص اليوم</h2>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void copy()} className="h-10 rounded-[10px] border border-[var(--border-strong)] bg-[var(--card)] px-4 text-sm font-semibold text-[var(--navy)] transition hover:border-[var(--navy)]" title="نص التقرير الصباحي نفسه الذي يُرسَل تلقائياً">انسخ التقرير</button>
        <ExcelBtn href={excel} />
      </div>
    </header>

    {/* 1 — where the money is today: four cards, the chosen one opens below */}
    <section aria-label="أين أموالك اليوم">
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4" role="tablist" aria-label="أين أموالك اليوم">
        {cards.map(c => { const on = card === c.id; return <button key={c.id} type="button" role="tab" aria-selected={on} onClick={() => setCard(c.id)}
          className={`flex min-w-0 flex-col rounded-2xl border-[1.5px] bg-[var(--card)] px-[18px] py-4 text-right transition ${on ? "border-[var(--navy)] shadow-[0_4px_16px_rgba(9,35,61,.10)]" : "border-[var(--border)] hover:border-[var(--border-strong)]"}`}>
          <div className="flex w-full items-center justify-between gap-2"><span className="text-[13px] font-semibold text-[var(--muted)]">{c.label}</span>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${CHIP[c.chip[1]]}`}>{c.chip[0]}</span></div>
          <div className={`mt-1.5 text-[26px] font-bold tabular-nums leading-tight ${c.bad ? "text-red-700" : "text-[var(--navy)]"}`}>{money(c.value)} <Rs /></div>
          <div className="mt-1 line-clamp-2 min-h-[2.4em] text-[12.5px] text-[var(--muted)]">{c.sub}</div>
          <div className="mt-2">{c.viz}</div>
        </button>; })}
      </div>
      <div className="mt-3.5 rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]" role="tabpanel">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-[16px] font-bold text-[var(--navy)]">{d.title}</h3>
          <button type="button" onClick={() => go(d.tab)} className="text-[13px] font-semibold text-[var(--navy)] hover:underline">{d.link} ‹</button></div>
        <div className="mt-3 grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-5">
          {d.rows.map(r => <div key={r.k} className="rounded-xl bg-[var(--bg)] px-3.5 py-3"><div className="text-[12px] text-[var(--muted)]">{r.k}</div>
            <div className={`mt-0.5 text-[17px] font-bold tabular-nums ${r.color || "text-[var(--ink)]"}`}>{money(r.v)}</div></div>)}
        </div>
      </div>
    </section>

    <div className="flex flex-wrap items-start gap-5">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
        {/* 2 — is the month on track */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
          <h3 className="mb-3.5 text-[16px] font-bold text-[var(--navy)]">هل الشهر على المسار؟</h3>
          {t.health && <button type="button" onClick={() => go("pnl")} className={`mb-4 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-right text-[13px] font-semibold ${t.health.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-900"}`}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${t.health.ok ? "bg-emerald-600" : "bg-red-600"}`} /><span className="min-w-0 flex-1">{t.health.text}</span><span className="shrink-0 text-[12px] underline">الربح والخسارة ‹</span></button>}
          <Pace label="المبيعات قبل الضريبة" t={b.sales} field="sales" targets={t.month.targets} saved={load} />
          <Collect c={t.collect} go={go} frac={b.day / b.days} />
          <Pace label="صافي الربح" t={b.profit} field="profit" targets={t.month.targets} saved={load} />
          <Breakeven be={b.breakeven} />
          <div className="text-[12px] text-[var(--muted)]">الخط الذهبي = ما يُفترض بلوغه حتى اليوم بوتيرة متساوية.</div>
        </section>

        {/* 3 — the trend */}
        <Months data={t.chart} today={t.today} onOpen={mm => { pickMonth(mm); go("pnl"); }} />
      </div>

      {/* 4 — today's list */}
      <aside className="min-w-0 flex-[1_1_360px] rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
        <div className="flex items-center justify-between gap-2"><h3 className="text-[16px] font-bold text-[var(--navy)]">قائمة اليوم</h3>
          <span className="text-[12px] text-[var(--muted)]">{t.actions.list.length} بنود{t.actions.hidden > 0 && <> · <button type="button" onClick={() => void act(null, "restore")} className="font-semibold text-[var(--navy)] hover:underline">أعد {t.actions.hidden} مخفي</button></>}</span></div>
        {!t.actions.list.length && <div className="py-8 text-center text-sm text-[var(--muted)]">لا شيء عاجل اليوم</div>}
        <div className="mt-2">{t.actions.list.map(a => <div key={a.id} className="flex items-start gap-2.5 border-t border-[var(--border)] py-3 first:border-t-0">
          <span className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${DOT[a.level]}`} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold text-[var(--ink)]">{a.title}</div>
            <div className="mt-0.5 text-[12.5px] text-[var(--muted)]">{a.text}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button type="button" onClick={() => a.href ? router.push(a.href) : a.party && a.kind ? open(a.kind, a.party) : go(a.tab as Tab)} className="rounded-lg bg-[var(--sky-soft)] px-2.5 py-1.5 text-[12.5px] font-semibold text-[var(--navy)] hover:bg-[var(--sky-border)]">{a.cta}</button>
              <button type="button" onClick={() => void act(a.id, "snooze")} title="أخفه حتى الغد" className="rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-2.5 py-1.5 text-[12.5px] text-[var(--muted)] hover:text-[var(--navy)]">غداً</button>
              <button type="button" onClick={() => void act(a.id, "done")} title="أخفه أسبوعاً" className="rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-2.5 py-1.5 text-[12.5px] text-[var(--muted)] hover:text-emerald-700">تم</button>
            </div>
          </div>
          {a.amount !== null && <span className="shrink-0 whitespace-nowrap text-[13px] font-bold tabular-nums text-[var(--navy)]">{num(a.amount)}</span>}
        </div>)}</div>
        {t.actions.more > 0 && <div className="mt-1 border-t border-[var(--border)] pt-3 text-center text-[12px] text-[var(--muted)]">و{t.actions.more} بنود أقل أهمية تظهر بعد إنجاز ما فوقها</div>}
      </aside>
    </div>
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

/** A month target against where it should be by today; a missing target is set right here. */
function Pace({ label, t, field, targets, saved }: { label: string; t: Target; field: "sales" | "profit"; targets: { sales: number | null; profit: number | null }; saved: () => Promise<void> }) {
  const toast = useToast();
  const [edit, setEdit] = useState<string | null>(null);
  async function save() {
    const v = edit === "" ? null : Number(edit);
    if (v !== null && !(v >= 0)) { toast("أدخل رقماً صحيحاً", "error"); return; }
    const body = { monthly_sales_target: field === "sales" ? v : targets.sales, monthly_profit_target: field === "profit" ? v : targets.profit };
    const r = await sendJson("/api/admin/finance/settings", body);
    const j = await r.json().catch(() => null);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    setEdit(null); toast("حُفظ الهدف", "success"); await saved();
  }
  if (edit !== null) return <div className={row}>
    <div className="mb-1.5 text-[13.5px] font-semibold">هدف {label} الشهري</div>
    <div className="flex gap-1.5"><input autoFocus type="number" min={0} value={edit} onChange={e => setEdit(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void save(); if (e.key === "Escape") setEdit(null); }} className="w-full min-w-0 rounded-lg border border-[var(--border-strong)] px-2.5 py-1.5 text-sm tabular-nums" placeholder="بالريال قبل الضريبة" />
      <button type="button" onClick={() => void save()} className="rounded-lg bg-[var(--navy)] px-3 text-xs font-semibold text-white">حفظ</button>
      <button type="button" onClick={() => setEdit(null)} className="rounded-lg px-2 text-xs">إلغاء</button></div>
  </div>;
  if (t.target === null) return <div className={`${row} flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--border-strong)] px-3 py-2.5`}>
    <span className="text-[13.5px]"><b className="font-semibold">{label}</b> · <b className="tabular-nums">{sar(t.actual)}</b> حتى اليوم</span>
    <button type="button" onClick={() => setEdit("")} className="text-[12.5px] font-semibold text-[var(--navy)] hover:underline">حدّد هدفاً شهرياً +</button></div>;
  const ok = !!t.on_track;
  return <div className={row}>
    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-[13.5px]"><span className="font-semibold">{label}</span>
      <span className="text-[var(--muted)]"><b className="tabular-nums text-[var(--ink)]">{num(t.actual)}</b> من <button type="button" onClick={() => setEdit(String(t.target))} title="عدّل الهدف" className="tabular-nums underline decoration-dotted hover:text-[var(--navy)]">{num(t.target)}</button>{t.projected !== null && <> · المتوقع <span className="tabular-nums">{num(t.projected)}</span></>} · {badge(ok)}</span></div>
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
