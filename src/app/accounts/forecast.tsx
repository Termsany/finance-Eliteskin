"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import type { PlanInputs, PlanOpts } from "@/lib/cash-plan";
import { accuracy, extraSalesNeeded, forecast, nextMonths, salesArray, SCENARIOS, suggestInjection, type FcRow, type Injection, type Saved, type Scenario } from "@/lib/forecast";
import { monthLabel } from "@/lib/collections";
import { sar, short, C, Card } from "./kit";
import { CashPlan } from "./cash-plan";

type Data = { inputs: PlanInputs; opts: PlanOpts; saved: Saved; actual: Record<string, number>; fixed_monthly: number };
const n = (s: string) => { const v = Number(String(s).replace(/,/g, "")); return Number.isFinite(v) ? v : 0; };
const fmt = (v: number) => Math.round(v).toLocaleString("en-US");
const uid = () => Math.random().toString(36).slice(2, 9);

/* ═══════════════ توقع المبيعات والسيولة لستة أشهر، وضخ السيولة ═══════════════ */
export function SalesForecast() {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [sales, setSales] = useState<Record<string, string>>({});
  const [floor, setFloor] = useState("");
  const [inj, setInj] = useState<Injection[]>([]);
  const [sc, setSc] = useState<Scenario>("base");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [plan, setPlan] = useState(false);

  const load = useCallback(async () => {
    const j = await fetch("/api/admin/finance/forecast", { cache: "no-store" }).then(r => r.json()).catch(() => null);
    if (!j?.inputs) { toast(j?.error || "تعذر تحميل التوقع", "error"); return; }
    setD(j); setInj(j.saved.injections || []); setFloor(j.saved.floor === null ? "" : String(j.saved.floor));
    setSales(Object.fromEntries(Object.entries(j.saved.sales as Record<string, number>).map(([m, v]) => [m, fmt(v)]))); setDirty(false);
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  const months = useMemo(() => d ? nextMonths(d.inputs.today) : [], [d]);
  // prefill: the average of the last three closed months (or the company's monthly average)
  const avg = useMemo(() => {
    if (!d) return 0;
    const cur = d.inputs.today.slice(0, 7);
    const last = Object.entries(d.actual).filter(([m, v]) => m < cur && v > 0).sort().slice(-3).map(([, v]) => v);
    const a = last.length ? last.reduce((s, v) => s + v, 0) / last.length : d.inputs.base.sales;
    return Math.round(a / 1000) * 1000;
  }, [d]);
  const defFloor = d ? Math.round((d.fixed_monthly || d.inputs.base.opex) / 1000) * 1000 : 0;
  const fl = floor.trim() === "" ? defFloor : n(floor);
  const nums = useMemo(() => Object.fromEntries(months.map(m => [m, sales[m] === undefined || sales[m].trim() === "" ? avg : n(sales[m])])), [months, sales, avg]);
  const o = useMemo(() => d ? { ...d.opts, collect: Math.min(1, Math.max(0.1, d.opts.collect + SCENARIOS[sc].collect)) } : null, [d, sc]);
  const S = useMemo(() => d ? salesArray(d.inputs.today, nums, avg, SCENARIOS[sc].sales) : [], [d, nums, avg, sc]);
  const fc = useMemo(() => d && o ? forecast(d.inputs, o, S, inj) : null, [d, o, S, inj]);
  const without = useMemo(() => d && o && inj.length ? forecast(d.inputs, o, S, []) : null, [d, o, S, inj]);
  const alt = useMemo(() => d && o ? extraSalesNeeded(d.inputs, o, S, inj, fl) : null, [d, o, S, inj, fl]);
  const acc = useMemo(() => d ? accuracy(d.saved.sales, d.actual, d.inputs.today) : [], [d]);
  const [sug, setSug] = useState<{ kind: Injection["kind"]; r: ReturnType<typeof suggestInjection> } | null>(null);

  if (!d || !fc || !o) return <div className="h-40 animate-pulse rounded-2xl bg-white" />;
  const below = fc.below(fl);
  const edit = (f: () => void) => { f(); setDirty(true); setSug(null); };
  const setAll = (f: (m: string, i: number) => number) => edit(() => setSales(Object.fromEntries(months.map((m, i) => [m, fmt(f(m, i))]))));
  const suggest = (kind: Injection["kind"]) => setSug({ kind, r: suggestInjection(d.inputs, o, S, inj, fl, kind, 12, d.opts.rate || 10, 0) });

  async function save() {
    setSaving(true);
    const r = await fetch("/api/admin/finance/forecast", { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ sales: nums, floor: floor.trim() === "" ? null : n(floor), injections: inj }) });
    const j = await r.json().catch(() => null); setSaving(false);
    if (!r.ok) toast(j?.error || "تعذر الحفظ", "error"); else { toast("تم حفظ التوقع", "success"); setDirty(false); setD({ ...d!, saved: j.saved }); }
  }

  const tone = fc.lowest.balance < 0 ? "red" : below ? "amber" : "green";
  const banner = below
    ? `${fc.lowest.balance < 0 ? "ستنفد السيولة" : "ستنخفض السيولة دون الحد الآمن"} في ${below.label}: أقل رصيد ${sar(fc.lowest.balance)} في ${fc.lowest.label}، والحد الآمن ${sar(fl)}.`
    : `بهذه المبيعات تبقى السيولة فوق الحد الآمن طوال الأشهر الستة — أقل رصيد ${sar(fc.lowest.balance)} في ${fc.lowest.label}.`;

  return <div className="space-y-4">
    <Card title="توقع المبيعات لستة أشهر" hint="اكتب ما تتوقع بيعه كل شهر (قبل الضريبة). منه تُحسب السيولة: تحصيله بعد مدة السداد المعتادة، وشراء بضاعته من الموردين بتكلفتها، وضريبته، مع المصروفات الثابتة والفواتير المفتوحة في دفترة."
      right={<div className="flex gap-1 rounded-xl bg-[var(--bg)] p-1">{(Object.keys(SCENARIOS) as Scenario[]).map(k =>
        <button key={k} type="button" onClick={() => setSc(k)} className={`rounded-lg px-2.5 py-1 text-xs font-bold ${sc === k ? "bg-white text-[var(--navy)] shadow-sm" : "text-[var(--muted)]"}`}>{SCENARIOS[k].label}</button>)}</div>}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">{months.map(m => <label key={m} className="rounded-xl bg-[var(--bg)] p-2">
        <span className="text-[11.5px] font-bold text-[var(--muted)]">{monthLabel(m)}</span>
        <input value={sales[m] ?? ""} placeholder={fmt(avg)} inputMode="decimal" dir="ltr" onChange={e => { const v = e.target.value; edit(() => setSales(s => ({ ...s, [m]: v }))); }}
          className="mt-1 w-full rounded-lg border border-[var(--border)] bg-white px-2 py-1.5 text-left text-[13px] font-bold tabular-nums" />
      </label>)}</div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px]">
        <span className="text-[var(--muted)]">متوسط آخر 3 أشهر {sar(avg)}</span>
        <button type="button" onClick={() => setAll(() => avg)} className="rounded-full bg-[var(--sky-light)] px-2.5 py-1 font-bold text-[var(--navy)]">كلها = المتوسط</button>
        <button type="button" onClick={() => setAll(() => nums[months[0]])} className="rounded-full bg-[var(--sky-light)] px-2.5 py-1 font-bold text-[var(--navy)]">انسخ الشهر الأول للباقي</button>
        <button type="button" onClick={() => setAll((_, i) => nums[months[0]] * Math.pow(1.05, i))} className="rounded-full bg-[var(--sky-light)] px-2.5 py-1 font-bold text-[var(--navy)]">نمو 5% شهرياً</button>
        {sc !== "base" && <span className="font-bold text-amber-700">السيناريو {SCENARIOS[sc].label}: المبيعات ×{SCENARIOS[sc].sales} والتحصيل {SCENARIOS[sc].collect > 0 ? "+" : ""}{Math.round(SCENARIOS[sc].collect * 100)} نقطة</span>}
        <label className="mr-auto flex items-center gap-1.5"><span className="text-[var(--muted)]">الحد الآمن للرصيد</span>
          <input value={floor} placeholder={fmt(defFloor)} inputMode="decimal" dir="ltr" onChange={e => { const v = e.target.value; edit(() => setFloor(v)); }} className="w-28 rounded-lg border border-[var(--border)] px-2 py-1 text-left font-bold" /></label>
        <button type="button" disabled={!dirty || saving} onClick={() => void save()} className="rounded-xl bg-[var(--navy)] px-3.5 py-1.5 font-bold text-white disabled:opacity-40">{saving ? "جارٍ الحفظ…" : dirty ? "حفظ التوقع" : "محفوظ"}</button>
      </div>
    </Card>

    <div className={`flex items-start gap-3 rounded-2xl border p-4 text-[13px] font-bold leading-6 ${tone === "red" ? "border-red-200 bg-red-50 text-red-900" : tone === "amber" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-950"}`}>
      <Icon name={below ? "flag" : "check"} size={20} /><span>{banner}{without && <span className="block text-[12px] font-normal">بدون الضخ كان أقل رصيد {sar(without.lowest.balance)} في {without.lowest.label}.</span>}</span>
    </div>

    <Card title="الرصيد المتوقع شهراً بشهر" hint="الخط: الرصيد في نهاية كل شهر. الأعمدة: صافي ما دخل وخرج في الشهر. الخط المتقطع: الحد الآمن. الشهر الأول يبدأ من رصيد البنك والخزينة اليوم.">
      <BalanceChart rows={fc.rows} floor={fl} opening={d.inputs.opening} />
      <div className="-mx-4 mt-3 overflow-x-auto px-4"><table className="w-full min-w-[720px] text-[12px] tabular-nums">
        <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]">{["الشهر", "المبيعات", "التحصيل", "الموردون", "المصروفات", "الضريبة", "الضخ", "الأقساط", "الصافي", "الرصيد"].map(h => <th key={h} className="p-2 first:text-right">{h}</th>)}</tr></thead>
        <tbody>{fc.rows.map(r => <tr key={r.m} className={`border-b border-[var(--border)] ${r.balance < fl ? "bg-red-50/40" : ""}`}>
          <td className="p-2 text-right font-bold">{r.label}</td><td className="p-2 text-center">{r.sales ? short(r.sales) : "—"}</td>
          <td className="p-2 text-center text-emerald-700">{short(r.collections)}</td><td className="p-2 text-center">{short(r.suppliers)}</td><td className="p-2 text-center">{short(r.expenses)}</td>
          <td className="p-2 text-center">{r.vat ? short(r.vat) : "—"}</td><td className="p-2 text-center font-bold text-emerald-700">{r.inject ? short(r.inject) : "—"}</td>
          <td className="p-2 text-center">{r.installment ? short(r.installment) : "—"}</td>
          <td className={`p-2 text-center ${r.net < 0 ? "text-red-700" : "text-emerald-700"}`}>{short(r.net)}</td>
          <td className={`p-2 text-center font-extrabold ${r.balance < 0 ? "text-red-700" : r.balance < fl ? "text-amber-700" : ""}`}>{short(r.balance)}</td>
        </tr>)}</tbody></table></div>
      <div className="mt-1 text-[11px] text-[var(--muted)]">الشهر الحالي يشمل ما تبقى منه فقط. مبيعات الشهر تُحصَّل بعد {o.lagIn} {o.lagIn === 1 ? "شهر" : "أشهر"}، ويُحصَّل {Math.round(o.collect * 100)}% من الفواتير المفتوحة.</div>
    </Card>

    {/* ── injection ── */}
    <Card title="ضخ سيولة" hint="أضف مبلغاً يدخل في شهر محدد: من الشركاء (رأس مال لا يُسدَّد) أو تمويلاً يُسدَّد بأقساط شهرية ثابتة بعد فترة سماح. يُعاد حساب الرصيد فوراً.">
      <div className="space-y-2">{inj.map((x, i) => <div key={x.id} className="flex flex-wrap items-end gap-2 rounded-xl bg-[var(--bg)] p-2 text-[12px]">
        <Sel label="النوع" value={x.kind} onChange={v => edit(() => setInj(l => l.map((y, j) => j === i ? { ...y, kind: v as Injection["kind"], n: v === "loan" ? y.n || 12 : 0, rate: v === "loan" ? y.rate || d.opts.rate || 10 : 0 } : y)))}
          opts={[["capital", "من الشركاء"], ["loan", "تمويل بأقساط"]]} />
        <Sel label="الشهر" value={x.month} onChange={v => edit(() => setInj(l => l.map((y, j) => j === i ? { ...y, month: v } : y)))} opts={[d.inputs.today.slice(0, 7), ...months].map(m => [m, monthLabel(m)])} />
        <Num label="المبلغ" value={x.amount} w="w-28" onChange={v => edit(() => setInj(l => l.map((y, j) => j === i ? { ...y, amount: v } : y)))} />
        {x.kind === "loan" && <>
          <Num label="عدد الأقساط" value={x.n} w="w-16" onChange={v => edit(() => setInj(l => l.map((y, j) => j === i ? { ...y, n: Math.max(1, Math.round(v)) } : y)))} />
          <Num label="الفائدة السنوية %" value={x.rate} w="w-16" onChange={v => edit(() => setInj(l => l.map((y, j) => j === i ? { ...y, rate: v } : y)))} />
          <Num label="أشهر السماح" value={x.grace} w="w-16" onChange={v => edit(() => setInj(l => l.map((y, j) => j === i ? { ...y, grace: Math.round(v) } : y)))} />
          <span className="pb-1.5 text-[11px] text-[var(--muted)]">القسط {sar(x.amount * (x.rate > 0 ? x.rate / 1200 / (1 - Math.pow(1 + x.rate / 1200, -x.n)) : 1 / Math.max(1, x.n)))}</span>
        </>}
        <button type="button" aria-label="حذف" onClick={() => edit(() => setInj(l => l.filter((_, j) => j !== i)))} className="mr-auto rounded-lg p-1.5 text-red-700 hover:bg-red-50"><Icon name="trash" size={15} /></button>
      </div>)}</div>
      <div className="mt-2 flex flex-wrap gap-2 text-[12px]">
        <button type="button" onClick={() => edit(() => setInj(l => [...l, { id: uid(), month: (below?.m ?? months[0]), amount: 0, kind: "capital", n: 0, rate: 0, grace: 0 }]))} className="rounded-xl border border-[var(--border)] px-3 py-1.5 font-bold">+ ضخ من الشركاء</button>
        <button type="button" onClick={() => edit(() => setInj(l => [...l, { id: uid(), month: (below?.m ?? months[0]), amount: 0, kind: "loan", n: 12, rate: d.opts.rate || 10, grace: 0 }]))} className="rounded-xl border border-[var(--border)] px-3 py-1.5 font-bold">+ تمويل بأقساط</button>
        {below && <>
          <button type="button" onClick={() => suggest("capital")} className="rounded-xl bg-[var(--navy)] px-3 py-1.5 font-bold text-white">اقترح أقل ضخ يكفي</button>
          <button type="button" onClick={() => suggest("loan")} className="rounded-xl bg-[var(--navy)] px-3 py-1.5 font-bold text-white">اقترح أقل تمويل (12 قسطاً)</button></>}
        {inj.length > 0 && <span className="self-center text-[11px] text-[var(--muted)]">{dirty ? "لا تنسَ «حفظ التوقع» أعلاه" : ""}</span>}
      </div>
      {sug && <div className="mt-2 rounded-xl bg-[var(--sky-light)] p-3 text-[12.5px] leading-6">
        {!sug.r ? "لا حاجة إلى ضخ — الرصيد فوق الحد الآمن." : !sug.r.feasible ? "لا يكفي أي مبلغ من هذا النوع وحده: الأقساط تعيد الرصيد تحت الحد الآمن. جرّب ضخاً من الشركاء، أو مدة أطول، أو زد المبيعات."
          : <><b>{sug.kind === "capital" ? "ضخ من الشركاء" : "تمويل"} {sar(sug.r.amount)} في {sug.r.label}</b>
            {sug.kind === "loan" && <> — قسط شهري {sar(sug.r.installment)} حتى {sug.r.last_payment ? monthLabel(sug.r.last_payment) : "—"}، وتكلفته {sar(sug.r.cost)}</>}
            <button type="button" onClick={() => { const r = sug.r!; edit(() => setInj(l => [...l, { id: uid(), month: r.month, amount: r.amount, kind: sug.kind, n: sug.kind === "loan" ? 12 : 0, rate: sug.kind === "loan" ? d.opts.rate || 10 : 0, grace: 0 }])); }}
              className="mr-2 rounded-lg bg-[var(--navy)] px-2.5 py-1 text-xs font-bold text-white">أضفه</button></>}
      </div>}
      {below && alt && <div className="mt-3 rounded-xl border border-[var(--border)] p-3 text-[12.5px] leading-6">
        <b>بدلاً من الضخ:</b> {alt.blocked.length
          ? <>لا تكفي زيادة المبيعات وحدها لأن تحصيلها يأتي بعد {alt.blocked.join("، ")}. حصّل المتأخرات أو أجّل دفعات الموردين (التفاصيل في «التوقع الأسبوعي» أدناه).</>
          : <>زد المبيعات {sar(alt.amount)} شهرياً فوق ما كتبت، أو حصّل المتأخرات وأجّل ما يمكن من دفعات الموردين.</>}
      </div>}
      <button type="button" onClick={() => setPlan(!plan)} className="mt-3 text-xs font-bold text-[var(--navy)] hover:underline">{plan ? "إخفاء" : "مقارنة مدد التمويل بالتفصيل"} ‹</button>
      {plan && <div className="mt-3"><CashPlan /></div>}
    </Card>

    {acc.length > 0 && <Card title="التوقع مقابل الفعلي" hint="الأشهر التي انتهت من توقعاتك المحفوظة، مقارنة بالمبيعات الفعلية في دفترة.">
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
function Num({ label, value, onChange, w }: { label: string; value: number; onChange: (v: number) => void; w: string }) {
  const [s, setS] = useState(value ? fmt(value) : "");
  useEffect(() => { if (n(s) !== value) setS(value ? fmt(value) : ""); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return <label><span className="block text-[10.5px] text-[var(--muted)]">{label}</span>
    <input value={s} inputMode="decimal" dir="ltr" onChange={e => { setS(e.target.value); onChange(n(e.target.value)); }} className={`mt-0.5 rounded-lg border border-[var(--border)] bg-white px-2 py-1.5 text-left font-bold ${w}`} /></label>;
}

function BalanceChart({ rows, floor, opening }: { rows: FcRow[]; floor: number; opening: number }) {
  const W = 700, H = 215, pad = 30;
  const vals = [opening, floor, 0, ...rows.map(r => r.balance), ...rows.map(r => r.net)];
  const lo = Math.min(...vals), hi = Math.max(...vals) || 1;
  const y = (v: number) => H - pad - (v - lo) / (hi - lo || 1) * (H - 2 * pad);
  const step = (W - 2 * pad) / rows.length, x = (i: number) => W - pad - step * (i + 0.5);   // right to left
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
