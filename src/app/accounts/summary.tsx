"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Open, Tab } from "./AccountsHub";
import { sar, C, Card, ExcelBtn, MonthChart } from "./kit";
import { useToast } from "@/components/Toast";
import type { TodayData } from "@/lib/today-data";
import type { Action } from "@/lib/today";

export function Tile({ label, value, sub, tone, onClick, hint }: { label: string; value: string; sub?: React.ReactNode; tone?: "good" | "bad" | "warn"; onClick?: () => void; hint?: string }) {
  const El = onClick ? "button" : "div";
  return <El type={onClick ? "button" : undefined} onClick={onClick} title={hint} className={`group min-w-0 rounded-[22px] border border-[var(--border)] bg-[var(--card)] px-3.5 py-3.5 text-right sm:px-5 sm:py-4 transition ${onClick ? "hover:-translate-y-0.5 hover:border-[var(--sky-border)] hover:shadow-lg" : ""}`}>
    <div className="text-[13px] font-semibold text-[var(--muted)]">{label}</div>
    <div className={`mt-1 break-words text-[19px] font-extrabold leading-tight tabular-nums sm:text-[26px] ${tone === "bad" ? "text-red-700" : "text-[var(--ink)]"}`}>{value}</div>
    {sub && <div className={`mt-1 text-[12px] font-medium ${tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-700" : "text-[var(--muted)]"}`}>{sub}</div>}
  </El>;
}
export const Delta = ({ v, inverse = false }: { v: number | null; inverse?: boolean }) => v === null ? null
  : <span className={(v >= 0) !== inverse ? "text-emerald-700" : "text-red-700"}>{v >= 0 ? "▲" : "▼"} {Math.abs(Math.round(v))}%</span>;


