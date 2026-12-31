"use client";
import { getJson, sendJson } from "@/lib/send-json";
import { LoadFailed } from "@/components/useLoad";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseAmount } from "@/lib/amount";
import { forecastSales, optionalMoney } from "@/lib/input-payloads";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import type { CashBasisData } from "@/lib/cash-basis";
import {avgSales, defaultFloor, accuracy, annuity, compareTerms, defaultOpts, expensesOf, extraSalesNeeded, forecast, forecastMonths, SCENARIOS, suggestInjection, type FcRow, type Injection, type Scenario } from "@/lib/forecast";
import { monthLabel } from "@/lib/fmt";
import type { Tab } from "./AccountsHub";
import { sar, short, C, Card, Hint } from "./kit";
import { AppExpenses } from "./app-expenses";
import { WhatIf } from "./whatif";

export type CashNow = { balance: CashBasisData["balance"]; vat_due: number };
/** For the live figures only: what the field reads as now (0 while blank or unreadable). Saving checks every field with the shared parser. */
const n = (s: string) => { const v = parseAmount(s, { allowBlank: true, allowNegative: true }); return v.ok ? v.value ?? 0 : 0; };
const fmt = (v: number) => Math.round(v).toLocaleString("en-US");
const uid = () => Math.random().toString(36).slice(2, 9);
const blank = (s: string | undefined) => s === undefined || s.trim() === "";

