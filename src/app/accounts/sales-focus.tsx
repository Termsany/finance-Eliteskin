"use client";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { followUpText, KINDS, type Kind, type SalesFocus } from "@/lib/sales-focus";
import { sar, Card } from "./kit";

const ORDER: Kind[] = ["lapsed", "push", "tighten", "review"];
const TONE: Record<Kind, string> = {
  lapsed: "bg-red-50 text-red-700 ring-red-200", push: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  tighten: "bg-amber-50 text-amber-800 ring-amber-200", review: "bg-sky-50 text-sky-800 ring-sky-200",
};
const VALUE: Record<Kind, string> = { lapsed: "ربح شهري متوقف", push: "ربح المبيعات الناقصة", tighten: "تكلفة التأخير", review: "الخسارة أو النقص" };

/* ─── where to focus selling: one action per customer, from the last 12 months ─── */
export function SalesFocusCard() {
  const toast = useToast();
  const [f, setF] = useState<SalesFocus | null>(null);
  const [err, setErr] = useState(false);
  const [only, setOnly] = useState<Kind | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/admin/finance/sales-focus").then(r => r.ok ? r.json() : Promise.reject()).then(d => { if (live) setF(d); }).catch(() => { if (live) setErr(true); });
    return () => { live = false; };
  }, []);

  const copy = async () => {
    if (!f) return;
    try { await navigator.clipboard.writeText(followUpText(f)); toast("نُسخت قائمة المتابعة، والصقها في مجموعة المناديب", "success"); }
    catch { toast("تعذر النسخ", "error"); }
  };

  const head = { title: "أين نركّز البيع", hint: "توصية واحدة لكل عميل يحتاج إجراءً، محسوبة على آخر 12 شهراً أياً كانت الفترة المختارة في الصفحة." };
  if (err) return <Card {...head}><p className="text-sm text-[var(--muted)]">تعذر تحميل التوصيات.</p></Card>;
  if (!f) return <Card {...head}><p className="text-sm text-[var(--muted)]">جارٍ التحليل…</p></Card>;
  if (!f.customers.length && !f.products.push.length && !f.products.review.length)
    return <Card {...head}><p className="text-sm text-[var(--muted)]">لا توجد توصيات الآن: لا عميل منقطعاً أو متأخراً أو خاسراً.</p></Card>;

  const rows = only ? f.customers.filter(c => c.kind === only) : f.customers, shown = all ? rows : rows.slice(0, 12);
  return <Card {...head}
    right={<button type="button" onClick={copy} className="rounded-lg bg-[var(--navy)] px-3 py-1.5 text-xs font-bold text-white hover:opacity-90">انسخ قائمة المتابعة</button>}>
    <p className="mb-3 text-[12px] text-[var(--muted)]">من <span dir="ltr">{f.from}</span> إلى <span dir="ltr">{f.to}</span> · متوسط هامش الربح الحقيقي للشركة {f.avg_margin}%</p>

    <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
      {ORDER.map(kd => <button key={kd} type="button" onClick={() => { setOnly(only === kd ? null : kd); setAll(false); }}
        className={`rounded-xl p-3 text-right ring-1 ${TONE[kd]} ${only && only !== kd ? "opacity-40" : ""}`}>
        <div className="text-[12px] font-bold">{KINDS[kd].title}</div>
        <div className="mt-1 text-xl font-bold tabular-nums">{f.counts[kd]}</div>
        <div className="mt-0.5 text-[11px] opacity-80">{KINDS[kd].hint}</div>
      </button>)}
    </div>

    {shown.length > 0 && <div className="divide-y divide-[var(--border)]">
      {shown.map(c => <div key={c.key} className="flex flex-wrap items-start justify-between gap-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-[var(--navy)]">{c.name}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${TONE[c.kind]}`}>{KINDS[c.kind].title}</span>
            {c.reps.length > 0 && <span className="text-[11px] text-[var(--muted)]">{c.reps.length > 1 ? "المناديب" : "المندوب"}: {c.reps.slice(0, 2).join("، ")}</span>}
          </div>
          <p className="mt-1 text-[12.5px] text-[var(--ink)]">{c.why}</p>
          <p className="mt-0.5 text-[12px] font-bold text-[var(--sky-deep)]">الإجراء: {c.todo}</p>
          {c.offer.length > 0 && <p className="mt-0.5 text-[11.5px] text-[var(--muted)]">
            {c.offer.map(o => `${o.name} (${o.margin}%${o.rep ? ` · ${o.rep}` : ""})`).join(" · ")}</p>}
        </div>
        <div className="shrink-0 text-left">
          <div className="font-bold tabular-nums">{sar(c.value)}</div>
          <div className="text-[11px] text-[var(--muted)]">{VALUE[c.kind]}</div>
        </div>
      </div>)}
    </div>}
    {rows.length > 12 && <button type="button" onClick={() => setAll(!all)} className="mt-2 text-xs font-bold text-[var(--navy)] hover:underline">
      {all ? "عرض أقل" : `عرض الكل (${rows.length})`}</button>}

    {(f.products.push.length > 0 || f.products.review.length > 0) && <div className="mt-4 grid gap-3 lg:grid-cols-2">
      <Products title="أصناف تستحق الدفع" empty="لا صنف يجمع الهامش العالي والنمو والمخزون الكافي." rows={f.products.push} tone="text-emerald-700" />
      <Products title="أصناف تحتاج مراجعة" empty="لا صنف خاسر أو ضعيف." rows={f.products.review} tone="text-red-700" />
    </div>}
  </Card>;
}

function Products({ title, empty, rows, tone }: { title: string; empty: string; rows: SalesFocus["products"]["push"]; tone: string }) {
  return <div className="rounded-xl bg-[var(--bg)] p-3 ring-1 ring-[var(--border)]">
    <div className={`mb-2 text-[13px] font-bold ${tone}`}>{title}</div>
    {rows.length ? rows.slice(0, 6).map(p => <div key={p.key} className="border-t border-[var(--border)] py-1.5 first:border-0">
      <div className="flex justify-between gap-2 text-[12.5px]"><span className="font-bold">{p.name}</span>
        <span className="tabular-nums">{sar(p.profit)}</span></div>
      <div className="text-[11px] text-[var(--muted)]">{p.rep ? `المندوب: ${p.rep} · ` : ""}{p.why}</div>
    </div>) : <p className="text-[12px] text-[var(--muted)]">{empty}</p>}
  </div>;
}
