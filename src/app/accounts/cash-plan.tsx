"use client";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { cashPlan, planRows, manualFinance, type PlanInputs, type PlanOpts } from "@/lib/cash-plan";
import { monthLabel } from "@/lib/collections";
import { sar, short, Card, Hint } from "./kit";

type Approved = { approved_at: string; target_sales: number; financing: number; term: number; installment: number; rate: number; grace: number; start: string | null } | null;

/** «خطة الخروج من أزمة السيولة»: the gap, the sales needed without financing, and the smallest financing per term. */
export function CashPlan() {
  const toast = useToast();
  const [inp, setInp] = useState<PlanInputs | null>(null);
  const [approved, setApproved] = useState<Approved>(null);
  const [o, setO] = useState<PlanOpts | null>(null);
  const [term, setTerm] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [picks, setPicks] = useState<Set<string>>(new Set());   // which plan products are included in the cost ratio
  useEffect(() => {
    fetch("/api/admin/finance/plan", { cache: "no-store" }).then(r => r.json()).then(j => {
      if (!j?.inputs) return; const p: PlanInputs = j.inputs;
      setInp(p); setApproved(j.approved); setPicks(new Set(p.products.map(x => x.key)));
      setO({ sales: Math.round(p.base.sales / 1000) * 1000, collect: 0.9, cut: 0, deferAp: 0, lagIn: p.lag_in, buffer: 0, rate: 10, grace: 0, cogsRatio: p.plan_cogs_ratio, financing: null });
    }).catch(() => {});
  }, []);
  const plan = useMemo(() => inp && o ? cashPlan(inp, o) : null, [inp, o]);
  const sel = plan ? plan.terms.find(t => t.n === (term ?? plan.suggestion?.n ?? plan.recommended)) || null : null;
  const autoFin = sel && sel.needed && sel.feasible ? sel : null;
  const manual = useMemo(() => inp && o && o.financing ? manualFinance(inp, o, o.sales, o.financing.F, o.financing.n) : null, [inp, o]);
  const useFin = manual ?? autoFin;
  const rows = useMemo(() => inp && o ? planRows(inp, o, o.sales, useFin ? { F: useFin.F, n: useFin.n, f0: useFin.f0 } : null, useFin ? useFin.H : 12) : null, [inp, o, useFin]);
  if (!inp || !o || !plan) return <div className="h-40 animate-pulse rounded-2xl bg-[var(--card)]" />;
  const set = (k: keyof PlanOpts, v: number) => setO({ ...o, [k]: v });
  const apply = (sales: number, n: number) => { setO({ ...o, sales, financing: null }); setTerm(n); };
  const ratioFrom = (keys: Set<string>) => {
    const sel2 = inp.products.filter(x => keys.has(x.key)); if (!sel2.length) return o.cogsRatio;
    const w = sel2.reduce((a, x) => a + x.qty_sold * x.price, 0);
    return Math.round((w > 0 ? sel2.reduce((a, x) => a + x.cost_ratio * x.qty_sold * x.price, 0) / w : sel2.reduce((a, x) => a + x.cost_ratio, 0) / sel2.length) * 1000) / 1000;
  };
  const togglePick = (key: string) => { const n = new Set(picks); if (n.has(key)) n.delete(key); else n.add(key); setPicks(n); setO({ ...o, cogsRatio: ratioFrom(n) }); };
  const cogsOfGoods = Math.round(o.sales * o.cogsRatio);
  const sg = plan.suggestion;
  const q = new URLSearchParams({ sales: String(o.sales), collect: String(Math.round(o.collect * 100)), cut: String(o.cut), defer: String(o.deferAp), lag: String(o.lagIn), buffer: String(o.buffer), rate: String(o.rate), grace: String(o.grace), cogs: String(Math.round(o.cogsRatio * 100)), term: String(sel?.n || ""), ...(o.financing ? { fin: String(o.financing.F), finN: String(o.financing.n) } : {}) });
  const monthOpex = Math.round(inp.base.opex);

  async function approve() {
    if (!o) return;
    setBusy(true);
    const s = useFin;
    const target = o.financing ? o.sales : Math.max(o.sales, (autoFin?.carry_sales) || plan?.no_finance.sales || 0);
    const r = await fetch("/api/admin/finance/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
      target_sales: target, financing: s?.F || 0, term: s?.n || 0, installment: s?.installment || 0, rate: o.rate, grace: o.grace, start: s?.start, collect: o.collect }) });
    const j = await r.json().catch(() => null); setBusy(false);
    if (r.ok) { setApproved(j.plan); toast(`اعتُمدت الخطة، وأصبح هدف الشهر ${Math.round(target).toLocaleString("en-US")} ر.س`, "success"); } else toast(j?.error || "تعذر الحفظ", "error");
  }

  const ctl = (label: string, el: React.ReactNode, hint?: string) => <label className="block"><span className="flex items-center text-[11.5px] font-bold text-[var(--muted)]">{label}{hint && <Hint text={hint} />}</span><div className="mt-1">{el}</div></label>;
  const inputCls = "w-full rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm font-bold";
  const balMax = Math.max(1, ...(rows || []).map(r => Math.abs(r.balance)));

  return <Card title="خطة الخروج من أزمة السيولة" hint="نموذج شهري لمدة 12 شهراً أو أكثر (حتى آخر قسط): التحصيل، والموردون، والمصاريف، والضريبة، والمبيعات الجديدة، والتمويل. عدّل أي رقم ليُعاد حساب الخطة فوراً.">
    {/* diagnosis */}
    {plan.needs_help ? <div className="mb-4 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-[13px] leading-6 text-red-900">
      <span className="text-red-600"><Icon name="flag" size={20} /></span>
      <div><b className="block text-[14px]">عجز متوقع {sar(plan.gap)}</b>
        دون أي تغيير، سينخفض الرصيد إلى ما دون {o.buffer ? `الاحتياطي (${sar(o.buffer)})` : "الصفر"} في <b>{plan.first_short}</b> ويصل إلى أدنى مستوى له <b>{sar(plan.lowest.balance)}</b> في {plan.lowest.label} — بناءً على مبيعات {sar(o.sales)} شهرياً وتحصيل {Math.round(o.collect * 100)}% من الفواتير المفتوحة.</div>
    </div> : <div className="mb-4 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-[13px] leading-6 text-emerald-950">
      <span className="text-emerald-700"><Icon name="check" size={20} /></span>
      <div><b className="block text-[14px]">لا يوجد عجز في هذه الخطة</b>أقل رصيد متوقع {sar(plan.lowest.balance)} في {plan.lowest.label}. لن تحتاج إلى تمويل إذا حافظت على مبيعات {sar(o.sales)} شهرياً.</div>
    </div>}
    {!inp.opening_as_of && <div className="mb-3 rounded-xl bg-amber-50 p-2.5 text-[12px] text-amber-900 ring-1 ring-amber-200">لم يُدخَل رصيد البنك والخزينة أعلاه بعد، لذا يبدأ الحساب من الصفر. أدخله لتكون الخطة دقيقة.</div>}

    {/* the suggested plan */}
    {sg && <div className="mb-4 rounded-2xl border-2 border-[var(--navy)] bg-[var(--card)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><b className="text-[15px] text-[var(--navy)]">الخطة المقترحة — أقل تمويل يعالج العجز</b>
        {(o.sales !== sg.sales || sel?.n !== sg.n) && <button type="button" onClick={() => apply(sg.sales, sg.n)} className="rounded-full bg-[var(--navy)] px-3.5 py-1.5 text-xs font-bold text-white">طبّق هذه الخطة</button>}</div>
      {sg.raised && <p className="mt-1 text-[12.5px] text-amber-800">مبيعاتك الحالية ({sar(o.sales)} شهرياً) لا تغطي المصاريف، فلا يمكن سداد أي تمويل بناءً عليها. أقل مبيعات تتيح سداد التمويل:</p>}
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([["المبيعات الشهرية (قبل الضريبة)", sar(sg.sales)], ["تمويل", sar(sg.F)], [`قسط × ${sg.n} شهر`, sar(sg.installment)], ["تكلفة التمويل", sar(sg.cost)]] as Array<[string, string]>).map(([l, v]) =>
          <div key={l} className="rounded-xl bg-[var(--sky-light)] px-3 py-2"><div className="text-[11px] font-bold text-[var(--muted)]">{l}</div><div className="text-[17px] font-extrabold tabular-nums text-[var(--ink)]">{v}</div></div>)}
      </div>
      {plan.sustain_sales !== null && sg.sales < plan.sustain_sales && <p className="mt-2 text-[12px] font-bold text-amber-800">هذه المبيعات دون نقطة التعادل ({sar(plan.sustain_sales)}) — يساعد التمويل على تجاوز الأزمة، لكن الرصيد سيعاود الانخفاض بعدها إذا بقيت المبيعات على حالها.</p>}
      <p className="mt-2 text-[12px] text-[var(--muted)]">استلام التمويل في {sg.start && monthLabel(sg.start)} · الأقساط من {sg.first_payment && monthLabel(sg.first_payment)} إلى {sg.last_payment && monthLabel(sg.last_payment)}{sg.carry_sales ? ` · بعد استقرار الأوضاع حافظ على مبيعات ${sar(sg.carry_sales)} شهرياً لتغطية المصاريف والقسط` : ""}.</p>
    </div>}

    {/* controls */}
    <div className="grid grid-cols-2 gap-3 rounded-2xl bg-[var(--sky-light)] p-3 sm:grid-cols-4">
      {ctl("المبيعات الشهرية (قبل الضريبة)", <input value={o.sales} onChange={e => set("sales", Math.max(0, Number(e.target.value.replace(/,/g, "")) || 0))} inputMode="decimal" dir="ltr" className={inputCls} />, `متوسطك في آخر ${inp.base.months || 12} شهراً ${sar(inp.base.sales)}. غيّره لترى أثر زيادة المبيعات أو انخفاضها بدءاً من الشهر القادم.`)}
      {ctl(`تحصيل الفواتير المفتوحة ${Math.round(o.collect * 100)}%`, <input type="range" min={50} max={100} value={Math.round(o.collect * 100)} onChange={e => set("collect", Number(e.target.value) / 100)} className="w-full accent-[var(--sky)]" />, "نسبة ما سيُحصَّل من الفواتير المفتوحة حالياً، مهما بلغ التأخير. يُحصَّل نصف المتأخر هذا الشهر ونصفه الآخر في الشهر القادم. أما المبيعات الجديدة فتُحصَّل كاملة بعد مدة السداد.")}
      {ctl(`تخفيض المصاريف ${o.cut}%`, <input type="range" min={0} max={40} step={5} value={o.cut} onChange={e => set("cut", Number(e.target.value))} className="w-full accent-[var(--sky)]" />, `مصاريفك الشهرية ${sar(monthOpex)}.`)}
      {ctl("تأجيل الموردين المتأخرين", <select value={o.deferAp} onChange={e => set("deferAp", Number(e.target.value))} className={inputCls}>{[0, 1, 2, 3].map(v => <option key={v} value={v}>{v ? `${v} شهر` : "دون تأجيل"}</option>)}</select>, "إذا أمكنك الاتفاق مع الموردين الذين تجاوزت مستحقاتهم موعدها على تأجيل سدادها.")}
      {ctl("نسبة الربح السنوية للتمويل %", <input value={o.rate} onChange={e => set("rate", Math.min(40, Math.max(0, Number(e.target.value) || 0)))} inputMode="decimal" dir="ltr" className={inputCls} />)}
      {ctl("فترة سماح قبل أول قسط", <select value={o.grace} onChange={e => set("grace", Number(e.target.value))} className={inputCls}>{[0, 1, 2, 3, 6].map(v => <option key={v} value={v}>{v ? `${v} شهر` : "دون سماح"}</option>)}</select>)}
      {ctl("تُحصَّل المبيعات بعد", <select value={o.lagIn} onChange={e => set("lagIn", Number(e.target.value))} className={inputCls}>{[0, 1, 2, 3].map(v => <option key={v} value={v}>{v ? `${v} شهر` : "في الشهر نفسه"}</option>)}</select>, `وفقاً لمدد السداد في فواتيرك: نحو ${inp.lag_in} شهر.`)}
      {ctl("احتياطي أمان", <select value={o.buffer} onChange={e => set("buffer", Number(e.target.value))} className={inputCls}><option value={0}>دون احتياطي (أقل تمويل)</option><option value={monthOpex}>مصاريف شهر ({short(monthOpex)})</option></select>, "أقل تمويل = ألّا ينخفض الرصيد دون الصفر. أما الاحتياطي فيضيف هامش أمان.")}
    </div>

    {/* cost of goods for the new sales — from the plan products */}
    <div className="mt-3 rounded-2xl border border-[var(--border)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-[14px]">تكلفة شراء البضاعة للمبيعات الجديدة</b>
        <span className="text-[12px] text-[var(--muted)]">من كل {sar(o.sales)} مبيعات، تبلغ تكلفة الشراء <b className="text-[var(--ink)]">{sar(cogsOfGoods)}</b> ({Math.round(o.cogsRatio * 100)}%) — وتصبح مدفوعات للموردين بعد {inp.lag_out} شهر</span>
      </div>
      {inp.products.length > 0 ? <>
        <p className="mt-1 text-[12px] text-[var(--muted)]">يعتمد الحساب على أصنافك: اختر الأصناف التي تعمل عليها، وتُحسب النسبة من تكلفتها وسعر بيعها.</p>
        <div className="mt-2 flex flex-wrap gap-2">{inp.products.map(x => { const on = picks.has(x.key);
          return <button key={x.key} type="button" onClick={() => togglePick(x.key)} className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${on ? "border-[var(--navy)] bg-[var(--sky-light)] text-[var(--navy)]" : "border-[var(--border)] text-[var(--muted)]"}`}>
            {on ? "✓ " : ""}{x.name} <span className="font-normal">· تكلفة {Math.round(x.cost_ratio * 100)}%</span></button>; })}</div>
      </> : <p className="mt-1 text-[12px] text-amber-800">لم يُعثر على أصناف الخطة (Arche · Spectra · Dermomine · gro) في بيانات دفترة، لذا يُستخدم متوسط تكلفتك العامة {Math.round(inp.base.cogs_ratio * 100)}%. يمكنك إدخال النسبة يدوياً.</p>}
      <label className="mt-3 flex flex-wrap items-center gap-2 text-[12px]"><span className="font-bold text-[var(--muted)]">أو أدخل نسبة التكلفة %</span>
        <input value={Math.round(o.cogsRatio * 100)} onChange={e => set("cogsRatio", Math.min(98, Math.max(0, Number(e.target.value) || 0)) / 100)} inputMode="decimal" dir="ltr" className="w-24 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-sm font-bold" /></label>
    </div>

    {/* manual financing — type your own amount and term */}
    <div className="mt-3 rounded-2xl border border-[var(--border)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-[14px]">تمويل بمبلغ تحدده بنفسك</b>
        {o.financing && <button type="button" onClick={() => setO({ ...o, financing: null })} className="rounded-full border border-[var(--border)] px-3 py-1 text-xs font-bold text-[var(--navy)]">العودة إلى أقل تمويل تلقائي</button>}
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="block"><span className="text-[11.5px] font-bold text-[var(--muted)]">المبلغ</span>
          <input value={o.financing?.F ?? ""} placeholder="أدخل مبلغ التمويل" onChange={e => { const F = Math.max(0, Number(e.target.value.replace(/,/g, "")) || 0); setO({ ...o, financing: F > 0 ? { F, n: o.financing?.n ?? 12 } : null }); }} inputMode="decimal" dir="ltr" className={inputCls} /></label>
        <label className="block"><span className="text-[11.5px] font-bold text-[var(--muted)]">مدة السداد</span>
          <select value={o.financing?.n ?? 12} onChange={e => o.financing && setO({ ...o, financing: { F: o.financing.F, n: Number(e.target.value) } })} disabled={!o.financing} className={inputCls}>{[6, 9, 12, 18, 24, 30, 36].map(v => <option key={v} value={v}>{v} شهر</option>)}</select></label>
      </div>
      {manual && <div className="mt-2 text-[12.5px] leading-6">
        <span className={manual.ok ? "font-bold text-emerald-700" : "font-bold text-red-700"}>{manual.ok ? "✓ هذا المبلغ كافٍ" : "✗ هذا المبلغ غير كافٍ"}</span>
        {" "}— قسط <b>{sar(manual.installment)}</b> × {manual.n} شهر · تكلفة التمويل {sar(manual.cost)} · أقل رصيد متوقع <b className={manual.min_balance < o.buffer ? "text-red-700" : "text-[var(--navy)]"}>{sar(manual.min_balance)}</b>{!manual.ok && autoFin ? ` · أقل مبلغ كافٍ ${sar(autoFin.F)}` : ""}.
      </div>}
    </div>

    {/* without financing */}
    <div className="mt-4 rounded-2xl border border-[var(--border)] p-4">
      <div className="text-[14px] font-extrabold">١) دون أي تمويل</div>
      {plan.no_finance.possible
        ? <p className="mt-1 text-[13px] leading-6">تحتاج إلى مبيعات بقيمة <b className="text-[16px] text-[var(--navy)]">{sar(plan.no_finance.sales)}</b> شهرياً بدءاً من الشهر القادم (قبل الضريبة) حتى لا ينخفض الرصيد دون {o.buffer ? "الاحتياطي" : "الصفر"} — مقابل متوسطك {sar(inp.base.sales)}.
          {(plan.no_finance.sales || 0) > inp.base.sales * 1.3 && <span className="block text-[12px] text-amber-800">وهذا أعلى من متوسطك بنسبة {Math.round(((plan.no_finance.sales || 0) / Math.max(1, inp.base.sales) - 1) * 100)}% — وهو صعب التحقيق غالباً، لذا فالتمويل الصغير أدناه أضمن.</span>}</p>
        : <p className="mt-1 text-[13px] leading-6 text-red-800">لا يمكن ذلك بالمبيعات وحدها: يقع العجز في <b>{plan.no_finance.blocked.slice(0, 2).map(monthLabel).join(" و ")}</b> قبل تحصيل أموال أي مبيعات جديدة (التحصيل بعد {o.lagIn} شهر). الحل: تمويل صغير، أو تحصيل أسرع، أو تأجيل الموردين.</p>}
      {plan.sustain_sales !== null && <p className="mt-1 text-[12px] text-[var(--muted)]">لتغطية مصاريفك الشهرية على المدى الطويل، تحتاج إلى مبيعات لا تقل عن {sar(plan.sustain_sales)} شهرياً (كل ريال من المبيعات يترك {plan.unit_net} ريال نقداً بعد التكلفة والضريبة).</p>}
    </div>

    {/* financing options */}
    {plan.needs_help && <div className="mt-4 rounded-2xl border border-[var(--border)] p-4">
      <div className="text-[14px] font-extrabold">٢) أقل تمويل لكل مدة سداد</div>
      <p className="mt-0.5 text-[12px] text-[var(--muted)]">أقل مبلغ يُبقي الرصيد فوق {o.buffer ? "الاحتياطي" : "الصفر"} طوال المدة حتى آخر قسط — على أساس مبيعات {sar(o.sales)} شهرياً. اضغط على أي مدة لعرض الخطة شهراً بشهر.</p>
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[620px] text-[13px]">
        <thead className="bg-[var(--sky-light)] text-[11px] text-[var(--muted)]"><tr><th className="p-2 text-right">المدة</th><th className="p-2">التمويل</th><th className="p-2">القسط الشهري</th><th className="p-2">تكلفة التمويل</th><th className="p-2">المبيعات التي تتحمّل القسط</th><th className="p-2">السداد</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{plan.terms.map(t => { const on = sel?.n === t.n, rec = plan.recommended === t.n;
          return <tr key={t.n} onClick={() => setTerm(t.n)} className={`cursor-pointer transition ${on ? "bg-[var(--sky-light)]" : "hover:bg-[var(--bg)]"}`}>
            <td className="p-2 font-bold">{t.n} شهر {(rec || (sg?.raised && sg.n === t.n)) && <span className="mr-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700">الأنسب</span>}</td>
            {t.feasible ? <>
              <td className="p-2 text-center"><b className="text-[15px] tabular-nums text-[var(--navy)]">{sar(t.F)}</b></td>
              <td className="p-2 text-center tabular-nums">{sar(t.installment)}</td>
              <td className="p-2 text-center tabular-nums text-[var(--muted)]">{sar(t.cost)}</td>
              <td className="p-2 text-center tabular-nums">{t.carry_sales !== null ? sar(t.carry_sales) : "—"}</td>
              <td className="p-2 text-center text-[11.5px] text-[var(--muted)]">استلام {t.start} · أقساط {t.first_payment} ← {t.last_payment}</td>
            </> : <td colSpan={5} className="p-2 text-center text-[12px]">{t.fix
              ? <span><span className="text-amber-800">لا يمكن سداده بمبيعاتك الحالية.</span> عند مبيعات <b>{sar(t.fix.sales)}</b> شهرياً: تمويل <b className="text-[var(--navy)]">{sar(t.fix.F)}</b> · قسط {sar(t.fix.installment)}
                <button type="button" onClick={e => { e.stopPropagation(); apply(t.fix!.sales, t.n); }} className="mr-2 rounded-full border border-[var(--border)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--navy)]">طبّق</button></span>
              : <span className="text-red-700">المصاريف أكبر مما تحققه أي مبيعات معقولة — خفّض المصاريف أولاً</span>}</td>}
          </tr>; })}</tbody>
      </table></div>
      <p className="mt-2 text-[11.5px] text-[var(--muted)]">«المبيعات التي تتحمّل القسط» = المبيعات الشهرية التي تغطي مصاريفك والقسط بعد استقرار الأوضاع. «الأنسب» = أقصر مدة بأقل تمويل تقريباً (تكلفة أقل).</p>
    </div>}

    {/* month by month */}
    {rows && <div className="mt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <b className="text-[14px]">الخطة شهراً بشهر — {useFin ? `مبيعات ${sar(o.sales)} + تمويل ${sar(useFin.F)} على ${useFin.n} شهر${o.financing ? " (بالمبلغ الذي حددته)" : ""}` : `مبيعات ${sar(o.sales)} دون تمويل`}</b>
        <span className="flex gap-2">
          <a href={`/report/plan?${q}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-xs font-bold text-[var(--navy)]"><Icon name="file" size={14} />تقرير PDF</a>
          <button type="button" disabled={busy} onClick={() => void approve()} className="rounded-full bg-[var(--navy)] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-60">{busy ? "جارٍ الحفظ…" : "اعتمد الخطة"}</button>
        </span>
      </div>
      <div className="flex h-28 items-end gap-1 rounded-2xl bg-[var(--bg)] p-2">{rows.map(r => <div key={r.m} title={`${r.label}: ${sar(r.balance)}`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end">
        <div className={`w-full rounded-t ${r.balance < o.buffer ? "bg-red-500" : "bg-[var(--sky)]"}`} style={{ height: `${Math.max(3, Math.abs(r.balance) / balMax * 100)}%` }} />
        <span className="mt-1 truncate text-[9px] text-[var(--muted)]">{r.label.split(" ")[0].slice(0, 3)}</span></div>)}</div>
      <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[760px] text-[12.5px] tabular-nums">
        <thead className="bg-[var(--sky-light)] text-[11px] text-[var(--muted)]"><tr><th className="p-2 text-right">الشهر</th><th className="p-2">مبيعات مطلوبة</th><th className="p-2">تحصيل</th><th className="p-2">موردين</th><th className="p-2">مصاريف</th><th className="p-2">ضريبة</th><th className="p-2">تمويل</th><th className="p-2">قسط</th><th className="p-2">الرصيد آخر الشهر</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{rows.map(r => <tr key={r.m}>
          <td className="whitespace-nowrap p-2 text-right font-bold">{r.label}</td>
          <td className="p-2 text-center">{r.sales ? short(r.sales) : "—"}</td>
          <td className="p-2 text-center text-emerald-700">{short(r.collections)}</td>
          <td className="p-2 text-center text-red-700">{r.suppliers ? short(r.suppliers) : "—"}</td>
          <td className="p-2 text-center">{short(r.expenses)}</td>
          <td className="p-2 text-center">{r.vat ? short(r.vat) : "—"}</td>
          <td className="p-2 text-center font-bold text-[var(--navy)]">{r.loan_in ? short(r.loan_in) : "—"}</td>
          <td className="p-2 text-center">{r.installment ? short(r.installment) : "—"}</td>
          <td className={`p-2 text-center font-extrabold ${r.balance < o.buffer ? "text-red-700" : "text-[var(--navy)]"}`}>{sar(r.balance)}</td></tr>)}</tbody>
      </table></div>
    </div>}

    {approved && <div className="mt-4 rounded-2xl bg-emerald-50 p-3 text-[12.5px] text-emerald-900 ring-1 ring-emerald-200">
      الخطة المعتمدة ({approved.approved_at.slice(0, 10)}): مبيعات {sar(approved.target_sales)} شهرياً{approved.financing ? ` · تمويل ${sar(approved.financing)} على ${approved.term} شهر بقسط ${sar(approved.installment)}` : " · دون تمويل"}. يتابع هدف الشهر في الملخص هذه المبيعات.</div>}
    <p className="mt-3 text-[11px] leading-5 text-[var(--muted)]">الأرقام تقديرية: مبنية على متوسط مبيعاتك ({inp.base.months || "—"} شهر)، هامش الربح (التكلفة {Math.round(inp.base.cogs_ratio * 100)}% من المبيعات)، مصاريفك الشهرية {sar(monthOpex)}، ومدد السداد في فواتيرك. التمويل بقسط ثابت. المقاصات المستحقة لك لدى الموردين مخصومة من المدفوعات.</p>
  </Card>;
}
