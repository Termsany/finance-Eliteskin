"use client";
import { useCallback, useEffect, useState } from "react";
import { sendJson } from "@/lib/send-json";
import { useToast } from "@/components/Toast";

type Asset = { id: number; name: string; cost: number; salvage: number; life_months: number; start: string; monthly: number; charge: number; accumulated: number; book_value: number; done: boolean };
type Staff = { id: number; name: string; salary: number; hired: string; left_on: string | null; years: number; amount: number };
type Aging = { rows: Array<{ key: string; name: string; qty: number; unit: number; value: number; buckets: number[]; oldest_days: number; provision: number }>; buckets: number[]; value: number; provision: number; shelf_months: number; books_inventory: number };
const BUCKETS = ["حتى ٦ أشهر", "٦–١٢ شهراً", "١٢–١٨ شهراً", "أكثر من ١٨ شهراً"];
type Data = { aging: Aging; assets: Asset[]; staff: Staff[]; totals: { cost: number; charge: number; accumulated: number; book_value: number; eosb: number };
  books: { fixed_assets: number; accumulated: number; depreciation: number; eosb: number; zakat_booked: number };
  zakat: { additions: number; deductions: number; base: number; min_profit: boolean; rate: number; zakat: number; fy_start: string; equity: number; eosb: number; net_fixed_assets: number; net_profit: number } };
const n = (x: number) => Math.round(x).toLocaleString("en-US");
const inp = "rounded-lg border border-[var(--border)] px-2 py-1.5 text-sm";

function Gap({ label, register, books, entry }: { label: string; register: number; books: number; entry: string }) {
  const d = Math.round(register - books);
  return <div className={`rounded-xl p-2.5 text-[12px] font-bold ring-1 ${Math.abs(d) < 1 ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200"}`}>
    {label}: السجل {n(register)} · الدفاتر {n(books)}{Math.abs(d) < 1 ? " ✓" : ` — الفرق ${n(Math.abs(d))}. القيد المقترح: ${d > 0 ? entry : "عكس القيد السابق بالفرق"}`}
  </div>;
}

