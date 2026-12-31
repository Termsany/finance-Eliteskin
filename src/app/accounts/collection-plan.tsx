"use client";
import { send, sendJson } from "@/lib/send-json";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { STATES, type PromiseRow, type PromiseState } from "@/lib/promises";
import type { CollectionPlan } from "@/lib/collections-data";
import { sar } from "./kit";

const TONE: Record<PromiseState, string> = {
  open: "bg-sky-50 text-sky-800 ring-sky-200", due: "bg-amber-50 text-amber-800 ring-amber-200", kept: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  partial: "bg-orange-50 text-orange-800 ring-orange-200", broken: "bg-red-50 text-red-700 ring-red-200",
};
/** Arabic months count: شهر واحد، شهرين، 3 أشهر، 11 شهراً، 1.5 شهر. */
const months = (n: number) => n === 1 ? "شهر واحد" : n === 2 ? "شهرين" : !Number.isInteger(n) ? `${n} شهر` : n <= 10 ? `${n} أشهر` : `${n} شهراً`;
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export const PromiseBadge = ({ p }: { p: PromiseRow }) =>
  <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ring-1 ${TONE[p.state]}`}>وعد {STATES[p.state]}</span>;

/* ─── record a customer's promise to pay ─── */
export function PromiseForm({ party, onClose, onSaved }: {
  party: { key: string; party: string; party_id: number | null; amount: number; today: string }; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [amount, setAmount] = useState(String(Math.round(party.amount)));
  const [date, setDate] = useState(plus(party.today, 7));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; document.addEventListener("keydown", h); return () => document.removeEventListener("keydown", h); }, [onClose]);
  const save = async () => {
    setBusy(true);
    const r = await sendJson("/api/admin/finance/promises", { key: party.key, party: party.party, party_id: party.party_id, amount: Number(amount), date, note }, "POST");
    setBusy(false);
    if (!r.ok) { const j = await r.json().catch(() => null); toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast("سُجّل الوعد، وسيُتابَع من دفعات دفترة", "success"); onSaved(); onClose();
  };
  const input = "w-full rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-3 py-2 text-sm";
  return <div dir="rtl" className="fixed inset-0 z-[95] flex items-center justify-center bg-[#09233d]/40 p-4" onClick={onClose}>
    <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="تسجيل وعد بالسداد" className="w-full max-w-sm space-y-3 rounded-2xl bg-[var(--card)] p-5 shadow-2xl">
      <div><b className="text-[15px] text-[var(--navy)]">وعد بالسداد</b><div className="text-[12.5px] text-[var(--muted)]">{party.party}</div></div>
      <label className="block text-[12.5px] font-semibold">المبلغ الموعود (ر.س)
        <input className={`${input} mt-1 tabular-nums`} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /></label>
      <label className="block text-[12.5px] font-semibold">تاريخ السداد
        <input className={`${input} mt-1`} type="date" min={party.today} value={date} onChange={e => setDate(e.target.value)} /></label>
      <label className="block text-[12.5px] font-semibold">ملاحظة (اختيارية)
        <input className={`${input} mt-1`} maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="مثلاً: بعد اتصال مع المحاسب" /></label>
      <p className="text-[11.5px] leading-5 text-[var(--muted)]">يُعدّ الوعد موفّى إذا وصلت دفعات العميل في دفترة إلى المبلغ حتى التاريخ أو خلال 3 أيام بعده، ويُحسب المبلغ في توقع السيولة في شهر الوعد.</p>
      <div className="flex gap-2 pt-1">
        <button type="button" disabled={busy || !(Number(amount) > 0) || !date} onClick={save} className="flex-1 rounded-lg bg-[var(--navy)] px-3 py-2 text-sm font-bold text-white disabled:opacity-50">حفظ الوعد</button>
        <button type="button" onClick={onClose} className="rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm font-bold text-[var(--navy)]">إلغاء</button>
      </div>
    </div>
  </div>;
}

/* ─── the promises: open ones first, with each customer's keep rate ─── */
export function PromisesSection({ plan, reload }: { plan: CollectionPlan; reload: () => void }) {
  const toast = useToast();
  const [all, setAll] = useState(false);
  const order: Record<PromiseState, number> = { broken: 0, partial: 1, due: 2, open: 3, kept: 4 };
  const rows = [...plan.promises].sort((a, b) => order[a.state] - order[b.state] || a.date.localeCompare(b.date));
  if (!rows.length) return <section className="rounded-2xl border border-dashed border-[var(--border)] px-4 py-3 text-[12.5px] text-[var(--muted)]">
    لا توجد وعود بالسداد بعد. سجّل الوعد من زر «سجّل وعداً» في بطاقة العميل أو في كشف حسابه، ويتابعه التطبيق من دفعات دفترة.</section>;
  const del = async (id: string) => {
    if (!confirm("حذف هذا الوعد؟")) return;
    const r = await send(`/api/admin/finance/promises?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (r.ok) { toast("حُذف الوعد", "success"); reload(); } else toast("تعذر الحذف", "error");
  };
  const shown = all ? rows : rows.slice(0, 8);
  const live = rows.filter(r => r.state === "open" || r.state === "due");
  return <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-[16px] font-bold text-[var(--navy)]">وعود السداد</h3>
      <span className="text-[12px] text-[var(--muted)]">{live.length ? `مفتوحة: ${sar(live.reduce((s, r) => s + r.left, 0))}` : "لا وعود مفتوحة"} · تُقرأ حالتها من دفعات العميل في دفترة</span></div>
    <div className="divide-y divide-[var(--border)]">{shown.map(r => { const kr = plan.keep[r.key];
      return <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[12.5px]">
        <b className="min-w-0 flex-1 truncate text-[var(--ink)]">{r.party}</b>
        <PromiseBadge p={r} />
        <span className="tabular-nums">{sar(r.amount)} في <span dir="ltr">{r.date}</span></span>
        {r.paid > 0 && r.state !== "kept" && <span className="text-[var(--muted)]">سدّد {sar(r.paid)}</span>}
        {r.late > 0 && <span className="text-red-700">منذ {r.late} يوماً</span>}
        {kr && kr.of > 0 && <span className="text-[11px] text-[var(--muted)]">وفّى {kr.kept} من {kr.of} ({kr.pct}%)</span>}
        {r.note && <span className="w-full text-[11px] text-[var(--muted)]">{r.note}</span>}
        <button type="button" onClick={() => del(r.id)} className="text-[11px] font-bold text-red-700 hover:underline">حذف</button>
      </div>; })}</div>
    {rows.length > 8 && <button type="button" onClick={() => setAll(!all)} className="mt-2 text-xs font-bold text-[var(--navy)] hover:underline">{all ? "عرض أقل" : `عرض الكل (${rows.length})`}</button>}
  </section>;
}

