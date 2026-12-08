"use client";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import type { DiscountsData } from "@/lib/discounts-data";
import { LEVELS } from "@/lib/profitability";
import { monthLabel } from "@/lib/fmt";
import { sar, Card } from "./kit";

type View = "customers" | "reps" | "products" | "breaches";
const VIEWS: Array<[View, string]> = [["customers", "العملاء"], ["reps", "المناديب"], ["products", "الأصناف"], ["breaches", "تجاوزات الحد"]];
const th = "p-2 text-right font-semibold", td = "p-2";

/* ─── where the discounts go: per customer, rep and product, against each product's limit ─── */
export function DiscountsCard({ from, to, sub }: { from: string; to: string; sub: string }) {
  const toast = useToast();
  const [d, setD] = useState<DiscountsData | null>(null);
  const [err, setErr] = useState(false);
  const [view, setView] = useState<View>("customers");
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true; setD(null); setErr(false);
    fetch(`/api/admin/finance/discounts?from=${from}&to=${to}`).then(r => r.ok ? r.json() : Promise.reject()).then(j => { if (live) setD(j); }).catch(() => { if (live) setErr(true); });
    return () => { live = false; };
  }, [from, to]);

  const head = { title: "أين تذهب الخصومات", hint: "الخصم = (سعر القائمة − سعر البيع الفعلي) × الكمية لكل سطر بيع في الفترة، سواء سُجّل في دفترة خصماً أو كُتب السعر أقل. سعر القائمة هو سعر البيع في دفترة، وإلا سعر القائمة المقترح في التطبيق." };
  if (err) return <Card {...head}><p className="text-sm text-[var(--muted)]">تعذر تحميل الخصومات.</p></Card>;
  if (!d) return <Card {...head}><p className="text-sm text-[var(--muted)]">جارٍ الحساب…</p></Card>;
  if (!(d.total.discount > 0)) return <Card {...head}><p className="text-sm text-[var(--muted)]">لا خصومات في هذه الفترة: بيعت الأصناف بسعر القائمة أو أعلى.</p></Card>;

  const copy = async () => { try { await navigator.clipboard.writeText(d.text); toast("نُسخت حدود الخصم، والصقها في مجموعة المناديب", "success"); } catch { toast("تعذر النسخ", "error"); } };
  const cut = <T,>(rows: T[]) => all ? rows : rows.slice(0, 12);
  const count = { customers: d.customers.length, reps: d.reps.length, products: d.products.length, breaches: d.breaches.length };
  const maxPct = Math.max(1, ...d.trend.map(m => m.pct));

  return <Card {...head} right={<button type="button" onClick={copy} className="rounded-lg bg-[var(--navy)] px-3 py-1.5 text-xs font-bold text-white hover:opacity-90">انسخ حدود الخصم</button>}>
    <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
      <Box label="الخصومات في الفترة" value={sar(d.total.discount)} sub={`${d.total.pct}% من قيمة المبيعات بسعر القائمة`} />
      <Box label="متوسطها الشهري" value={sar(d.total.monthly)} sub={`من \u2066${d.from}\u2069 إلى \u2066${d.to}\u2069`} />
      <Box label="تجاوزت حد الصنف" value={sar(d.breach_total.cost)} sub={`${d.breach_total.count} سطر بيع فوق أقصى خصم مسموح`} tone={d.breach_total.count ? "bad" : undefined} />
      <Box label="فوق الحدود المقترحة للعملاء" value={sar(d.excess_total)} sub="ما كان سيبقى لو التُزم بحد كل عميل" tone={d.excess_total > 0 ? "warn" : undefined} />
    </div>

    {d.trend.length > 1 && <div className="mb-4">
      <div className="mb-1.5 text-[12px] font-bold text-[var(--muted)]">نسبة الخصم في آخر 6 أشهر</div>
      <div className="flex h-20 items-end gap-2">{d.trend.map(m => <div key={m.m} className="flex flex-1 flex-col items-center gap-1">
        <span className="text-[11px] font-bold tabular-nums">{m.pct}%</span>
        <span className="w-full max-w-10 rounded-t bg-[var(--sky-deep)]" style={{ height: `${Math.max(4, m.pct / maxPct * 44)}px` }} />
        <span className="text-[10.5px] text-[var(--muted)]">{monthLabel(m.m).split(" ")[0]}</span></div>)}</div>
    </div>}

    <div className="mb-2 flex gap-1 rounded-[10px] bg-[var(--bg)] p-[3px] ring-1 ring-[var(--border)] w-fit">
      {VIEWS.map(([k, l]) => <button key={k} type="button" onClick={() => { setView(k); setAll(false); }}
        className={`rounded-lg px-3 py-1.5 text-[12.5px] font-bold ${view === k ? "bg-white text-[var(--navy)] shadow-sm" : "text-[var(--muted)]"}`}>{l} {count[k]}</button>)}
    </div>

    <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[720px] text-[12.5px] tabular-nums">
      {view === "customers" && <>
        <thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]"><th className={th}>العميل</th><th className={th}>الخصم</th><th className={th}>نسبته</th>
          <th className={th}>الدفع</th><th className={th}>الربح الحقيقي</th><th className={th}>الحد المقترح</th><th className={th}>فوق الحد</th></tr></thead>
        <tbody>{cut(d.customers).map(c => <tr key={c.key} className="border-b border-[var(--border)]">
          <td className={`${td} font-bold`}>{c.name}</td><td className={td}>{sar(c.discount)}</td><td className={td}>{c.pct}%</td>
          <td className={td}>{c.rating || "—"}</td><td className={`${td} ${c.level === "loss" ? "font-bold text-red-700" : c.level === "weak" ? "text-amber-800" : ""}`}>{c.level ? LEVELS[c.level] : "—"}</td>
          <td className={`${td} font-bold`}>{c.suggested}%</td><td className={`${td} ${c.excess > 0 ? "font-bold text-orange-800" : "text-[var(--muted)]"}`}>{c.excess > 0 ? sar(c.excess) : "—"}</td>
        </tr>)}</tbody></>}
      {view === "reps" && <>
        <thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]"><th className={th}>المندوب</th><th className={th}>مبيعات أصنافه بسعر القائمة</th><th className={th}>الخصم</th><th className={th}>نسبته</th></tr></thead>
        <tbody>{d.reps.map(r => <tr key={r.rep || "-"} className="border-b border-[var(--border)]">
          <td className={`${td} font-bold`}>{r.rep || "بدون مندوب"}</td><td className={td}>{sar(r.list_value)}</td><td className={td}>{sar(r.discount)}</td><td className={td}>{r.pct}%</td></tr>)}</tbody></>}
      {view === "products" && <>
        <thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]"><th className={th}>الصنف</th><th className={th}>المندوب</th><th className={th}>الخصم</th>
          <th className={th}>متوسط نسبته</th><th className={th}>أقصى خصم مسموح</th></tr></thead>
        <tbody>{cut(d.products.filter(p => p.discount > 0.5)).map(p => <tr key={p.key} className="border-b border-[var(--border)]">
          <td className={`${td} font-bold`}>{p.name}{p.source === "app" && <span className="mr-1 text-[10.5px] font-normal text-[var(--muted)]">(بسعر التطبيق)</span>}</td>
          <td className={td}>{p.rep || "—"}</td><td className={td}>{sar(p.discount)}</td>
          <td className={`${td} ${p.over ? "font-bold text-red-700" : ""}`}>{p.pct}%</td>
          <td className={td}>{p.limit === null ? "—" : `${p.limit}%`}{p.limit !== null && !p.typed && <span className="mr-1 text-[10.5px] text-[var(--muted)]">(من أقل سعر)</span>}</td></tr>)}</tbody></>}
      {view === "breaches" && <>
        <thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]"><th className={th}>التاريخ</th><th className={th}>العميل</th><th className={th}>الصنف</th>
          <th className={th}>السعر / القائمة</th><th className={th}>الخصم / الحد</th><th className={th}>ما كلّفه</th></tr></thead>
        <tbody>{cut(d.breaches).map((b, i) => <tr key={i} className="border-b border-[var(--border)]">
          <td className={td}>{b.inv && sub ? <a href={`https://${sub}/owner/invoices/view/${b.inv}`} target="_blank" rel="noreferrer" className="text-[var(--sky-deep)] hover:underline" dir="ltr">{b.date}</a> : <span dir="ltr">{b.date}</span>}</td>
          <td className={td}>{b.client}</td><td className={td}>{b.item}{b.rep && <span className="block text-[10.5px] text-[var(--muted)]">{b.rep}</span>}</td>
          <td className={td}>{b.price} / {b.list} × {b.qty}</td><td className={`${td} font-bold text-red-700`}>{b.pct}% / {b.limit}%</td><td className={`${td} font-bold`}>{sar(b.cost)}</td></tr>)}</tbody></>}
    </table></div>
    {count[view] > 12 && view !== "reps" && <button type="button" onClick={() => setAll(!all)} className="mt-2 text-xs font-bold text-[var(--navy)] hover:underline">{all ? "عرض أقل" : `عرض الكل (${count[view]})`}</button>}

    <p className="mt-3 text-[11.5px] leading-5 text-[var(--muted)]">
      الحد المقترح للعميل = متوسط حدود الأصناف التي يشتريها موزوناً بمشترياته × نصيبه بحسب دفعه (ممتاز 100%، جيد 75%، متأخر 50%، متعثر 0%)، وصفر للعميل الخاسر في الربح الحقيقي.
      {d.sources.app_list > 0 && ` ${d.sources.app_list} ${d.sources.app_list === 1 ? "صنف ليس له" : "أصناف ليس لها"} سعر بيع في دفترة فقيست بسعر القائمة المقترح في التطبيق.`}
      {d.sources.no_list > 0 && ` ${d.sources.no_list} ${d.sources.no_list === 1 ? "صنف لم يُحسب خصمه" : "أصناف لم يُحسب خصمها"} لأن لا سعر قائمة ولا تكلفة معروفة له.`}
    </p>
  </Card>;
}

function Box({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "bad" | "warn" }) {
  return <div className={`rounded-xl p-3 ring-1 ${tone === "bad" ? "bg-red-50 ring-red-200" : tone === "warn" ? "bg-amber-50 ring-amber-200" : "bg-[var(--bg)] ring-[var(--border)]"}`}>
    <div className="text-[12px] font-bold text-[var(--muted)]">{label}</div>
    <div className={`mt-1 text-lg font-bold tabular-nums ${tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-900" : "text-[var(--navy)]"}`}>{value}</div>
    <div className="text-[11px] text-[var(--muted)]">{sub}</div>
  </div>;
}