/* ═══════════════ السيولة: التوقع الوحيد في البرنامج ═══════════════ */
export function CashSection({ go, onNow }: { go: (t: Tab) => void; onNow?: (x: CashNow) => void }) {
  const toast = useToast();
  const [d, setD] = useState<CashBasisData | null>(null);
  const [sales, setSales] = useState<Record<string, string>>({});
  const [floor, setFloor] = useState("");
  const [opex, setOpex] = useState("");
  const [inj, setInj] = useState<Injection[]>([]);
  const [sc, setSc] = useState<Scenario>("base");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bal, setBal] = useState("");
  const [sug, setSug] = useState<ReturnType<typeof suggestInjection> | "none" | null>(null);
  const [terms, setTerms] = useState(false);
  const [err, setErr] = useState("");
  const [badNums, setBadNums] = useState<Record<string, string>>({});
  const markBad = useCallback((key: string, error: string) => setBadNums(x => { const y = { ...x }; if (error) y[key] = error; else delete y[key]; return y; }), []);

  const [failed, setFailed] = useState(""), turn = useRef(0), has = useRef(false);
  const load = useCallback(async (keepEdits = false) => {
    const mine = ++turn.current, r = await getJson<CashBasisData>("/api/admin/finance/forecast");
    if (mine !== turn.current) return;
    if (!r.ok) { if (has.current) toast(r.error, "error"); else setFailed(r.error); return; }
    const j = r.data; has.current = true; setFailed("");
    setD(j);
    const vat_due = Object.values(j.basis.vat_open as Record<string, number>).reduce((s, v) => s + v, 0);
    onNow?.({ balance: j.balance, vat_due: Math.max(0, vat_due) });
    if (keepEdits) return;
    setInj(j.saved.injections || []); setFloor(j.saved.floor === null ? "" : fmt(j.saved.floor)); setOpex(j.saved.opex === null ? "" : fmt(j.saved.opex));
    setSales(Object.fromEntries(Object.entries(j.saved.sales as Record<string, number>).map(([m, v]) => [m, fmt(v)])));
    setBal(j.balance.source === "manual" && j.balance.total !== null ? fmt(j.balance.total) : ""); setDirty(false);
  }, [toast, onNow]);
  useEffect(() => { void load(); }, [load]);

  const b = d?.basis;
  const months = useMemo(() => b ? forecastMonths(b.today) : [], [b]);
  // the starting figure for each month: the average of the last three closed months
  const avg = useMemo(() => d ? avgSales(d.actual, d.basis.today) : 0, [d]);
  const o = useMemo(() => {
    if (!d) return null;
    const x = defaultOpts(d.basis, { opex: blank(opex) ? null : n(opex) });
    return { ...x, collect: Math.min(1, Math.max(0.1, x.collect + SCENARIOS[sc].collect)) };
  }, [d, opex, sc]);
  const typed = useMemo(() => Object.fromEntries(months.map(m => [m, blank(sales[m]) ? avg : n(sales[m])])), [months, sales, avg]);
  const S = useMemo(() => Object.fromEntries(months.map(m => [m, typed[m] * SCENARIOS[sc].sales])), [months, typed, sc]);
  const fc = useMemo(() => b && o ? forecast(b, o, S, inj) : null, [b, o, S, inj]);
  const without = useMemo(() => b && o && inj.length ? forecast(b, o, S, []) : null, [b, o, S, inj]);
  // the safe floor: one month of the expected expenses, unless the owner set one
  const defFloor = b && o ? defaultFloor(b, o) : 0;
  const fl = blank(floor) ? defFloor : n(floor);
  const alt = useMemo(() => b && o ? extraSalesNeeded(b, o, S, inj, fl) : null, [b, o, S, inj, fl]);
  const acc = useMemo(() => d ? accuracy(d.saved.sales, d.actual, d.basis.today) : [], [d]);
  const termRows = useMemo(() => b && o && terms ? compareTerms(b, o, S, inj, fl, 10) : [], [b, o, S, inj, fl, terms]);

  if (failed) return <LoadFailed error={failed} retry={() => void load()} />;
  if (!d || !b || !o || !fc) return <div className="h-40 animate-pulse rounded-2xl bg-white" />;
  const below = fc.below(fl);
  const edit = (f: () => void) => { f(); setDirty(true); setSug(null); setErr(""); };
  const setAll = (f: (i: number) => number) => edit(() => setSales(s => ({ ...s, ...Object.fromEntries(months.slice(1).map((m, i) => [m, fmt(f(i))])) })));
  const put = async (body: unknown, ok: string) => {
    setErr("");
    try {
      const r = await sendJson("/api/admin/finance/forecast", body);
      const j = await r.json().catch(() => null);
      if (!r.ok) { setErr(j?.error || "تعذر الحفظ؛ لم يُغيَّر شيء."); return false; }
      toast(ok, "success"); return true;
    } catch { setErr("تعذر الاتصال بالخادم؛ لم يُحفظ شيء، وبقيت القيم المكتوبة كما هي."); return false; }
  };
  async function save() {
    if (saving) return;
    // every field is read with the shared parser first; one that can't be read stops the save and nothing is sent
    const s = forecastSales(months, sales, avg, monthLabel), f = optionalMoney(floor, "الحد الآمن"), x = optionalMoney(opex, "المصروفات المعتادة شهرياً");
    const injBad = Object.entries(badNums).find(([k]) => inj.some(i => k.startsWith(`${i.id}:`)));
    const problem = !s.ok ? s.error : !f.ok ? f.error : !x.ok ? x.error : injBad ? injBad[1] : "";
    if (problem || !s.ok || !f.ok || !x.ok) { setErr(problem); return; }
    setSaving(true);
    try {
      const ok = await put({ forecast: { sales: s.body, floor: f.body, opex: x.body, injections: inj } }, "تم حفظ التوقع");
      if (ok) { setDirty(false); await load(true); }
    } finally { setSaving(false); }
  }
  async function saveBalance() {
    const v = optionalMoney(bal, "رصيد البنك", true);
    if (!v.ok) { setErr(v.error); return; }
    if (v.body === null) return;
    if (await put({ cash_balance: v.body }, "تم حفظ الرصيد")) await load(true);
  }
  const addInj = (x: Omit<Injection, "id">) => edit(() => setInj(l => [...l, { ...x, id: uid() }]));
  const tone = fc.lowest.balance < 0 ? "red" : below ? "amber" : "green";
  const next = months[1];
  const usualDaftra = d.usual.daftra, gmPct = Math.round(o.gm * 100);

  return <div className="space-y-4">
    <p role="alert" aria-live="assertive" className={err ? "rounded-xl bg-red-50 px-3 py-2 text-[12.5px] font-bold text-red-800" : "sr-only"}>{err}</p>
    {/* ── the balance it starts from ── */}
    {d.balance.source !== "daftra" && <Card title="رصيد البنك اليوم" hint="لا ترسل دفترة أرصدة حسابات البنك، لذا أدخل رصيدك الفعلي اليوم ليبدأ منه التوقع. وإذا أرسلتها دفترة لاحقاً، تُستخدم تلقائياً.">
      <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <input value={bal} onChange={e => { setBal(e.target.value); setErr(""); }} inputMode="decimal" dir="ltr" placeholder="مثلاً 250,000" className="w-44 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-left font-bold" />
        <button type="button" disabled={blank(bal)} onClick={() => void saveBalance()} className="rounded-xl bg-[var(--navy)] px-3.5 py-1.5 text-xs font-bold text-white disabled:opacity-40">حفظ الرصيد</button>
        <span className="text-[var(--muted)]">{d.balance.as_of ? `آخر تحديث ${d.balance.as_of}` : "لم يُسجَّل رصيد بعد — يبدأ التوقع من الصفر"}</span>
      </div>
    </Card>}

    {/* ── 1. sales ── */}
    <Card title="١. المبيعات المتوقعة" hint="اكتب ما تتوقع بيعه في كل شهر قبل الضريبة. الشهر الحالي بمبيعاته كاملة، ويُخصم منه ما سُجّل في دفترة حتى اليوم. الحقل الفارغ يأخذ متوسط آخر ثلاثة أشهر."
      right={<div className="flex gap-1 rounded-xl bg-[var(--bg)] p-1">{(Object.keys(SCENARIOS) as Scenario[]).map(k =>
        <button key={k} type="button" onClick={() => setSc(k)} className={`rounded-lg px-2.5 py-1 text-xs font-bold ${sc === k ? "bg-white text-[var(--navy)] shadow-sm" : "text-[var(--muted)]"}`}>{SCENARIOS[k].label}</button>)}</div>}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">{months.map((m, i) => <label key={m} className={`rounded-xl p-2 ${i === 0 ? "bg-[var(--sky-light)]" : "bg-[var(--bg)]"}`}>
        <span className="text-[11.5px] font-bold text-[var(--muted)]">{monthLabel(m)}{i === 0 ? " (الحالي)" : ""}</span>
        <input value={sales[m] ?? ""} placeholder={fmt(avg)} inputMode="decimal" dir="ltr" onChange={e => { const v = e.target.value; edit(() => setSales(s => ({ ...s, [m]: v }))); }}
          className="mt-1 w-full rounded-lg border border-[var(--border)] bg-white px-2 py-1.5 text-left text-[13px] font-bold tabular-nums" />
        {i === 0 && <span className="mt-0.5 block text-[10.5px] text-[var(--muted)]">بِيع حتى اليوم {short(b.sold_this_month)}</span>}
      </label>)}</div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px]">
        <span className="text-[var(--muted)]">متوسط آخر 3 أشهر {sar(avg)}</span>
        <button type="button" onClick={() => setAll(() => avg)} className="rounded-full bg-[var(--sky-light)] px-2.5 py-1 font-bold text-[var(--navy)]">كلها = المتوسط</button>
        <button type="button" onClick={() => setAll(() => typed[next])} className="rounded-full bg-[var(--sky-light)] px-2.5 py-1 font-bold text-[var(--navy)]">انسخ {monthLabel(next).split(" ")[0]} للباقي</button>
        <button type="button" onClick={() => setAll(i => typed[next] * Math.pow(1.05, i))} className="rounded-full bg-[var(--sky-light)] px-2.5 py-1 font-bold text-[var(--navy)]">نمو 5% شهرياً</button>
        {sc !== "base" && <span className="font-bold text-amber-700">{SCENARIOS[sc].label}: المبيعات ×{SCENARIOS[sc].sales} ونسبة التحصيل {SCENARIOS[sc].collect > 0 ? "+" : ""}{Math.round(SCENARIOS[sc].collect * 100)} نقطة</span>}
        {months.slice(1).some(m => d.goal_sales[m]) && <button type="button" title="مبيعات كل شهر كما وزّعها «هدف السنة» على المواسم"
          onClick={() => edit(() => setSales(s => ({ ...s, ...Object.fromEntries(months.slice(1).filter(m => d.goal_sales[m]).map(m => [m, fmt(d.goal_sales[m])])) })))}
          className="rounded-full bg-[var(--sky-light)] px-2.5 py-1 font-bold text-[var(--navy)]">من هدف السنة</button>}
      </div>
      <p className="mt-2 rounded-xl bg-[var(--bg)] px-3 py-2 text-[11.5px] leading-5">
        <b>ثمن البضاعة محسوب:</b> كل ريال مبيعات يقابله {gmPct > 0 ? 100 - gmPct : "—"}% تكلفة بضاعة (متوسط دفترة، وهو الهامش نفسه في نقطة التعادل) تُدفع للموردين مع ضريبتها بعد {b.lag_out === 0 ? "الشهر نفسه" : `${b.lag_out} ${b.lag_out === 1 ? "شهر" : "أشهر"}`}،
        ويُحصَّل ثمن البيع مع ضريبته بعد {b.lag_in === 0 ? "الشهر نفسه" : `${b.lag_in} ${b.lag_in === 1 ? "شهر" : "أشهر"}`} — حسب متوسط مواعيد الاستحقاق في فواتير دفترة.</p>
    </Card>

    {/* ── 2. expenses ── */}
    <Card title="٢. المصروفات المتوقعة" hint="رقم واحد يُستخدم في التوقع ونقطة التعادل والأهداف: المصروفات المعتادة شهرياً من دفترة، مضافاً إليها ما تسجله هنا من مصروفات غير مسجلة في دفترة.">
      <div className="flex flex-wrap items-end gap-3 text-[12.5px]">
        <label><span className="block text-[11px] font-bold text-[var(--muted)]">المصروفات المعتادة شهرياً</span>
          <input value={opex} placeholder={fmt(usualDaftra)} inputMode="decimal" dir="ltr" onChange={e => { const v = e.target.value; edit(() => setOpex(v)); }} className="mt-0.5 w-36 rounded-lg border border-[var(--border)] px-2 py-1.5 text-left font-bold" /></label>
        <span className="pb-2 text-[var(--muted)]">{blank(opex) ? `متوسط دفترة لآخر ${d.usual.months} ${d.usual.months === 1 ? "شهر" : "أشهر"}` : <>رقمك أنت · متوسط دفترة {sar(usualDaftra)} <button type="button" onClick={() => edit(() => setOpex(""))} className="font-bold text-[var(--navy)] underline">ارجع إليه</button></>}</span>
        <button type="button" onClick={() => go("expenses")} className="pb-2 text-xs font-bold text-[var(--navy)] hover:underline">تفاصيل المصروفات الفعلية ‹</button>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-1.5 text-center text-[11px] sm:grid-cols-7">{months.map((m, i) => <div key={m} className="rounded-lg bg-[var(--bg)] px-1 py-1.5">
        <div className="text-[var(--muted)]">{monthLabel(m).split(" ")[0]}</div><b className="tabular-nums">{short(expensesOf(b, o, m))}</b>
        {(b.additions[m] || 0) > 0 && <div className="text-[10px] text-amber-700">+{short(b.additions[m])} مسجلة هنا</div>}
        {i === 0 && <div className="text-[10px] text-[var(--muted)]">بعد خصم {short(b.spent_this_month)} في دفترة</div>}
      </div>)}</div>
      <div className="mt-3"><AppExpenses today={b.today} reload={() => void load(true)} /></div>
    </Card>

    {/* ── 3. the result ── */}
    <div className={`flex items-start gap-3 rounded-2xl border p-4 text-[13px] font-bold leading-6 ${tone === "red" ? "border-red-200 bg-red-50 text-red-900" : tone === "amber" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-950"}`}>
      <Icon name={below ? "flag" : "check"} size={20} />
      <span>{below ? `${fc.lowest.balance < 0 ? "ستنفد السيولة" : "ستنخفض السيولة دون الحد الآمن"} في ${below.label}: أقل رصيد ${sar(fc.lowest.balance)} في ${fc.lowest.label}، والحد الآمن ${sar(fl)}.`
        : `تبقى السيولة فوق الحد الآمن حتى ${fc.shown.at(-1)!.label} — أقل رصيد ${sar(fc.lowest.balance)} في ${fc.lowest.label}.`}
        {without && <span className="block text-[12px] font-normal">بدون الضخ: أقل رصيد {sar(without.lowest.balance)} في {without.lowest.label}.</span>}</span>
    </div>

    <Card title="٣. الرصيد المتوقع شهراً بشهر" hint="يبدأ من رصيد البنك اليوم. الخط: الرصيد في نهاية الشهر؛ الأعمدة: صافي الشهر؛ الخط المتقطع: الحد الآمن."
      right={<div className="flex flex-wrap items-center gap-2 text-[11.5px]">
        <label className="flex items-center gap-1"><span className="text-[var(--muted)]">الحد الآمن</span>
          <input value={floor} placeholder={fmt(defFloor)} inputMode="decimal" dir="ltr" onChange={e => { const v = e.target.value; edit(() => setFloor(v)); }} className="w-24 rounded-lg border border-[var(--border)] px-2 py-1 text-left font-bold" />
          <Hint text="أقل رصيد تريد ألا تنزل عنه. الافتراضي مصروفات شهر واحد من المصروفات المتوقعة." /></label>
        <label className="flex items-center gap-1"><span className="text-[var(--muted)]">يُحصَّل من الفواتير المفتوحة</span>
          <select value={Math.round(b.collect * 100)} onChange={async e => { if (await put({ collect_pct: Number(e.target.value) }, "تم الحفظ")) await load(true); }} className="rounded-lg border border-[var(--border)] px-1.5 py-1 font-bold">
            {[100, 95, 90, 85, 80, 70, 60, 50].map(v => <option key={v} value={v}>{v}%</option>)}</select></label>
        <label className="flex items-center gap-1"><span className="text-[var(--muted)]">الإقرار الضريبي</span>
          <select value={b.vat_filing} onChange={async e => { if (await put({ vat_filing: e.target.value }, "تم الحفظ")) await load(true); }} className="rounded-lg border border-[var(--border)] px-1.5 py-1 font-bold">
            <option value="quarterly">ربع سنوي</option><option value="monthly">شهري</option></select></label>
      </div>}>
      <BalanceChart rows={fc.shown} floor={fl} />
      <div className="-mx-4 mt-3 overflow-x-auto px-4"><table className="w-full min-w-[860px] text-[12px] tabular-nums">
        <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]">{[["الشهر", ""], ["المبيعات", "المبيعات المتوقعة؛ الشهر الحالي: الباقي منه فقط"], ["التحصيل", "الفواتير المفتوحة في دفترة + ثمن المبيعات المتوقعة مع الضريبة"],
          ["فواتير الموردين", "الفواتير المفتوحة في دفترة بعد خصم المقاصة المفتوحة"], ["ثمن البضاعة", "بضاعة المبيعات المتوقعة بتكلفتها مع الضريبة"], ["المصروفات", "المصروفات المتوقعة"], ["الضريبة", "صافي ضريبة القيمة المضافة عند موعد الإقرار"],
          ["الضخ", ""], ["الأقساط", ""], ["الصافي", ""], ["الرصيد", ""]].map(([h, t]) => <th key={h} className="whitespace-nowrap p-2 first:text-right">{h}{t && <Hint text={t} />}</th>)}</tr></thead>
        <tbody>{fc.shown.map(r => <tr key={r.m} className={`border-b border-[var(--border)] ${r.balance < fl ? "bg-red-50/40" : ""}`}>
          <td className="p-2 text-right font-bold">{r.label}</td><td className="p-2 text-center">{r.sales ? short(r.sales) : "—"}</td>
          <td className="p-2 text-center text-emerald-700">{short(r.collections)}</td><td className="p-2 text-center">{r.suppliers ? short(r.suppliers) : "—"}</td>
          <td className="p-2 text-center">{r.goods ? short(r.goods) : "—"}</td><td className="p-2 text-center">{short(r.expenses)}</td>
          <td className="p-2 text-center">{r.vat ? short(r.vat) : "—"}</td><td className="p-2 text-center font-bold text-emerald-700">{r.inject ? short(r.inject) : "—"}</td>
          <td className="p-2 text-center">{r.installment ? short(r.installment) : "—"}</td>
          <td className={`p-2 text-center ${r.net < 0 ? "text-red-700" : "text-emerald-700"}`}>{short(r.net)}</td>
          <td className={`p-2 text-center font-bold ${r.balance < 0 ? "text-red-700" : r.balance < fl ? "text-amber-700" : ""}`}>{short(r.balance)}</td>
        </tr>)}</tbody></table></div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
        <span>من تحصّل منهم ومن تؤجّل له: <button type="button" onClick={() => go("clients")} className="font-bold text-[var(--navy)] hover:underline">العملاء والتحصيل</button> · <button type="button" onClick={() => go("suppliers")} className="font-bold text-[var(--navy)] hover:underline">الموردون</button></span>
        <button type="button" disabled={!dirty || saving} onClick={() => void save()} className="rounded-xl bg-[var(--navy)] px-4 py-1.5 text-xs font-bold text-white disabled:opacity-40">{saving ? "جارٍ الحفظ…" : dirty ? "حفظ التوقع" : "التوقع محفوظ"}</button>
      </div>
    </Card>

    {/* ── 4. injection ── */}
    <Card title="٤. ضخ سيولة" hint="مبلغ يدخل في شهر محدد: من الشركاء (لا يُسدَّد)، أو تمويل يُسدَّد بأقساط شهرية ثابتة بعد فترة سماح. يظهر أثره فوراً في الرصيد أعلاه.">
      <div className="space-y-2">{inj.map((x, i) => {
        const set = (p: Partial<Injection>) => edit(() => setInj(l => l.map((y, j) => j === i ? { ...y, ...p } : y)));
        return <div key={x.id} className="flex flex-wrap items-end gap-2 rounded-xl bg-[var(--bg)] p-2 text-[12px]">
          <Sel label="النوع" value={x.kind} onChange={v => set({ kind: v as Injection["kind"], n: v === "loan" ? x.n || 12 : 0, rate: v === "loan" ? x.rate || 10 : 0 })} opts={[["capital", "من الشركاء"], ["loan", "تمويل بأقساط"]]} />
          <Sel label="الشهر" value={x.month} onChange={v => set({ month: v })} opts={months.map(m => [m, monthLabel(m)])} />
          <Num label="المبلغ" value={x.amount} w="w-28" onChange={v => set({ amount: v })} onBad={e => markBad(`${x.id}:amount`, e)} />
          {x.kind === "loan" && <>
            <Num label="عدد الأقساط" value={x.n} w="w-16" decimals={0} onChange={v => set({ n: Math.max(1, Math.round(v)) })} onBad={e => markBad(`${x.id}:n`, e)} />
            <Num label="الفائدة السنوية %" value={x.rate} w="w-16" max={60} onChange={v => set({ rate: v })} onBad={e => markBad(`${x.id}:rate`, e)} />
            <Num label="أشهر السماح" value={x.grace} w="w-16" decimals={0} max={24} onChange={v => set({ grace: Math.round(v) })} onBad={e => markBad(`${x.id}:grace`, e)} />
            <span className="pb-1.5 text-[11px] text-[var(--muted)]">القسط {sar(x.amount * annuity(x.rate, x.n))}</span></>}
          <button type="button" aria-label="حذف" onClick={() => edit(() => setInj(l => l.filter((_, j) => j !== i)))} className="mr-auto rounded-lg p-1.5 text-red-700 hover:bg-red-50"><Icon name="trash" size={15} /></button>
        </div>;
      })}</div>
      <div className="mt-2 flex flex-wrap gap-2 text-[12px]">
        <button type="button" onClick={() => addInj({ month: below?.m ?? next, amount: 0, kind: "capital", n: 0, rate: 0, grace: 0 })} className="rounded-xl border border-[var(--border)] px-3 py-1.5 font-bold">+ ضخ من الشركاء</button>
        <button type="button" onClick={() => addInj({ month: below?.m ?? next, amount: 0, kind: "loan", n: 12, rate: 10, grace: 0 })} className="rounded-xl border border-[var(--border)] px-3 py-1.5 font-bold">+ تمويل بأقساط</button>
        {below && <>
          <button type="button" onClick={() => setSug(suggestInjection(b, o, S, inj, fl, "capital") ?? "none")} className="rounded-xl bg-[var(--navy)] px-3 py-1.5 font-bold text-white">اقترح أقل ضخ من الشركاء</button>
          <button type="button" onClick={() => setTerms(!terms)} className="rounded-xl bg-[var(--navy)] px-3 py-1.5 font-bold text-white">{terms ? "إخفاء مقارنة التمويل" : "قارن مدد التمويل"}</button></>}
      </div>
      {sug && <div className="mt-2 rounded-xl bg-[var(--sky-light)] p-3 text-[12.5px] leading-6">
        {sug === "none" ? "لا حاجة إلى ضخ — الرصيد فوق الحد الآمن." : <><b>ضخ من الشركاء {sar(sug.amount)} في {sug.label}</b> يُبقي الرصيد فوق الحد الآمن في كل الأشهر.
          <button type="button" onClick={() => addInj({ month: sug.month, amount: sug.amount, kind: "capital", n: 0, rate: 0, grace: 0 })} className="mr-2 rounded-lg bg-[var(--navy)] px-2.5 py-1 text-xs font-bold text-white">أضفه</button></>}
      </div>}
      {terms && below && <div className="-mx-4 mt-3 overflow-x-auto px-4"><table className="w-full min-w-[560px] text-[12px] tabular-nums">
        <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]">{["المدة", "أقل تمويل يكفي", "القسط الشهري", "تكلفة التمويل", "آخر قسط", ""].map(h => <th key={h} className="p-2 first:text-right">{h}</th>)}</tr></thead>
        <tbody>{termRows.map(t => <tr key={t.n} className="border-b border-[var(--border)]">
          <td className="p-2 text-right font-bold">{t.n} شهراً</td>
          {t.feasible ? <><td className="p-2 text-center font-bold">{sar(t.amount)}</td><td className="p-2 text-center">{sar(t.installment)}</td><td className="p-2 text-center">{sar(t.cost)}</td>
            <td className="p-2 text-center">{t.last_payment ? monthLabel(t.last_payment) : "—"}</td>
            <td className="p-2 text-center"><button type="button" onClick={() => addInj({ month: t.month, amount: t.amount, kind: "loan", n: t.n, rate: t.rate, grace: 0 })} className="rounded-lg bg-[var(--navy)] px-2.5 py-1 text-xs font-bold text-white">أضفه</button></td></>
            : <td colSpan={5} className="p-2 text-center text-red-700">لا يكفي أي مبلغ بهذه المدة: الأقساط تعيد الرصيد تحت الحد الآمن</td>}
        </tr>)}</tbody></table>
        <div className="mt-1 text-[11px] text-[var(--muted)]">بفائدة 10% سنوياً دون سماح، ويُستلم التمويل في {below.label}. عدّل الفائدة أو السماح من سطر التمويل بعد إضافته.</div></div>}
      {below && alt && <div className="mt-3 rounded-xl border border-[var(--border)] p-3 text-[12.5px] leading-6">
        <b>بدلاً من الضخ:</b> {alt.blocked.length
          ? <>زيادة المبيعات وحدها لا تكفي، لأن تحصيلها يأتي بعد {alt.blocked.join("، ")}. حصّل المتأخرات من العملاء أو أجّل ما يمكن من دفعات الموردين.</>
          : <>زد المبيعات {sar(alt.amount)} شهرياً فوق ما كتبت، أو حصّل المتأخرات وأجّل ما يمكن من دفعات الموردين.</>}
      </div>}
      {dirty && <div className="mt-2 text-[11.5px] font-bold text-amber-700">لديك تغييرات لم تُحفظ — اضغط «حفظ التوقع».</div>}
    </Card>

    <WhatIf d={d} o={o} sales={S} base={typed} inj={inj} floor={fl} />

    {acc.length > 0 && <Card title="دقة التوقع" hint="توقعاتك المحفوظة للأشهر التي انتهت، مقارنة بالمبيعات الفعلية في دفترة.">
      <div className="space-y-1 text-[12.5px]">{acc.map(a => <div key={a.m} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] py-1.5">
        <span className="font-bold">{a.label}</span><span className="text-[var(--muted)]">توقعت {sar(a.forecast)} · الفعلي {sar(a.actual)}</span>
        <b className={a.diff < 0 ? "text-red-700" : "text-emerald-700"}>{a.diff < 0 ? "−" : "+"}{sar(Math.abs(a.diff))}{a.pct !== null ? ` (${a.pct}%)` : ""}</b></div>)}</div>
    </Card>}
  </div>;
}

