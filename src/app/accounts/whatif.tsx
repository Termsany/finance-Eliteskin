"use client";
import { useMemo, useState } from "react";
import { sendJson } from "@/lib/send-json";
import { useToast } from "@/components/Toast";
import type { CashBasisData } from "@/lib/cash-basis";
import type { Injection, Opts } from "@/lib/forecast";
import { KIND_LABEL, simulate, template, type Decision, type WKind } from "@/lib/whatif";
import { addMonths } from "@/lib/fmt";
import { sar, C, Card, Hint, MonthChart } from "./kit";

const COLORS = [C.orange, C.violet, C.green];
const num = (s: string) => { const v = Number(String(s).replace(/,/g, "")); return Number.isFinite(v) ? v : 0; };

/* ─── «ماذا لو»: try a spending decision on the forecast before taking it ─── */
export function WhatIf({ d, o, sales, base, inj, floor }: { d: CashBasisData; o: Opts; sales: Record<string, number>; base: Record<string, number>; inj: Injection[]; floor: number }) {
  const toast = useToast();
  const [list, setList] = useState<Decision[]>(d.whatif.decisions);
  const [open, setOpen] = useState<string | null>(null);
  const [on, setOn] = useState<string[]>(d.whatif.decisions.filter(x => !x.approved).slice(0, 3).map(x => x.id));
  const [dirty, setDirty] = useState(false);
  const next = addMonths(d.basis.today.slice(0, 7), 1);
  const shown = list.filter(x => on.includes(x.id));
  const sim = useMemo(() => simulate(d.basis, o, sales, inj, floor, shown, d.whatif.year_end), [d, o, sales, inj, floor, shown]);

  const set = (id: string, p: Partial<Decision>) => { setList(l => l.map(x => x.id === id ? { ...x, ...p } : x)); setDirty(true); };
  const add = (k: WKind) => { const t = template(k, next, d.whatif.comm_avg); setList(l => [...l, t]); setOpen(t.id); setOn(x => [...x, t.id].slice(-3)); setDirty(true); };
  const remove = (id: string) => { setList(l => l.filter(x => x.id !== id)); setOn(x => x.filter(i => i !== id)); setDirty(true); };
  async function save(l = list) {
    const r = await sendJson("/api/admin/finance/whatif", { decisions: l }, "PUT");
    if (!r.ok) { toast("تعذر حفظ القرارات", "error"); return false; }
    setDirty(false); toast("حُفظت القرارات", "success"); return true;
  }
  async function approve(x: Decision) {
    if (!confirm(`اعتماد «${x.name}»: تُضاف تكاليفه إلى المصروفات المتوقعة، ومبيعاته إلى أشهر التوقع. متابعة؟`)) return;
    if (dirty && !(await save())) return;
    const r = await sendJson("/api/admin/finance/whatif", { id: x.id, gm: o.gm, base }, "POST");
    const j = await r.json().catch(() => null);
    if (!r.ok) { toast(j?.error || "تعذر الاعتماد", "error"); return; }
    toast("اعتُمد القرار، وأُضيف إلى المصروفات المتوقعة والتوقع", "success"); location.reload();
  }

  const chart = sim.months.map((m, t) => ({ m: m.m, base: sim.base.rows[t].balance, ...Object.fromEntries(sim.sims.map((s, i) => [`s${i}`, s.rows[t].balance])) }));
  return <Card title="٥. ماذا لو؟" hint="جرّب قرار إنفاق قبل أن تأخذه: يُحسب بمحرك التوقع نفسه (التحصيل وسداد البضاعة والضريبة) على 12 شهراً، ويُقارَن بالخطة الحالية كما هي في الأعلى. لا يتغير شيء في حساباتك حتى تعتمده.">
    <div className="mb-3 flex flex-wrap gap-1.5">
      {(Object.keys(KIND_LABEL) as WKind[]).map(k => <button key={k} type="button" onClick={() => add(k)} className="rounded-xl border border-[var(--border)] px-3 py-1.5 text-[12.5px] font-bold">+ {KIND_LABEL[k]}</button>)}
      {dirty && <button type="button" onClick={() => void save()} className="mr-auto rounded-xl bg-[var(--navy)] px-3.5 py-1.5 text-[12.5px] font-bold text-white">احفظ القرارات</button>}
    </div>

    {!list.length && <p className="text-[13px] leading-6 text-[var(--muted)]">اختر نوع القرار لتبدأ بنموذج جاهز، ثم اكتب أرقامك: مثلاً مندوب جديد براتب شهري ومبيعات متوقعة تكتمل خلال 4 أشهر، أو حملة بمبلغ مرة واحدة وزيادة مبيعات لثلاثة أشهر.</p>}

    <div className="space-y-2">{list.map(x => {
      const s = sim.sims.find(y => y.id === x.id), i = shown.findIndex(y => y.id === x.id);
      return <div key={x.id} className="rounded-xl border border-[var(--border)]">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[12.5px]">
          <input type="checkbox" checked={on.includes(x.id)} disabled={!on.includes(x.id) && on.length >= 3} onChange={e => setOn(v => e.target.checked ? [...v, x.id] : v.filter(id => id !== x.id))} aria-label="قارن" />
          {i >= 0 && <i className="h-2.5 w-2.5 rounded-sm" style={{ background: COLORS[i] }} />}
          <button type="button" onClick={() => setOpen(open === x.id ? null : x.id)} className="font-bold text-[var(--navy)]">{x.name}</button>
          <span className="text-[var(--muted)]">{KIND_LABEL[x.kind]} · من {x.start}</span>
          {x.approved && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">اعتُمد {x.approved}</span>}
          {s && <span className="mr-auto flex flex-wrap gap-x-3">
            <span>ربح السنة <b className={s.profit_year < 0 ? "text-red-700" : "text-emerald-700"} dir="ltr">{s.profit_year < 0 ? "−" : "+"}{sar(Math.abs(s.profit_year))}</b></span>
            <span>أدنى رصيد <b className={s.lowest.balance < floor ? "text-red-700" : ""}>{sar(s.lowest.balance)}</b></span>
            <span>{s.payback ? <>يسترد نفسه {s.payback}</> : <b className="text-amber-700">لا يسترد نفسه خلال 12 شهراً</b>}</span></span>}
        </div>
        {open === x.id && <div className="border-t border-[var(--border)] bg-[var(--bg)] p-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <F l="الاسم" v={x.name} t="text" set={v => set(x.id, { name: v })} />
            <F l="يبدأ في" v={x.start} t="month" set={v => set(x.id, { start: v })} />
            <F l="تكلفة شهرية" v={String(x.monthly)} set={v => set(x.id, { monthly: num(v) })} h="راتب أو إيجار أو عينات… كل شهر من شهر البداية." />
            <F l="لعدد أشهر" v={String(x.months)} set={v => set(x.id, { months: num(v) })} h="0 = مستمرة." />
            <F l="مبلغ مرة واحدة" v={String(x.once)} set={v => set(x.id, { once: num(v) })} />
            <label className="block text-[12px]"><span className="mb-1 block font-semibold">نوعه</span>
              <select value={x.once_kind} onChange={e => set(x.id, { once_kind: e.target.value as Decision["once_kind"] })} className="w-full rounded-lg border border-[var(--border-strong)] bg-white px-2.5 py-1.5">
                <option value="expense">مصروف (يُخصم من ربح شهره)</option><option value="asset">أصل (سيارة، جهاز…)</option><option value="stock">بضاعة (تُباع لاحقاً)</option></select></label>
            {x.once_kind === "asset" && <F l="عمر الأصل بالأشهر" v={String(x.life)} set={v => set(x.id, { life: num(v) })} h="يُوزَّع ثمنه على هذه الأشهر في الربح، ويُدفع كاملاً في شهر الشراء." />}
            <F l="مبيعات إضافية شهرياً" v={String(x.sales)} set={v => set(x.id, { sales: num(v) })} h="قبل الضريبة، حين يكتمل أثر القرار." />
            <F l="تكتمل خلال (أشهر)" v={String(x.ramp)} set={v => set(x.id, { ramp: num(v) })} h="1 = من الشهر الأول. 4 = ربع المبلغ في الشهر الأول ثم نصفه… حتى يكتمل في الرابع." />
            <F l="تستمر (أشهر)" v={String(x.sales_months)} set={v => set(x.id, { sales_months: num(v) })} h="0 = مستمرة." />
            <F l="هامش مجمل الربح %" v={x.gm === null ? "" : String(x.gm)} ph={String(Math.round(o.gm * 100))} set={v => set(x.id, { gm: v.trim() === "" ? null : num(v) })} h="فارغ = الهامش المعتاد." />
            <F l="عمولة على مبيعاته %" v={String(x.comm)} set={v => set(x.id, { comm: num(v) })} h={`متوسط نسب المناديب الحاليين من الشرائح: ${d.whatif.comm_avg}%.`} />
          </div>
          {s && <div className="mt-3 grid grid-cols-2 gap-2 text-[12.5px] lg:grid-cols-4">
            <Res k="أثره على ربح السنة المالية" v={`${s.profit_year < 0 ? "−" : "+"}${sar(Math.abs(s.profit_year))}`} sub={`على 12 شهراً: ${s.profit_12 < 0 ? "−" : "+"}${sar(Math.abs(s.profit_12))}`} bad={s.profit_year < 0} />
            <Res k="أدنى رصيد" v={sar(s.lowest.balance)} sub={`في ${s.lowest.label} · بدونه ${sar(sim.base.lowest.balance)}`} bad={s.lowest.balance < floor} />
            <Res k={s.inject > sim.base.inject ? "ضخ يلزم من الشركاء" : "السيولة"} v={s.inject > sim.base.inject ? sar(s.inject) : "تكفي"} sub={s.below ? `ينزل تحت الحد الآمن في ${s.below.label}` : "فوق الحد الآمن كل الأشهر"} bad={s.inject > sim.base.inject} />
            <Res k="أقل مبيعات إضافية تغطيه" v={s.breakeven === null ? "—" : `${sar(s.breakeven)} شهرياً`} sub={s.breakeven === null ? "لا تكلفة شهرية" : "بعد البضاعة والعمولة"} />
          </div>}
          <div className="mt-3 flex flex-wrap gap-2">
            {!x.approved && <button type="button" onClick={() => void approve(x)} className="rounded-full bg-[var(--navy)] px-4 py-1.5 text-[12.5px] font-bold text-white">اعتمد القرار</button>}
            <button type="button" onClick={() => remove(x.id)} className="rounded-full px-3 py-1.5 text-[12.5px] font-bold text-red-700">احذف</button>
            <span className="self-center text-[11px] text-[var(--muted)]">الاعتماد يضيف التكلفة الشهرية والمصروف لمرة واحدة إلى «المصروفات المتوقعة»، والمبيعات الإضافية إلى أشهر التوقع. الأصل والبضاعة يُسجَّلان في دفترة عند الشراء.</span>
          </div>
        </div>}
      </div>;
    })}</div>

    {shown.length > 0 && <div className="mt-4">
      <div className="mb-1 text-[12.5px] font-bold">رصيد البنك آخر كل شهر<Hint text="الخطة الحالية مقابل كل قرار محدد للمقارنة (حتى 3)." /></div>
      <MonthChart data={chart} series={[{ key: "base", label: "الخطة الحالية", color: C.mint }, ...sim.sims.map((s, i) => ({ key: `s${i}`, label: s.name, color: COLORS[i] }))]} height={170} />
    </div>}
  </Card>;
}

function F({ l, v, set, t = "number", h, ph }: { l: string; v: string; set: (v: string) => void; t?: string; h?: string; ph?: string }) {
  return <label className="block text-[12px]"><span className="mb-1 block font-semibold">{l}{h && <Hint text={h} />}</span>
    <input type={t} value={v} placeholder={ph} onChange={e => set(e.target.value)} dir={t === "text" ? undefined : "ltr"} className="w-full rounded-lg border border-[var(--border-strong)] bg-white px-2.5 py-1.5 tabular-nums" /></label>;
}
function Res({ k, v, sub, bad }: { k: string; v: string; sub?: string; bad?: boolean }) {
  return <div className="rounded-xl bg-white px-3 py-2 ring-1 ring-[var(--border)]"><div className="text-[11.5px] text-[var(--muted)]">{k}</div>
    <div className={`text-[15px] font-bold tabular-nums ${bad ? "text-red-700" : ""}`}>{v}</div>{sub && <div className="text-[11px] text-[var(--muted)]">{sub}</div>}</div>;
}