/* ─── what collecting the late money would do to the cash ─── */
export function ImpactCard({ plan }: { plan: CollectionPlan }) {
  const i = plan.impact;
  if (!i.all) return null;
  const col = (title: string, sub: string, x: { month_end: number; lowest: { label: string; balance: number } }, strong = false) =>
    <div className={`rounded-xl p-3 ring-1 ${strong ? "bg-emerald-50 ring-emerald-200" : "bg-[var(--bg)] ring-[var(--border)]"}`}>
      <div className="text-[12.5px] font-bold text-[var(--ink)]">{title}</div><div className="text-[11px] text-[var(--muted)]">{sub}</div>
      <div className="mt-2 flex justify-between text-[12px]"><span className="text-[var(--muted)]">رصيد نهاية الشهر</span><b className={`tabular-nums ${x.month_end < 0 ? "text-red-700" : ""}`}>{sar(x.month_end)}</b></div>
      <div className="flex justify-between text-[12px]"><span className="text-[var(--muted)]">أدنى رصيد ({x.lowest.label})</span><b className={`tabular-nums ${x.lowest.balance < 0 ? "text-red-700" : ""}`}>{sar(x.lowest.balance)}</b></div>
    </div>;
  return <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-[16px] font-bold text-[var(--navy)]">أثر التحصيل على السيولة</h3>
      <span className="text-[12px] text-[var(--muted)]">من توقع السيولة المحفوظ في صفحة «الأرباح والسيولة»</span></div>
    <div className={`grid gap-2.5 ${i.top && i.top.amount < i.all.amount ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
      {col("كما هو الآن", "المتأخر يُحصَّل على هذا الشهر والذي يليه، والموعود في شهر وعده", i.base)}
      {i.top && i.top.amount < i.all.amount && col(i.top.count === 1 ? "إن سدّد صاحب الأولوية الأولى هذا الشهر" : i.top.count === 2 ? "إن سدّد صاحبا أكبر أولويتين هذا الشهر" : `إن سدّد أصحاب أكبر ${i.top.count} أولويات هذا الشهر`,
        `${sar(i.top.amount)} متأخرة`, i.top)}
      {col("إن حُصّل كل المتأخر هذا الشهر", `${sar(i.all.amount)} متأخرة`, i.all, true)}
    </div>
    {i.cover !== null && <p className="mt-3 text-[12.5px] text-[var(--ink)]">تحصيل المتأخر كله يعادل مصروفات <b>{months(i.cover)}</b> بالمعدل المعتاد.</p>}
  </section>;
}
