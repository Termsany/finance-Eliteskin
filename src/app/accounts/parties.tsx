"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useToast } from "@/components/Toast";
import type { StLine } from "@/lib/fin-books";
import { sar, num } from "./kit";
import { PromiseForm } from "./collection-plan";
import { riyadhToday } from "@/lib/riyadh-day";
import { compareBalance, ourBalanceOn, sar2, type Compare } from "@/lib/party-compare";
import { supplierConfirmBody } from "@/lib/input-payloads";

export type PartyKind = "client" | "supplier";

type St = { kind: PartyKind; name: string; source?: "ledger" | "documents"; lines: StLine[]; totals: { invoiced: number; refunds: number; paid: number; offsets?: number; balance: number; open: number; overdue: number; credit_applied?: number; unallocated: number; unbacked?: number };
  unbacked?: Array<{ id: number; no: string; date: string; amount: number }>; excluded?: Array<{ id: number; date: string; amount: number; status: string; method: string; invoice_no: string | null }>; other_cards?: Array<{ id: number; invoices: number }>;
  open: Array<{ id: number; no: string; date: string; due: string; unpaid: number; days_late: number }>; last_invoice: string | null; last_payment: string | null;
  rating?: { avg_days: number | null; paid_invoices: number; label: string; suggested_credit: number | null } | null };
const RATE_CLS: Record<string, string> = { "ممتاز": "bg-emerald-50 text-emerald-700", "جيد": "bg-sky-50 text-sky-700", "متأخر": "bg-amber-50 text-amber-800", "متعثر": "bg-red-50 text-red-700", "جديد": "bg-slate-100 text-slate-600" };

