"use client";
import { send, sendJson } from "@/lib/send-json";
import { LoadFailed, useLoad } from "@/components/useLoad";
import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/Toast";
import { goalBody, goalPreviewTotal } from "@/lib/input-payloads";
import { parseAmount } from "@/lib/amount";
import { planFeasible, SEASONS, splitGoal, type Lift, type Season } from "@/lib/goal";
import type { GoalData } from "@/lib/goal-data";
import { sar, short, mLabel, Hint } from "./kit";

const NO_SALES = "تعذّر حساب المبيعات المطلوبة";
const SEASON_TONE: Record<Season, string> = { ramadan: "bg-emerald-50 text-emerald-800", adha: "bg-amber-50 text-amber-800", yearend: "bg-sky-50 text-sky-800" };
const yearLabel = (ms: string[]) => ms[0].slice(0, 4) === ms[11].slice(0, 4) ? `سنة ${ms[0].slice(0, 4)}` : `${mLabel(ms[0], true)} – ${mLabel(ms[11], true)}`;

/* ─── the year's profit goal, spread over the seasons ─── */
export function GoalCard({ stamp }: { stamp: string }) {
  const toast = useToast();
  const [from, setFrom] = useState<string | null>(null);
  const { d, err: failed, load } = useLoad<GoalData>(`/api/admin/finance/goal${from ? `?from=${from}` : ""}`, true), first = useRef(stamp);
  const [edit, setEdit] = useState(false);
  const [total, setTotal] = useState("");
  const [lift, setLift] = useState<Record<Season, string>>({ ramadan: "0", adha: "0", yearend: "0" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!d) return;
    const j = d;
    setEdit(!j.saved); setTotal(String(Math.round(j.plan.total)));
    setLift(Object.fromEntries(j.lift.map(l => [l.season, String(Math.round(l.value * 100))])) as Record<Season, string>);
  }, [d]);
  useEffect(() => { if (first.current !== stamp) { first.current = stamp; void load(); } }, [load, stamp]);

  const liftNum = useMemo(() => Object.fromEntries((Object.keys(SEASONS) as Season[]).map(s => { const v = parseAmount(lift[s], { allowNegative: true, decimals: 1 }); return [s, (v.ok ? v.value ?? 0 : 0) / 100]; })) as Lift, [lift]);
  const typedTotal = goalPreviewTotal(total);
  // the preview rounds the goal to whole riyals, as the save does
  const preview = useMemo(() => d && edit && typedTotal !== null ? splitGoal(Math.round(typedTotal), d.months, d.gm / 100, d.opex, liftNum, d.opex_by) : null, [d, edit, typedTotal, liftNum]);
  if (failed) return <LoadFailed error={`هدف السنة: ${failed}`} retry={() => void load()} />;
  if (!d) return null;
  const plan = preview ?? d.plan, p = d.progress, cur = d.today.slice(0, 7);
  const max = Math.max(1, ...plan.split.map(x => Math.abs(x.profit)), ...p.rows.map(r => Math.abs(r.actual_profit ?? 0)));
  const season = d.seasons.find(s => s.days_away >= 0);

  async function save() {
    if (busy) return;
    const built = goalBody(d!.months[0], total, d!.lift.map(l => ({ season: l.season, label: l.label, value: lift[l.season], learned: l.learned })));
    if (!built.ok) { setErr(built.error); return; }   // nothing is sent; the saved goal stays as it is
    await submit(() => sendJson("/api/admin/finance/goal", built.body, "PUT"), "اعتُمد هدف السنة، وأصبح هدف كل شهر منه");
  }
  async function remove() {
    if (busy || !confirm(`حذف هدف الربح لـ${yearLabel(d!.months)}؟ تبقى نسب المواسم كما هي.`)) return;
    await submit(() => send(`/api/admin/finance/goal?from=${d!.months[0]}`, { method: "DELETE" }), "حُذف هدف السنة");
  }
  async function submit(call: () => Promise<Response>, ok: string) {
    setBusy(true); setErr("");
    try {
      const r = await call(), j = await r.json().catch(() => null);
      if (!r.ok) { setErr(j?.error || "تعذر الحفظ؛ لم يُغيَّر شيء."); return; }
      toast(ok, "success"); await load();
    } catch { setErr("تعذر الاتصال بالخادم؛ لم يُحفظ شيء، وبقيت القيم المكتوبة كما هي."); }
    finally { setBusy(false); }
  }

  return <section id="goal" className="scroll-mt-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-[16px] font-bold text-[var(--navy)]">هدف الربح · {yearLabel(d.months)}<Hint text="يُوزَّع الهدف على الأشهر بحسب مبيعات المواسم: رمضان وعيد الفطر وعيد الأضحى بالتقويم الهجري (أم القرى)، ونهاية السنة وبدايتها. يُحسب أولاً ما يلزم من مبيعات (الهدف + مصروفات السنة ÷ هامش مجمل الربح)، ثم ربح كل شهر = مبيعاته × الهامش − مصروفاته." /></h3>
      <div className="flex gap-1 rounded-[10px] bg-[var(--bg)] p-[3px] ring-1 ring-[var(--border)]">
        {d.years.map(y => <button key={y} type="button" onClick={() => setFrom(y)} className={`rounded-lg px-3 py-1 text-[12px] font-bold ${d.months[0] === y ? "bg-white text-[var(--navy)] shadow-sm" : "text-[var(--muted)]"}`}>{y.slice(5) === "01" ? y.slice(0, 4) : `${y.slice(0, 4)}/${Number(y.slice(0, 4)) + 1}`}</button>)}
      </div>
    </div>

    {d.saved && !edit && <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
      <Box k="هدف السنة" v={sar(d.plan.total)} />
      {p.rows.some(r => r.state === "closed") ? <>
        <Box k="المحقق حتى الشهر الماضي" v={sar(p.ytd)} sub={`المطلوب حتى الآن ${sar(p.ytd_target)}`} />
        <Box k={p.gap < 0 ? "متأخر عن الخطة" : "متقدم على الخطة"} v={sar(Math.abs(p.gap))} tone={p.gap < 0 ? "text-red-700" : "text-emerald-700"} />
      </> : <>
        <Box k="تبدأ السنة" v={mLabel(d.months[0], true)} sub="يظهر الفعلي مقابل الهدف بعد أول شهر" />
        <Box k="هدف أول شهر" v={sar(d.plan.split[0].profit)} sub={planFeasible(d.plan) ? `بمبيعات ${sar(d.plan.split[0].sales, 2)}` : NO_SALES} />
      </>}
      <Box k="المتبقي للسنة" v={sar(Math.max(0, p.left))} sub={planFeasible(d.plan) ? `مبيعات السنة اللازمة ${sar(d.plan.sales, 2)}` : NO_SALES} />
    </div>}

    {edit && <div className="mb-4 rounded-xl bg-[var(--bg)] p-4">
      <div className="text-[13px] leading-6">
        {d.proposal.months > 0 ? <>ربح آخر {d.proposal.months} شهراً مكتملاً {d.proposal.months < 12 ? "(محسوباً لسنة كاملة) " : ""}<b>{sar(d.proposal.base)}</b>، مع نمو {d.proposal.growth}% = نقترح <b>{sar(d.proposal.total)}</b>.</>
          : "لا توجد أشهر مكتملة كافية لاقتراح هدف؛ اكتب الهدف الذي تريده."}
        <span className="text-[var(--muted)]"> هامش مجمل الربح {d.gm}% · المصروفات المتوقعة {d.opex_by ? `من الموازنة المعتمدة (${sar(Object.values(d.opex_by).reduce((t, v) => t + v, 0) / Object.keys(d.opex_by).length)} شهرياً في المتوسط)` : `${sar(d.opex)} شهرياً`}.</span>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="w-48"><span className="mb-1 block text-[12px] font-semibold">هدف صافي الربح للسنة (ر.س)</span>
          <input value={total} onChange={e => { setTotal(e.target.value); setErr(""); }} aria-invalid={!!err} aria-describedby="goal-err" inputMode="decimal" dir="ltr" className="w-full rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2 text-sm tabular-nums" /></label>
        {d.lift.map(l => <label key={l.season} className="w-40"><span className="mb-1 block text-[12px] font-semibold">زيادة {l.label} %</span>
          <input value={lift[l.season]} inputMode="decimal" dir="ltr" disabled={l.learned} onChange={e => { setLift(x => ({ ...x, [l.season]: e.target.value })); setErr(""); }}
            className="w-full rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2 text-sm tabular-nums disabled:bg-[var(--bg)] disabled:text-[var(--muted)]" />
          <span className="mt-0.5 block text-[11px] text-[var(--muted)]">{l.learned ? "من مبيعاتك السابقة" : "تقديرك: لا يغطيه سجل المبيعات"}</span></label>)}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void save()} className="rounded-full bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? "جارٍ الحفظ…" : "اعتمد الهدف"}</button>
        {d.saved && <button type="button" onClick={() => { setEdit(false); void load(); }} className="rounded-full px-3 py-2 text-sm font-bold text-[var(--navy)]">إلغاء</button>}
        {d.saved && <button type="button" disabled={busy} onClick={() => void remove()} className="mr-auto rounded-full px-3 py-2 text-sm font-bold text-red-700 disabled:opacity-50">احذف الهدف</button>}
      </div>
      <p id="goal-err" role="alert" aria-live="assertive" className={err ? "mt-2 rounded-xl bg-red-50 px-3 py-2 text-[12.5px] text-red-800" : "sr-only"}>{err}</p>
    </div>}

    {!planFeasible(plan) && <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-[12.5px] leading-6 text-red-800">{NO_SALES}: هامش مجمل الربح ({Math.round(plan.gm * 1000) / 10}%) صفر أو سالب، فلا تكفي أي مبيعات لبلوغ الهدف. راجع التسعير أو التكلفة قبل اعتماد الهدف.</p>}
    {(plan.rounding?.profit || plan.rounding?.sales) ? <p className="mb-2 text-[11.5px] text-[var(--muted)]">تسوية تقريب: وُزِّعت {sar(Math.abs(plan.rounding.profit), 2)} من الربح{plan.rounding.sales ? ` و${sar(Math.abs(plan.rounding.sales), 2)} من المبيعات` : ""} هللةً هللةً على الأشهر ذات الكسور الأكبر، ليطابق مجموع الأشهر هدف السنة ومبيعاتها بالهللة.</p> : null}
    {/* month by month: the target profit, and the actual once the month has started */}
    <div className="grid grid-cols-12 items-end gap-1.5" style={{ height: 150 }}>
      {plan.split.map(m => {
        const a = p.rows.find(r => r.m === m.m)?.actual_profit ?? null, h = (v: number) => `${Math.max(2, Math.abs(v) / max * 100)}%`;
        return <div key={m.m} className="flex h-full flex-col justify-end gap-0.5" title={`${mLabel(m.m, true)}: هدف الربح ${sar(m.profit, 2)} · المبيعات اللازمة ${m.sales === null || !planFeasible(plan) ? "تعذّر حسابها" : sar(m.sales, 2)}${a !== null ? ` · الفعلي ${sar(a)}` : ""}`}>
          <div className="flex h-full items-end justify-center gap-[3px]">
            <div className="w-2.5 rounded-t" style={{ height: h(m.profit), background: m.profit < 0 ? "#e7b8b3" : "var(--sky-border)" }} />
            {a !== null && !edit && <div className="w-2.5 rounded-t" style={{ height: h(a), background: a < 0 ? "#b42318" : a >= m.profit ? "#2e8a5c" : "#c2620e" }} />}
          </div>
        </div>;
      })}
    </div>
    <div className="mt-1 grid grid-cols-12 gap-1.5 text-center text-[10.5px]">
      {plan.split.map(m => <div key={m.m} className={m.m === cur ? "font-bold text-[var(--navy)]" : "text-[var(--muted)]"}>{mLabel(m.m)}
        <div className="tabular-nums">{short(m.profit)}</div>
        {m.seasons.map(s => <div key={s} className={`mt-0.5 truncate rounded px-0.5 text-[9.5px] ${SEASON_TONE[s]}`}>{s === "ramadan" ? "رمضان" : s === "adha" ? "الأضحى" : "نهاية السنة"}</div>)}</div>)}
    </div>
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--muted)]">
      <span><i className="ml-1 inline-block h-2 w-2 rounded-sm bg-[var(--sky-border)]" />هدف الربح</span>
      {!edit && <><span><i className="ml-1 inline-block h-2 w-2 rounded-sm bg-[#2e8a5c]" />بلغ الهدف</span><span><i className="ml-1 inline-block h-2 w-2 rounded-sm bg-[#c2620e]" />دون الهدف</span></>}
      {d.saved && !edit && <button type="button" onClick={() => setEdit(true)} className="mr-auto font-bold text-[var(--navy)] hover:underline">عدّل الهدف</button>}
    </div>

    {season && <div className="mt-3 rounded-xl bg-[var(--bg)] px-3.5 py-2.5 text-[12.5px] leading-6">
      <b>{season.label}</b> {season.days_away === 0 ? "يبدأ اليوم" : `بعد ${season.days_away} يوماً`} ({season.start}).
      {season.sales > 0 && <> المبيعات المتوقعة في أشهره {sar(season.sales)}، تكلفتها نحو {sar(season.cogs)} من البضاعة، ويتأخر تحصيلها 60–90 يوماً، فاحسب الشراء والسيولة قبله.</>}
    </div>}
  </section>;
}

function Box({ k, v, sub, tone }: { k: string; v: string; sub?: string; tone?: string }) {
  return <div className="rounded-xl bg-[var(--bg)] px-3.5 py-3"><div className="text-[12px] text-[var(--muted)]">{k}</div>
    <div className={`mt-0.5 text-[17px] font-bold tabular-nums ${tone || "text-[var(--ink)]"}`}>{v}</div>
    {sub && <div className="mt-0.5 text-[11px] text-[var(--muted)]">{sub}</div>}</div>;
}