function Sel({ label, value, onChange, opts }: { label: string; value: string; onChange: (v: string) => void; opts: string[][] }) {
  return <label><span className="block text-[10.5px] text-[var(--muted)]">{label}</span>
    <select value={value} onChange={e => onChange(e.target.value)} className="mt-0.5 rounded-lg border border-[var(--border)] bg-white px-2 py-1.5 font-bold">{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>;
}
/** A number field that passes on only what it can read; while the text can't be read it says why and tells the page (`onBad`). */
function Num({ label, value, onChange, onBad, w, decimals = 2, max }: { label: string; value: number; onChange: (v: number) => void; onBad: (error: string) => void; w: string; decimals?: number; max?: number }) {
  const [s, setS] = useState(value ? fmt(value) : "");
  const [bad, setBad] = useState("");
  useEffect(() => { if (!bad && n(s) !== value) setS(value ? fmt(value) : ""); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (t: string) => {
    setS(t);
    const r = parseAmount(t, { label, allowBlank: true, decimals, max });
    const e = r.ok ? "" : r.error;
    setBad(e); onBad(e);
    if (r.ok) onChange(r.value ?? 0);
  };
  return <label><span className="block text-[10.5px] text-[var(--muted)]">{label}</span>
    <input value={s} inputMode="decimal" dir="ltr" aria-invalid={!!bad} onChange={e => change(e.target.value)} className={`mt-0.5 rounded-lg border bg-white px-2 py-1.5 text-left font-bold ${bad ? "border-red-400" : "border-[var(--border)]"} ${w}`} />
    {bad && <span role="alert" className="mt-0.5 block max-w-48 text-[10.5px] text-red-700">{bad}</span>}</label>;
}

function BalanceChart({ rows, floor }: { rows: FcRow[]; floor: number }) {
  const W = 760, H = 215, pad = 30;
  const vals = [floor, 0, ...rows.map(r => r.balance), ...rows.map(r => r.net)];
  const lo = Math.min(...vals), hi = Math.max(...vals) || 1;
  const y = (v: number) => H - pad - (v - lo) / (hi - lo || 1) * (H - 2 * pad);
  const step = (W - 2 * pad) / rows.length, x = (i: number) => W - pad - step * (i + 0.5);
  const line = rows.map((r, i) => `${i ? "L" : "M"}${x(i)},${y(r.balance)}`).join(" ");
  return <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="الرصيد المتوقع">
    <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} stroke="var(--border)" />
    <line x1={pad} x2={W - pad} y1={y(floor)} y2={y(floor)} stroke={C.amber} strokeDasharray="5 4" />
    <text x={W - pad} y={y(floor) - 4} fontSize="10" fill={C.amber}>الحد الآمن {short(floor)}</text>
    {rows.map((r, i) => <g key={r.m}>
      <rect x={x(i) - step * 0.18} width={step * 0.36} y={Math.min(y(0), y(r.net))} height={Math.max(1, Math.abs(y(0) - y(r.net)))} fill={r.net < 0 ? C.red : C.green} opacity="0.35" rx="3" />
      {r.inject > 0 && <text x={x(i)} y={H - 22} textAnchor="middle" fontSize="10.5" fontWeight="700" fill={C.green}>+ضخ {short(r.inject)}</text>}
      <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--muted)">{r.label.split(" ")[0]}</text>
    </g>)}
    <path d={line} fill="none" stroke={C.teal} strokeWidth="2.5" />
    {rows.map((r, i) => <g key={`p${r.m}`}><circle cx={x(i)} cy={y(r.balance)} r="4" fill={r.balance < floor ? C.red : C.teal} />
      <text x={x(i)} y={y(r.balance) - 8} textAnchor="middle" fontSize="10.5" fontWeight="700" fill={r.balance < 0 ? C.red : "var(--ink)"}>{short(r.balance)}</text></g>)}
  </svg>;
}