/** Account statement in a side drawer: running balance, open invoices, and a ready reminder message. */
export function StatementDrawer({ kind, name: asked, id, subdomain, onClose }: { kind: PartyKind; name: string; id?: number | null; subdomain: string; onClose: () => void }) {
  const toast = useToast();
  const [s, setS] = useState<St | null>(null); const [err, setErr] = useState<string | null>(null); const [all, setAll] = useState(false);
  useEffect(() => {
    setS(null); setErr(null);
    fetch(`/api/admin/finance/statement?kind=${kind}&name=${encodeURIComponent(asked)}${id ? `&id=${id}` : ""}`, { cache: "no-store" }).then(async r => { const j = await r.json().catch(() => null); if (r.ok && j) setS(j); else setErr(j?.error || "تعذر تحميل كشف الحساب"); }).catch(() => setErr("تعذر تحميل كشف الحساب"));
  }, [kind, asked, id]);
  const name = s?.name || asked, pdf = `/report/statement?kind=${kind}&name=${encodeURIComponent(name)}${id ? `&id=${id}` : ""}`;
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; document.addEventListener("keydown", h); return () => document.removeEventListener("keydown", h); }, [onClose]);
  const url = (id: number) => `https://${subdomain}/owner/${kind === "client" ? "invoices" : "purchase_invoices"}/view/${id}`;
  const isC = kind === "client";
  const reminder = s ? `السلام عليكم ${name}،\nنودّ تذكيركم بأن الرصيد المستحق لنا لديكم ${Math.round(s.totals.open).toLocaleString("en-US")} ر.س${s.totals.overdue ? `، منه ${Math.round(s.totals.overdue).toLocaleString("en-US")} ر.س تجاوز موعد استحقاقه` : ""}.\n${s.open.slice(0, 6).map(o => `• فاتورة ${o.no} بتاريخ ${o.date}: ${Math.round(o.unpaid).toLocaleString("en-US")} ر.س${o.days_late ? ` (متأخرة ${o.days_late} يوم)` : ""}`).join("\n")}\nنرجو تأكيد موعد السداد. شكراً لكم.` : "";
  const [promise, setPromise] = useState<string | null>(null);
  const copy = async () => { try { await navigator.clipboard.writeText(reminder); toast("تم نسخ رسالة التذكير — الصقها في واتساب", "success"); } catch { toast("تعذر النسخ", "error"); } };
  const lines = s ? (all ? s.lines : s.lines.slice(-25)) : [];
  if (typeof document === "undefined") return null;
  return createPortal(<div dir="rtl" className="fixed inset-0 z-[90]">
    <button type="button" aria-label="إغلاق" onClick={onClose} className="absolute inset-0 bg-[#09233d]/40" />
    <aside role="dialog" aria-modal="true" aria-label={`كشف حساب ${name}`} className="absolute inset-y-0 left-0 flex w-[min(520px,100vw)] flex-col bg-[var(--card)] shadow-2xl">
      <div className="flex items-center justify-between gap-2 bg-[var(--navy)] px-4 py-3.5 text-white">
        <div className="min-w-0"><div className="text-[12px] opacity-80">كشف حساب {isC ? "عميل" : "مورد"}</div><div className="truncate text-[17px] font-bold">{name}</div></div>
        <button type="button" onClick={onClose} aria-label="إغلاق" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-lg hover:bg-white/15">✕</button>
      </div>
      <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4">
        {err && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{err}</div>}
        {!s && !err && <div className="space-y-2">{[0, 1, 2, 3].map(i => <div key={i} className="h-12 animate-pulse rounded-xl bg-[var(--bg)]" />)}</div>}
        {s && <>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-2xl bg-[var(--sky-light)] p-3"><div className="text-[11px] font-semibold text-[var(--muted)]">الرصيد</div><div className="text-[17px] font-bold tabular-nums">{sar(s.totals.open)}</div></div>
            <div className="rounded-2xl bg-[var(--sky-light)] p-3"><div className="text-[11px] font-semibold text-[var(--muted)]">{isC ? "المحصّل" : "المدفوع"}</div><div className="text-[17px] font-bold tabular-nums text-emerald-700">{sar(s.totals.paid)}</div></div>
            <div className="rounded-2xl bg-[var(--sky-light)] p-3"><div className="text-[11px] font-semibold text-[var(--muted)]">متأخر</div><div className={`text-[17px] font-bold tabular-nums ${s.totals.overdue ? "text-red-700" : ""}`}>{sar(s.totals.overdue)}</div></div>
          </div>
          {isC && Math.abs(s.totals.unallocated) >= 1 && <div className="rounded-2xl bg-red-50 p-3 text-[12px] leading-6 text-red-900 ring-1 ring-red-200">
            <b>رصيد الحركة ({sar(s.totals.balance)}) لا يساوي الفواتير المفتوحة ({sar(s.totals.open)}) — الفرق {sar(Math.abs(s.totals.unallocated))}.</b> لا تُرسل الكشف للمصادقة قبل حسمه.
            {s.totals.unallocated > 0 && (s.unbacked?.length || 0) > 0 && <div className="mt-1">فواتير تعدّها دفترة مسددة بلا سند قبض ظاهر: {s.unbacked!.map(u => `${u.no} (${sar(u.amount)})`).join("، ")}</div>}
            {(s.excluded?.length || 0) > 0 && <div className="mt-1">دفعات في دفترة لم تُحسب (غير مكتملة أو من رصيد العميل): {sar(s.excluded!.reduce((t, x) => t + x.amount, 0))} في {s.excluded!.length} دفعة.</div>}
            {(s.other_cards?.length || 0) > 0 && <div className="mt-1">توجد {s.other_cards!.length} بطاقة عميل أخرى بالاسم نفسه في دفترة — قد تكون الدفعات عليها.</div>}
            <div className="mt-1 font-bold">التفاصيل في «كشف حساب PDF» أعلى الصفحة (لا تُطبع).</div>
          </div>}
          <div className="text-[12px] text-[var(--muted)]">إجمالي الفواتير {sar(s.totals.invoiced)}{s.totals.refunds ? ` · مرتجعات ${sar(s.totals.refunds)}` : ""}{!isC && (s.totals.offsets || 0) > 0 ? ` · مقاصة ${sar(s.totals.offsets)}` : ""} · آخر فاتورة {s.last_invoice || "—"}{isC ? ` · آخر دفعة ${s.last_payment || "—"}` : ""}</div>
          {isC && s.rating && <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] px-3 py-2.5 text-[12px]">
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${RATE_CLS[s.rating.label] || RATE_CLS["جديد"]}`}>عميل {s.rating.label}</span>
            {s.rating.avg_days !== null ? <span className="text-[var(--muted)]">يسدّد خلال <b className="text-[var(--ink)]">{s.rating.avg_days} يوم</b> في المتوسط · {s.rating.paid_invoices} فاتورة مسدَّدة</span> : <span className="text-[var(--muted)]">لم يسدّد أي فاتورة بعد</span>}
            {s.rating.suggested_credit !== null && <span className="text-[var(--muted)]">· حد ائتمان مقترح <b className="text-[var(--ink)]">{sar(s.rating.suggested_credit)}</b></span>}
          </div>}
          {(s.totals.credit_applied || 0) >= 1 && <div className="rounded-xl bg-emerald-50 p-2.5 text-[12px] text-emerald-900">خُصم {sar(s.totals.credit_applied)} من دفعات مسجّلة على العميل غير مرتبطة بفواتير محددة في دفترة — الرصيد والمتأخر أعلاه بعد الخصم.</div>}
          {Math.abs(s.totals.unallocated) >= 1 && <div className="rounded-xl bg-amber-50 p-2.5 text-[12px] text-amber-900">يوجد فرق قدره {sar(Math.abs(s.totals.unallocated))} بين الحركة والفواتير المفتوحة — غالباً بسبب دفعة {s.totals.unallocated < 0 ? "مقدمة أو " : ""}غير مرتبطة بفاتورة في دفترة.</div>}
          <div className="flex flex-wrap gap-2">
            <a href={pdf} target="_blank" rel="noreferrer" className="rounded-full bg-[var(--navy)] px-3.5 py-2 text-xs font-bold text-white">كشف حساب PDF {isC ? "للعميل" : "للمورد"}</a>
            {isC && s.open.length > 0 && <button type="button" onClick={() => void copy()} className="rounded-full border border-[var(--navy)] px-3.5 py-2 text-xs font-bold text-[var(--navy)]">انسخ رسالة تذكير</button>}
            {isC && s.open.length > 0 && <button type="button" onClick={() => setPromise(riyadhToday())} className="rounded-full border border-[var(--navy)] px-3.5 py-2 text-xs font-bold text-[var(--navy)]">سجّل وعداً بالسداد</button>}
            {promise && <PromiseForm party={{ key: id ? `id:${Number(id)}` : `n:${name}`, party: name, party_id: id ?? null, amount: s.totals.overdue || s.totals.open,
              today: promise }} onClose={() => setPromise(null)} onSaved={() => undefined} />}
          </div>
          {s.open.length > 0 && <div><div className="mb-1.5 text-sm font-bold">الفواتير المفتوحة ({s.open.length})</div>
            <div className="space-y-1.5">{s.open.map(o => <a key={o.id} href={o.id ? url(o.id) : undefined} target="_blank" rel="noreferrer" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] px-3 py-2 text-xs hover:bg-[var(--sky-light)]">
              <b dir="ltr" className="text-[var(--navy)]">{o.no}</b><span>فاتورة {o.date}</span><span>استحقاق {o.due}</span>
              <span className={o.days_late ? "font-bold text-red-700" : "text-emerald-700"}>{o.days_late ? `متأخرة ${o.days_late} يوم` : "في الموعد"}</span><b className="tabular-nums">{sar(o.unpaid)}</b></a>)}</div></div>}
          <div>
            <div className="mb-1.5 flex items-center justify-between"><span className="text-sm font-bold">الحركة</span>{s.lines.length > 25 && <button type="button" onClick={() => setAll(!all)} className="text-xs font-bold text-[var(--navy)]">{all ? "آخر 25 فقط" : `كل الحركة (${s.lines.length})`}</button>}</div>
            <div className="overflow-x-auto"><table className="w-full min-w-[440px] text-[12.5px]">
              <thead className="bg-[var(--sky-light)] text-[11px] text-[var(--muted)]"><tr><th className="p-2 text-right">التاريخ</th><th className="p-2 text-right">البيان</th><th className="p-2">مدين</th><th className="p-2">دائن</th><th className="p-2">الرصيد</th></tr></thead>
              <tbody className="divide-y divide-[var(--border)]">{lines.map((l, i) => { const up = l.debit, down = l.credit; return <tr key={i}>
                <td className="whitespace-nowrap p-2 text-[var(--muted)]">{l.date}</td>
                <td className="p-2">{l.doc_id && l.kind !== "payment" ? <a href={url(l.doc_id)} target="_blank" rel="noreferrer" className="hover:underline">{l.note}</a> : l.note}</td>
                <td className="p-2 text-center tabular-nums">{up ? num(up, 2) : ""}</td>
                <td className="p-2 text-center tabular-nums">{down ? num(down, 2) : ""}</td>
                <td className="p-2 text-center font-bold tabular-nums">{num(l.balance, 2)}</td></tr>; })}
                {!lines.length && <tr><td colSpan={5} className="p-4 text-center text-[var(--muted)]">لا توجد حركة</td></tr>}</tbody></table></div>
            {isC && <ReconcilePanel customer={name} appBalance={s.totals.open} />}
            {!isC && <SupplierConfirm supplier={name} appBalance={s.totals.open} lines={s.lines} />}
            {s.source === "ledger" && <div className="mt-1.5 text-[11px] text-[var(--muted)]">الحركة من قيود حساب {isC ? "العميل" : "المورد"} في دفترة نفسها — كل سطر وتاريخ والرصيد الختامي كما في كشف دفترة.</div>}
            {!isC && <div className="mt-1.5 text-[11px] text-[var(--muted)]">المدفوعات من دفترة. المقاصة المسوّاة تظهر للعلم فقط ولا تؤثر في الرصيد — ويتم الخصم الفعلي عبر إشعار دفترة.</div>}
          </div>
        </>}
      </div>
    </aside>
  </div>, document.body);
}

type Rc = { client_ids: number[]; balance: number; unapplied: number; hints: string[];
  invoices: { n: number; invoiced: number; refunds: number; paid_on_invoices: number; unpaid: number };
  payments: { n: number; received: number; linked: { n: number; sum: number }; unlinked: { n: number; sum: number }; to_missing: { n: number; sum: number }; skipped: Record<string, { n: number; sum: number }> };
  others: Record<string, { n: number; sum: number }>;
  other_docs: Array<{ id: number; no: string; date: string | null; type: string; total: number; draft: boolean }>;
  sync: { at?: string; payments?: { total: number; by_status: Record<string, { n: number; sum: number }>; linked: { n: number; sum: number }; unlinked: { n: number; sum: number }; no_client: number } } | null };

/** Everything the app got from Daftra for this customer, next to Daftra's own statement balance, to find a mismatch. */
function ReconcilePanel({ customer, appBalance }: { customer: string; appBalance: number }) {
  const [on, setOn] = useState(false); const [r, setR] = useState<Rc | null>(null); const [err, setErr] = useState<string | null>(null); const [dft, setDft] = useState("");
  useEffect(() => {
    if (!on || r) return;
    fetch(`/api/admin/finance/reconcile?name=${encodeURIComponent(customer)}`, { cache: "no-store" }).then(async x => { const j = await x.json().catch(() => null); if (x.ok && j) setR(j); else setErr(j?.error || "تعذر التحميل"); }).catch(() => setErr("تعذر التحميل"));
  }, [on, r, customer]);
  const d = Number(dft.replace(/,/g, "")); const cmp = dft && Number.isFinite(d) && r ? compareBalance(r.balance, d) : null;
  const row = (l: string, v: string, cls = "") => <div className="flex items-center justify-between gap-2 py-1"><span className="text-[var(--muted)]">{l}</span><b className={`tabular-nums ${cls}`}>{v}</b></div>;
  return <div className="mt-3 rounded-2xl border border-dashed border-[var(--border)] p-3 text-[12.5px]">
    <button type="button" onClick={() => setOn(!on)} className="flex w-full items-center justify-between text-sm font-bold"><span>مراجعة الربط مع دفترة</span><span className="text-[var(--muted)]">{on ? "▲" : "▼"}</span></button>
    {on && <div className="mt-2 space-y-2">
      {err && <div className="rounded-xl bg-red-50 p-2 text-red-800">{err}</div>}
      {!r && !err && <div className="h-16 animate-pulse rounded-xl bg-[var(--bg)]" />}
      {r && <>
        <div className="divide-y divide-[var(--border)]">
          {row(`الفواتير (${r.invoices.n})`, sar(r.invoices.invoiced))}
          {row("مرتجعات على الفواتير", `− ${sar(r.invoices.refunds)}`)}
          {row(`الدفعات المستلمة (${r.payments.n})`, `− ${sar(r.payments.received)}`, "text-emerald-700")}
          {row(`  منها مرتبطة بفواتير (${r.payments.linked.n})`, sar(r.payments.linked.sum))}
          {row(`  منها غير مرتبطة (${r.payments.unlinked.n})`, sar(r.payments.unlinked.sum))}
          {row("الرصيد حسب الحركة المستلمة", sar(r.balance), "text-[var(--navy)]")}
          {row("الرصيد المعروض في البرنامج", sar(appBalance))}
        </div>
        <label className="flex flex-wrap items-center gap-2"><span className="text-[var(--muted)]">رصيد نهاية المدة في كشف دفترة:</span>
          <input value={dft} onChange={e => setDft(e.target.value)} inputMode="decimal" dir="ltr" placeholder="مثلاً 57641.25" className="w-32 rounded-lg border border-[var(--border)] px-2 py-1.5" /></label>
        {cmp && <div className="text-[11px] text-[var(--muted)]">المقارنة مع رصيد البرنامج الحالي (اليوم)؛ أدخل رصيد كشف دفترة حتى اليوم نفسه.</div>}
        {cmp && <MatchNote c={cmp} other="دفترة" hint={cmp.diff > 0 ? "غالباً بسبب مرتجع/إشعار دائن أو دفعة لم تصل." : "غالباً بسبب فاتورة لم تصل أو دفعة محسوبة بالزيادة."} />}
        {r.hints.map((h, i) => <div key={i} className="rounded-xl bg-amber-50 p-2 text-amber-900">{h}</div>)}
        {r.other_docs.length > 0 && <div><div className="mb-1 font-bold">مستندات أخرى للعميل من دفترة</div>
          {r.other_docs.map(o => <div key={o.id} className="flex justify-between gap-2 py-0.5"><span dir="ltr">{o.no || o.id}</span><span>{o.date || "—"}</span><span>نوع {o.type}{o.draft ? " · مسودة" : ""}</span><b className="tabular-nums">{sar(o.total)}</b></div>)}</div>}
        {r.sync?.payments && <div className="text-[11px] text-[var(--muted)]">آخر مزامنة {r.sync.at?.slice(0, 16).replace("T", " ")}: {r.sync.payments.total} دفعة في دفترة إجمالاً ({r.sync.payments.unlinked.n} غير مرتبطة بفواتير) · الحالات: {Object.entries(r.sync.payments.by_status).map(([k, v]) => `${k}: ${v.n}`).join("، ")}</div>}
        <a href={`/api/admin/daftra/debug?name=${encodeURIComponent(customer)}`} className="inline-block rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--navy)]">تنزيل بيانات العميل الخام من دفترة</a>
      </>}
    </div>}
  </div>;
}

/** Supplier statement confirmation: the balance on the supplier's own statement, kept with its date, against the app's balance. */
function SupplierConfirm({ supplier, appBalance, lines }: { supplier: string; appBalance: number; lines: StLine[] }) {
  const toast = useToast();
  const [c, setC] = useState<{ balance: number; date: string } | null>(null);
  const [bal, setBal] = useState(""); const [date, setDate] = useState(riyadhToday());
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  // the supplier on screen now: a reply that arrives after the owner moved to another supplier is not applied
  const current = useRef(supplier);
  useEffect(() => {
    current.current = supplier; setC(null); setBal(""); setDate(riyadhToday()); setErr("");
    const ctl = new AbortController();
    fetch(`/api/admin/finance/supplier-confirm?name=${encodeURIComponent(supplier)}`, { cache: "no-store", signal: ctl.signal })
      .then(async r => { const j = await r.json().catch(() => null); if (current.current !== supplier) return;
        if (!r.ok) { setErr(j?.error || "تعذر تحميل تأكيد المورد."); return; }
        if (j?.confirm) { setC(j.confirm); setBal(String(j.confirm.balance)); setDate(j.confirm.date); } })
      .catch(() => { if (!ctl.signal.aborted && current.current === supplier) setErr("تعذر الاتصال بالخادم لتحميل تأكيد المورد."); });
    return () => ctl.abort();
  }, [supplier]);
  async function send(method: "PUT" | "DELETE") {
    if (busy) return;
    const forSupplier = supplier;
    let init: RequestInit = { method: "DELETE" }, url = `/api/admin/finance/supplier-confirm?name=${encodeURIComponent(forSupplier)}`;
    if (method === "PUT") {
      const built = supplierConfirmBody(forSupplier, bal, date);
      if (!built.ok) { setErr(built.error); return; }   // nothing is sent; the saved confirmation stays as it is
      init = { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(built.body) }; url = "/api/admin/finance/supplier-confirm";
    } else if (!confirm(`حذف تأكيد رصيد المورد «${forSupplier}»؟`)) return;
    setBusy(true); setErr("");
    try {
      const r = await fetch(url, init);
      const j = await r.json().catch(() => null);
      if (current.current !== forSupplier) return;
      if (!r.ok) { setErr(j?.error || "تعذر الحفظ؛ لم يُغيَّر شيء."); return; }
      setC(j?.confirm ?? null); if (method === "DELETE") setBal("");
      toast(method === "DELETE" ? "حُذف التأكيد" : "حُفظ رصيد المورد", "success");
    } catch {
      if (current.current === forSupplier) setErr("تعذر الاتصال بالخادم؛ لم يُحفظ شيء، وبقيت القيم المكتوبة كما هي.");
    } finally { setBusy(false); }
  }
  // our balance on the statement's own date when something moved after it; else today's balance is that day's balance
  const on = c ? ourBalanceOn(lines, c.date, appBalance) : null, cmp = c && on ? compareBalance(on.ours, c.balance) : null;
  return <div className="mt-3 rounded-2xl border border-dashed border-[var(--border)] p-3 text-[12.5px]">
    <div className="mb-2 text-sm font-bold">مطابقة كشف المورد</div>
    <p className="mb-2 text-[11.5px] text-[var(--muted)]">اطلب من المورد كشف حسابه، وأدخل الرصيد الذي يطالبك به وتاريخه. يُحفظ للمراجعة الدورية.</p>
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-[var(--muted)]">الرصيد حسب كشف المورد<br /><input value={bal} onChange={e => { setBal(e.target.value); setErr(""); }} inputMode="decimal" dir="ltr" aria-invalid={!!err} aria-describedby={err ? "supplier-confirm-err" : undefined} className="mt-1 w-32 rounded-lg border border-[var(--border)] px-2 py-1.5" /></label>
      <label className="text-[var(--muted)]">بتاريخ<br /><input type="date" value={date} onChange={e => setDate(e.target.value)} className="mt-1 rounded-lg border border-[var(--border)] px-2 py-1.5" /></label>
      <button type="button" disabled={!bal.trim() || busy} onClick={() => void send("PUT")} className="rounded-full bg-[var(--navy)] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-40">{busy ? "جارٍ الحفظ…" : "احفظ"}</button>
      {c && <button type="button" disabled={busy} onClick={() => void send("DELETE")} className="rounded-full border border-[var(--border)] px-3 py-2 text-xs font-bold text-[var(--muted)] disabled:opacity-40">احذف</button>}
    </div>
    <p id="supplier-confirm-err" role="alert" aria-live="assertive" className={err ? "mt-2 rounded-xl bg-red-50 p-2 text-red-800" : "sr-only"}>{err}</p>
    {c && on && cmp && <>
      <div className="mt-2 text-[11px] text-[var(--muted)]">{on.basis === "same_date" ? `قورن برصيدنا الحالي، ولا حركة بعد ${c.date}، فهو رصيدنا في التاريخ نفسه.` : `قورن برصيدنا في ${c.date} حسب الحركة (${sar2(on.ours)})، لا برصيدنا الحالي (${sar2(appBalance)})؛ بعد ذلك التاريخ ${on.moved_after} حركة.`}</div>
      <MatchNote c={cmp} other={`كشف المورد في ${c.date}`} hint={cmp.diff > 0 ? "قد تكون دفعة سجّلها المورد ولم تُسجَّل في دفترة، أو إشعار خصم منه." : "قد تكون فاتورة من المورد لم تُسجَّل في دفترة بعد."} />
    </>}
  </div>;
}

/** Exact match, match within the stated tolerance, or a difference — in halalas, read out to screen readers. */
function MatchNote({ c, other, hint }: { c: Compare; other: string; hint: string }) {
  const cls = c.state === "exact" ? "bg-emerald-50 text-emerald-900" : c.state === "tolerance" ? "bg-sky-50 text-sky-900" : "bg-amber-50 text-amber-900";
  return <div role="status" className={`mt-2 rounded-xl p-2 ${cls}`}>
    {c.state === "exact" ? <>✓ مطابق تماماً لـ{other} (الفرق 0.00 ر.س).</>
      : c.state === "tolerance" ? <>مطابق ضمن السماحية ({sar2(c.tolerance)}): الفرق {sar2(Math.abs(c.diff))} — رصيدنا {c.diff > 0 ? "أعلى" : "أقل"} من {other}.</>
      : <>الفرق {sar2(Math.abs(c.diff))} — رصيدنا {c.diff > 0 ? "أعلى" : "أقل"} من {other}. {hint}</>}
  </div>;
}