/** Fixed asset register, end-of-service liability and zakat estimate for the statements' period. */
export function Registers({ range }: { range: [string, string] }) {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [a, setA] = useState({ name: "", cost: "", salvage: "", life_months: "60", start: "" });
  const [s, setS] = useState({ name: "", salary: "", hired: "" });
  const load = useCallback(async () => {
    const j = await fetch(`/api/admin/finance/registers?from=${range[0]}&to=${range[1]}`, { cache: "no-store" }).then(r => r.json()).catch(() => null);
    if (j?.assets) setD(j); else toast(j?.error || "تعذر التحميل", "error");
  }, [range, toast]);
  useEffect(() => { void load(); }, [load]);
  async function save(body: Record<string, unknown>, reset: () => void) {
    const r = await sendJson("/api/admin/finance/registers", body, "PUT"); const j = await r.json().catch(() => null);
    if (!r.ok) toast(j?.error || "تعذر الحفظ", "error"); else { reset(); void load(); }
  }
  async function del(kind: "asset" | "staff", id: number) {
    if (!confirm("حذف من السجل؟")) return;
    const r = await sendJson("/api/admin/finance/registers", { kind, id }, "DELETE"); if (r.ok) void load(); else toast("تعذر الحذف", "error");
  }
  if (!d) return <div className="h-40 animate-pulse rounded-xl bg-[var(--bg)]" />;
  const th = "p-1.5 text-right font-bold text-[var(--muted)]", td = "p-1.5 tabular-nums", z = d.zakat;
  return <div className="space-y-6 text-[13px]">
    <section className="space-y-2">
      <h3 className="text-[14px] font-bold text-[var(--navy)]">سجل الأصول الثابتة والإهلاك (قسط ثابت شهري)</h3>
      <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[640px]"><thead><tr className="border-b border-[var(--border)] text-[11px]">
        <th className={th}>الأصل</th><th className={th}>تاريخ الشراء</th><th className={th}>التكلفة</th><th className={th}>العمر (شهر)</th><th className={th}>القسط الشهري</th><th className={th}>إهلاك الفترة</th><th className={th}>المجمع</th><th className={th}>القيمة الدفترية</th><th /></tr></thead>
        <tbody>{d.assets.map(x => <tr key={x.id} className="border-b border-[var(--border)]">
          <td className="p-1.5">{x.name}{x.done && <span className="mr-1 text-[10px] text-[var(--muted)]">(مستهلك بالكامل)</span>}</td><td className={td} dir="ltr">{x.start}</td><td className={td}>{n(x.cost)}</td><td className={td}>{x.life_months}</td>
          <td className={td}>{n(x.monthly)}</td><td className={td}>{n(x.charge)}</td><td className={td}>{n(x.accumulated)}</td><td className={td}>{n(x.book_value)}</td>
          <td><button type="button" onClick={() => void del("asset", x.id)} className="text-[11px] text-red-700">حذف</button></td></tr>)}
          {d.assets.length > 0 && <tr className="font-bold"><td className="p-1.5">الإجمالي</td><td /><td className={td}>{n(d.totals.cost)}</td><td /><td /><td className={td}>{n(d.totals.charge)}</td><td className={td}>{n(d.totals.accumulated)}</td><td className={td}>{n(d.totals.book_value)}</td><td /></tr>}
        </tbody></table></div>
      <div className="flex flex-wrap items-end gap-2">
        <input placeholder="اسم الأصل" value={a.name} onChange={e => setA({ ...a, name: e.target.value })} className={`${inp} w-40`} />
        <input placeholder="التكلفة" inputMode="decimal" value={a.cost} onChange={e => setA({ ...a, cost: e.target.value })} className={`${inp} w-28`} dir="ltr" />
        <input placeholder="الخردة" inputMode="decimal" value={a.salvage} onChange={e => setA({ ...a, salvage: e.target.value })} className={`${inp} w-24`} dir="ltr" />
        <label className="text-[11px] text-[var(--muted)]">العمر بالأشهر<br /><input inputMode="numeric" value={a.life_months} onChange={e => setA({ ...a, life_months: e.target.value })} className={`${inp} w-20`} dir="ltr" /></label>
        <label className="text-[11px] text-[var(--muted)]">تاريخ الشراء<br /><input type="date" value={a.start} onChange={e => setA({ ...a, start: e.target.value })} className={inp} /></label>
        <button type="button" onClick={() => void save({ kind: "asset", name: a.name, cost: Number(a.cost), salvage: Number(a.salvage || 0), life_months: Number(a.life_months), start: a.start }, () => setA({ name: "", cost: "", salvage: "", life_months: "60", start: "" }))} className="rounded-xl bg-[var(--navy)] px-3 py-2 text-xs font-bold text-white">أضف أصلاً</button>
      </div>
      <p className="text-[11px] text-[var(--muted)]">أعمار شائعة: السيارات ٤–٥ سنوات (٤٨–٦٠ شهراً)، الأجهزة والحاسبات ٣ سنوات، الأثاث ٥–١٠ سنوات.</p>
      {d.assets.length > 0 && <div className="space-y-1.5">
        <Gap label="إهلاك الفترة" register={d.totals.charge} books={d.books.depreciation} entry="من ح/ مصروف الإهلاك إلى ح/ مجمع الإهلاك" />
        <Gap label="مجمع الإهلاك" register={d.totals.accumulated} books={d.books.accumulated} entry="من ح/ مصروف الإهلاك إلى ح/ مجمع الإهلاك" />
        <Gap label="تكلفة الأصول" register={d.totals.cost} books={d.books.fixed_assets} entry="أصل في السجل لم يُقيَّد في دفترة، أو العكس — راجع الشراء" />
      </div>}
    </section>

    <section className="space-y-2">
      <h3 className="text-[14px] font-bold text-[var(--navy)]">مكافأة نهاية الخدمة (نظام العمل م٨٤)</h3>
      <p className="text-[11.5px] text-[var(--muted)]">نصف راتب شهر عن كل سنة من السنوات الخمس الأولى، وراتب شهر كامل عن كل سنة بعدها، على آخر أجر (الأساسي والبدلات الثابتة). المحسوب هنا هو الالتزام لو انتهى العقد في {range[1]}.</p>
      <table className="w-full"><thead><tr className="border-b border-[var(--border)] text-[11px]"><th className={th}>الموظف</th><th className={th}>تاريخ التعيين</th><th className={th}>الأجر الشهري</th><th className={th}>سنوات الخدمة</th><th className={th}>المكافأة المستحقة</th><th /></tr></thead>
        <tbody>{d.staff.map(x => <tr key={x.id} className="border-b border-[var(--border)]"><td className="p-1.5">{x.name}{x.left_on && <span className="mr-1 text-[10px] text-[var(--muted)]">(ترك العمل {x.left_on})</span>}</td><td className={td} dir="ltr">{x.hired}</td><td className={td}>{n(x.salary)}</td><td className={td}>{x.years.toFixed(1)}</td><td className={td}>{n(x.amount)}</td>
          <td><button type="button" onClick={() => void del("staff", x.id)} className="text-[11px] text-red-700">حذف</button></td></tr>)}
          {d.staff.length > 0 && <tr className="font-bold"><td className="p-1.5" colSpan={4}>الإجمالي</td><td className={td}>{n(d.totals.eosb)}</td><td /></tr>}</tbody></table>
      <div className="flex flex-wrap items-end gap-2">
        <input placeholder="الاسم" value={s.name} onChange={e => setS({ ...s, name: e.target.value })} className={`${inp} w-40`} />
        <input placeholder="الأجر الشهري" inputMode="decimal" value={s.salary} onChange={e => setS({ ...s, salary: e.target.value })} className={`${inp} w-28`} dir="ltr" />
        <label className="text-[11px] text-[var(--muted)]">تاريخ التعيين<br /><input type="date" value={s.hired} onChange={e => setS({ ...s, hired: e.target.value })} className={inp} /></label>
        <button type="button" onClick={() => void save({ kind: "staff", name: s.name, salary: Number(s.salary), hired: s.hired }, () => setS({ name: "", salary: "", hired: "" }))} className="rounded-xl bg-[var(--navy)] px-3 py-2 text-xs font-bold text-white">أضف موظفاً</button>
      </div>
      {d.staff.length > 0 && <Gap label="مخصص نهاية الخدمة" register={d.totals.eosb} books={d.books.eosb} entry="من ح/ مصروف مكافأة نهاية الخدمة إلى ح/ مخصص مكافأة نهاية الخدمة" />}
    </section>

    <section className="space-y-2">
      <h3 className="text-[14px] font-bold text-[var(--navy)]">تقادم المخزون ومخصص الصلاحية</h3>
      <p className="text-[11.5px] text-[var(--muted)]">الكمية المتوفرة في دفترة تُنسب لأحدث فواتير الشراء أولاً (الوارد أولاً يصرف أولاً)، فيظهر عمر كل جزء منها. المقترح: مخصص كامل لما تجاوز عمر الصلاحية، ونصف القيمة لما دخل الربع الأخير منه.</p>
      <label className="flex items-center gap-2 text-[12px] text-[var(--muted)]">عمر الصلاحية المعتاد للأصناف (بالأشهر)
        <select value={d.aging.shelf_months} onChange={e => void save({ kind: "shelf", months: Number(e.target.value) }, () => {})} className={inp}>{[12, 18, 24, 30, 36, 48, 60].map(m => <option key={m} value={m}>{m}</option>)}</select></label>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{BUCKETS.map((b, i) => <div key={b} className={`rounded-xl p-2.5 ring-1 ring-[var(--border)] ${i === 3 && d.aging.buckets[3] > 0 ? "bg-red-50" : "bg-[var(--bg)]"}`}><div className="text-[11px] text-[var(--muted)]">{b}</div><b className="tabular-nums">{n(d.aging.buckets[i])}</b></div>)}</div>
      {d.aging.rows.some(r => r.provision > 0) && <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[560px]"><thead><tr className="border-b border-[var(--border)] text-[11px]"><th className={th}>الصنف</th><th className={th}>الكمية</th><th className={th}>القيمة</th><th className={th}>أقدم جزء (يوم)</th><th className={th}>المخصص المقترح</th></tr></thead>
        <tbody>{d.aging.rows.filter(r => r.provision > 0).map(r => <tr key={r.key} className="border-b border-[var(--border)]"><td className="p-1.5">{r.name}</td><td className={td}>{n(r.qty)}</td><td className={td}>{n(r.value)}</td><td className={td}>{r.oldest_days}</td><td className={`${td} font-bold text-red-700`}>{n(r.provision)}</td></tr>)}</tbody></table></div>}
      <div className={`rounded-xl p-2.5 text-[12px] font-bold ring-1 ${d.aging.provision > 0 ? "bg-amber-50 text-amber-900 ring-amber-200" : "bg-emerald-50 text-emerald-800 ring-emerald-200"}`}>
        قيمة المخزون {n(d.aging.value)} (في الدفاتر {n(d.aging.books_inventory)}) · {d.aging.provision > 0 ? `المخصص المقترح ${n(d.aging.provision)} — القيد: من ح/ خسائر انخفاض قيمة المخزون إلى ح/ مخصص تقادم المخزون` : "لا يوجد مخزون قارب انتهاء صلاحيته ✓"}</div>
    </section>

    <section className="space-y-2">
      <h3 className="text-[14px] font-bold text-[var(--navy)]">تقدير الزكاة (طريقة حقوق الملكية)</h3>
      <table className="w-full max-w-lg"><tbody>
        <tr className="border-b border-[var(--border)]"><td className="p-1.5">حقوق الملكية شاملة ربح السنة حتى {range[1]}</td><td className={`${td} text-left`} dir="ltr">{n(z.equity)}</td></tr>
        <tr className="border-b border-[var(--border)]"><td className="p-1.5">+ مخصص نهاية الخدمة (التزام طويل الأجل)</td><td className={`${td} text-left`} dir="ltr">{n(z.eosb)}</td></tr>
        <tr className="border-b border-[var(--border)]"><td className="p-1.5">− صافي الأصول الثابتة</td><td className={`${td} text-left`} dir="ltr">{n(z.deductions)}</td></tr>
        <tr className="border-b border-[var(--border)]"><td className="p-1.5">صافي ربح السنة (حد أدنى للوعاء)</td><td className={`${td} text-left`} dir="ltr">{n(z.net_profit)}</td></tr>
        <tr className="border-t-2 border-[var(--navy)] font-bold"><td className="p-1.5">الوعاء الزكوي التقديري{z.min_profit ? " (= صافي الربح)" : ""}</td><td className={`${td} text-left`} dir="ltr">{n(z.base)}</td></tr>
        <tr className="font-bold text-[var(--navy)]"><td className="p-1.5">الزكاة التقديرية بنسبة {z.rate}% (سنة ميلادية)</td><td className={`${td} text-left`} dir="ltr">{n(z.zakat)}</td></tr>
        <tr><td className="p-1.5 text-[var(--muted)]">الزكاة المقيدة في الدفاتر للفترة</td><td className={`${td} text-left`} dir="ltr">{n(d.books.zakat_booked)}</td></tr>
      </tbody></table>
      <p className="text-[11px] leading-5 text-[var(--muted)]">تقدير للتخطيط وحجز المخصص فقط، من بداية السنة المالية {z.fy_start}. الإقرار الفعلي يعدّه مستشار الزكاة بعد التسويات (المخصصات غير المستخدمة، الاستثمارات، القروض…). القيد في نهاية السنة: من ح/ مصروف الزكاة إلى ح/ مخصص الزكاة.</p>
    </section>
  </div>;
}