const LV: Record<Action["level"], [string, string]> = { danger: ["bg-red-50", "bg-red-600"], warn: ["bg-amber-50", "bg-amber-500"], info: ["bg-[var(--sky-light)]", "bg-[var(--navy)]"] };
const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const longDate = (d: string) => { const t = new Date(`${d}T12:00:00Z`); return `${DAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };

/**
 * «الملخص»: the owner's morning page. Always today and the current month (no period), built by the same server builder as the morning
 * report: where the money is today, whether the month is on track, and one ranked list of what needs the owner.
 */
export function Summary({ go, open, pickMonth, stamp, excel }: { go: (t: Tab) => void; open: Open; pickMonth: (m: string) => void; stamp: string; excel: string }) {
  const toast = useToast(), router = useRouter();
  const [t, setT] = useState<TodayData | null>(null);
  const [err, setErr] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch("/api/admin/finance/today", { cache: "no-store" }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (r?.ok && j?.money) { setT(j); setErr(false); } else setErr(true);
  }, []);
  useEffect(() => { void load(); }, [load, stamp]);

  async function act(id: string | null, mode: "snooze" | "done" | "restore") {
    const r = await fetch("/api/admin/finance/today", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, mode }) });
    const j = await r.json().catch(() => null);
    if (r.ok && j?.money) { setT(j); toast(mode === "snooze" ? "أُجِّل إلى الغد" : mode === "done" ? "أُخفي لأسبوع — يعود إن بقي قائماً" : "أُعيدت كل البنود", "success"); }
    else toast(j?.error || "تعذر الحفظ", "error");
  }
  async function copy() {
    if (!t) return;
    try { await navigator.clipboard.writeText(t.briefing.text); toast("نُسخ التقرير — الصقه حيث تشاء", "success"); } catch { toast("تعذر النسخ", "error"); }
  }

  if (err && !t) return <div className="rounded-2xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">تعذر تحميل الملخص. <button type="button" onClick={() => void load()} className="font-bold underline">إعادة المحاولة</button></div>;
  if (!t) return <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-4">{[0, 1, 2, 3].map(i => <div key={i} className="h-32 animate-pulse rounded-[22px] bg-[var(--card)]" />)}</div><div className="h-56 animate-pulse rounded-2xl bg-[var(--card)]" /></div>;
  const m = t.money, b = t.budget, c = t.collect;
  return <div className="space-y-4">
    {/* greeting */}
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1"><div className="text-[17px] font-extrabold text-[var(--navy)]">صباح الخير — ملخص اليوم</div>
        <div className="text-[12.5px] text-[var(--muted)]">{longDate(t.today)} · {t.month.label}: اليوم {b.day} من {b.days}</div></div>
      <button type="button" onClick={() => void copy()} className="rounded-full border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-xs font-bold text-[var(--navy)] transition hover:border-[var(--sky-border)]" title="نص التقرير الصباحي نفسه الذي يُرسَل تلقائياً">انسخ التقرير</button>
      <ExcelBtn href={excel} />
    </div>

    {/* 1 — where the money is today */}
    <section>
      <h2 className="mb-2 text-[13px] font-extrabold text-[var(--muted)]">أين أموالك اليوم</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="الرصيد اليوم" value={m.cash.total === null ? "—" : sar(m.cash.total)} onClick={() => go("cash")} tone={m.cash.ok === false ? "bad" : undefined}
          sub={<span className={m.cash.ok === false ? "text-red-700" : m.cash.ok ? "text-emerald-700" : ""}>{m.cash.verdict}</span>} hint={`البنك والخزينة. الحد الآمن ${sar(m.cash.floor)} — من «توقع النقد».`} />
        <Tile label="لك لدى العملاء" value={sar(m.ar.total)} onClick={() => go("clients")}
          sub={m.ar.overdue > 0 ? <span className="text-red-700">منها {sar(m.ar.overdue)} متأخرة لدى {m.ar.overdue_parties} عميل</span> : "لا توجد متأخرات"} hint="شاملاً الضريبة، حتى اليوم" />
        <Tile label="عليك للموردين" value={sar(m.ap.net)} onClick={() => go("suppliers")}
          sub={<>{m.ap.offsets > 0 && <span className="text-emerald-700">بعد مقاصة {sar(m.ap.offsets)} · </span>}{m.ap.week > 0 ? <span className="text-amber-700">{sar(m.ap.week)} مستحقة هذا الأسبوع</span> : "لا مستحقات هذا الأسبوع"}</>}
          hint="الرصيد في دفترة مطروحاً منه فروق الأسعار التي لم يخصمها المورد بعد" />
        <Tile label="المخزون بالتكلفة" value={sar(m.stock.value)} onClick={() => go("products")}
          sub={<>{m.stock.cover !== null && <>يكفي نحو {m.stock.cover} شهر · </>}{m.stock.order.count > 0 ? <span className={m.stock.order.approved ? "text-emerald-700" : "text-amber-700"}>طلب الشهر {sar(m.stock.order.total)}{m.stock.order.approved ? " معتمد" : " بانتظار الاعتماد"}</span> : "لا طلب هذا الشهر"}</>}
          hint="التغطية = قيمة المخزون ÷ متوسط تكلفة المبيعات الشهرية لآخر ثلاثة أشهر" />
      </div>
    </section>

    {/* 2 — is the month on track */}
    <Card title="هل الشهر على المسار؟" hint="أرقام الشهر الحالي حتى اليوم. الخط الداكن في كل شريط = ما يُفترض بلوغه حتى اليوم بوتيرة متساوية.">
      {t.health && <button type="button" onClick={() => go("pnl")} className={`mb-3 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-right text-[13px] font-bold ${t.health.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-900"}`}>
        <span className={`h-2 w-2 shrink-0 rounded-full ${t.health.ok ? "bg-emerald-500" : "bg-red-500"}`} /><span className="min-w-0 flex-1">{t.health.text}</span><span className="shrink-0 text-[11.5px] underline">الربح والخسارة ‹</span></button>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Meter label="المبيعات" t={b.sales} field="sales" targets={t.month.targets} saved={load} />
        <Meter label="صافي الربح" t={b.profit} field="profit" targets={t.month.targets} saved={load} />
        <Breakeven be={b.breakeven} />
        <Collect c={c} go={go} frac={b.day / b.days} />
      </div>
    </Card>

    {/* 3 — today's list + the trend */}
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <Card title="قائمة اليوم" className="lg:col-span-3" hint="كل ما يحتاجك من صفحات التطبيق في قائمة واحدة، الأخطر ثم الأكبر مبلغاً. «غداً» يخفي البند حتى الغد، و«تم» يخفيه أسبوعاً ثم يعود إن بقي قائماً."
        right={t.actions.hidden > 0 ? <button type="button" onClick={() => void act(null, "restore")} className="text-[11.5px] font-bold text-[var(--navy)] hover:underline">أعد {t.actions.hidden} بند مخفي</button> : undefined}>
        {!t.actions.list.length && <div className="rounded-xl bg-emerald-50 p-4 text-center text-sm font-bold text-emerald-800">لا شيء عاجل اليوم 👍</div>}
        <div className="space-y-2">{t.actions.list.map(a => { const [box, dot] = LV[a.level]; return <div key={a.id} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-3.5 py-3 ${box}`}>
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />
          <div className="min-w-0 flex-1"><div className="text-[14px] font-bold text-[var(--ink)]">{a.title}</div><div className="text-[12px] text-[var(--muted)]">{a.text}</div></div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" onClick={() => a.href ? router.push(a.href) : a.party && a.kind ? open(a.kind, a.party) : go(a.tab as Tab)} className="rounded-full bg-[var(--navy)] px-3 py-1.5 text-xs font-bold text-white">{a.cta} ‹</button>
            <button type="button" onClick={() => void act(a.id, "snooze")} title="أخفه حتى الغد" className="rounded-full border border-[var(--border)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-bold text-[var(--muted)] hover:text-[var(--navy)]">غداً</button>
            <button type="button" onClick={() => void act(a.id, "done")} title="أخفه أسبوعاً" className="rounded-full border border-[var(--border)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-bold text-[var(--muted)] hover:text-emerald-700">تم ✓</button>
          </div>
        </div>; })}</div>
        {t.actions.more > 0 && <div className="mt-2 text-center text-[11.5px] text-[var(--muted)]">و{t.actions.more} بنود أقل أهمية — تظهر بعد إنجاز ما فوقها</div>}
      </Card>
      <Card title="آخر ستة أشهر" className="lg:col-span-2" hint="المبيعات وصافي الربح شهرياً — اضغط على شهر لفتح أرقامه في «الربح والخسارة».">
        <MonthChart data={t.chart} series={[{ key: "sales", label: "المبيعات", color: C.mint }, { key: "net", label: "صافي الربح", color: C.green }]} onPick={mm => { pickMonth(mm); go("pnl"); }} height={200} />
      </Card>
    </div>
  </div>;
}

type Target = import("@/lib/budget").Target;
const bar = (pct: number, cls: string, mark: number | null) => <div className="relative mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--bg)]">
  <div className={`h-full rounded-full ${cls}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
  {mark !== null && <div className="absolute inset-y-0 w-0.5 bg-[var(--navy)]" style={{ right: `${Math.min(100, mark)}%` }} title="ما يُفترض بلوغه حتى اليوم" />}
</div>;

/** A month target against where it should be by today; a missing target is set right here. */
function Meter({ label, t, field, targets, saved }: { label: string; t: Target; field: "sales" | "profit"; targets: { sales: number | null; profit: number | null }; saved: () => Promise<void> }) {
  const toast = useToast();
  const [edit, setEdit] = useState<string | null>(null);
  async function save() {
    const v = edit === "" ? null : Number(edit);
    if (v !== null && !(v >= 0)) { toast("أدخل رقماً صحيحاً", "error"); return; }
    const body = { monthly_sales_target: field === "sales" ? v : targets.sales, monthly_profit_target: field === "profit" ? v : targets.profit };
    const r = await fetch("/api/admin/finance/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    setEdit(null); toast("حُفظ الهدف", "success"); await saved();
  }
  const box = "rounded-2xl border border-[var(--border)] bg-[var(--card)] px-4 py-3";
  if (edit !== null) return <div className={box}>
    <div className="text-[13px] font-bold text-[var(--ink)]">هدف {label} الشهري</div>
    <div className="mt-2 flex gap-1.5"><input autoFocus type="number" min={0} value={edit} onChange={e => setEdit(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void save(); if (e.key === "Escape") setEdit(null); }} className="w-full min-w-0 rounded-lg border border-[var(--border)] px-2 py-1.5 text-sm tabular-nums" placeholder="بالريال قبل الضريبة" />
      <button type="button" onClick={() => void save()} className="rounded-lg bg-[var(--navy)] px-3 text-xs font-bold text-white">حفظ</button>
      <button type="button" onClick={() => setEdit(null)} className="rounded-lg px-2 text-xs">إلغاء</button></div>
  </div>;
  if (t.target === null) return <button type="button" onClick={() => setEdit("")} className="rounded-2xl border border-dashed border-[var(--border)] px-4 py-3 text-right transition hover:border-[var(--sky-border)]">
    <div className="text-[13px] font-bold text-[var(--ink)]">{label}</div><b className="mt-1 block text-[20px] tabular-nums text-[var(--navy)]">{sar(t.actual)}</b>
    <span className="text-[11.5px] font-bold text-[var(--sky-deep)]">حدّد هدفاً شهرياً +</span></button>;
  const ok = !!t.on_track;
  return <div className={box}>
    <div className="flex items-baseline justify-between gap-2"><span className="text-[13px] font-bold text-[var(--ink)]">{label}</span>
      <span className={`text-[11.5px] font-bold ${ok ? "text-emerald-700" : "text-amber-700"}`}>{ok ? "على المسار" : "دون المطلوب"}</span></div>
    <div className="mt-1 flex items-baseline gap-1.5"><b className="text-[20px] tabular-nums text-[var(--navy)]">{sar(t.actual)}</b><span className="text-[12px] text-[var(--muted)]">{Math.round(t.pct || 0)}%</span></div>
    {bar(t.pct || 0, ok ? "bg-emerald-500" : "bg-amber-500", t.target ? (t.expected_by_now || 0) / t.target * 100 : null)}
    <div className="mt-1.5 text-[11px] text-[var(--muted)]">الهدف <button type="button" onClick={() => setEdit(String(t.target))} className="font-bold text-[var(--navy)] hover:underline">{sar(t.target)}</button>{t.projected !== null && <> · المتوقع <b className="text-[var(--ink)]">{sar(t.projected)}</b></>}</div>
  </div>;
}

function Breakeven({ be }: { be: import("@/lib/budget").Budget["breakeven"] }) {
  return <div className={`rounded-2xl border px-4 py-3 ${be.reached ? "border-emerald-200 bg-emerald-50" : "border-[var(--border)] bg-[var(--card)]"}`}>
    <div className="flex items-baseline justify-between gap-2"><span className="text-[13px] font-bold text-[var(--ink)]">نقطة التعادل</span>
      <span className={`text-[11.5px] font-bold ${be.reached ? "text-emerald-700" : "text-amber-700"}`}>{be.reached ? "تم تجاوزها ✓" : "لم تُبلَغ بعد"}</span></div>
    {be.sales === null ? <div className="mt-1 text-[12px] text-[var(--muted)]">يلزم هامش ربح معروف لحسابها.</div> : <>
      <div className="mt-1 flex items-baseline gap-1.5"><b className="text-[20px] tabular-nums text-[var(--navy)]">{sar(be.sales)}</b><span className="text-[12px] text-[var(--muted)]">{Math.round(be.covered_pct || 0)}%</span></div>
      {bar(be.covered_pct || 0, be.reached ? "bg-emerald-500" : "bg-[var(--sky)]", null)}
      <div className="mt-1.5 text-[11px] text-[var(--muted)]">{be.reached ? "كل بيع بعدها ربح" : `يتبقى ${sar(be.remaining)}`} · مصروفات {sar(be.fixed)} ÷ هامش {Math.round(be.gross_margin || 0)}%</div></>}
  </div>;
}

function Collect({ c, go, frac }: { c: TodayData["collect"]; go: (t: Tab) => void; frac: number }) {
  const ok = c.pct !== null && c.pct >= frac * 100;
  return <button type="button" onClick={() => go("collections")} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-4 py-3 text-right transition hover:border-[var(--sky-border)]">
    <div className="flex items-baseline justify-between gap-2"><span className="text-[13px] font-bold text-[var(--ink)]">التحصيل</span>
      {c.pct !== null && <span className={`text-[11.5px] font-bold ${ok ? "text-emerald-700" : "text-amber-700"}`}>{ok ? "على المسار" : "دون المطلوب"}</span>}</div>
    <div className="mt-1 flex items-baseline gap-1.5"><b className="text-[20px] tabular-nums text-[var(--navy)]">{sar(c.done)}</b><span className="text-[12px] text-[var(--muted)]">من {sar(c.target)}</span></div>
    {bar(c.pct || 0, ok ? "bg-emerald-500" : "bg-amber-500", frac * 100)}
    <div className="mt-1.5 text-[11px] text-[var(--muted)]">أمس {sar(c.yesterday)} · المطلوب اليوم <b className="text-[var(--ink)]">{sar(c.due_today)}</b>{c.overdue > 0 && <> · <span className="text-red-700">متأخر {sar(c.overdue)}</span></>}</div>
  </button>;
}
