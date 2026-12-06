"use client";
import { useEffect, useMemo, useState } from "react";
import type { PartyMatch, MRow } from "@/lib/daftra-match";
import type { BalanceRecon } from "@/lib/balance-recon";

type Data = { today: string; customers: PartyMatch; suppliers: PartyMatch; books: BalanceRecon;
  synced: { parties: number; linked: number; at: string | null; fields: Record<string, string[]> | null } };
const n = (x: number | null) => x === null ? "—" : Math.abs(x) < 0.005 ? "0.00" : x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SOURCE: Record<string, string> = { account: "حسابه في دفترة", record: "بطاقته في دفترة", name: "حساب بالاسم نفسه" };

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: "ok" | "bad" | "muted" }) {
  return <div className="rounded-xl bg-[var(--bg)] px-3 py-2 ring-1 ring-[var(--border)]">
    <div className="text-[11px] text-[var(--muted)]">{label}</div>
    <div className={`text-base font-extrabold tabular-nums ${tone === "ok" ? "text-emerald-700" : tone === "bad" ? "text-red-700" : tone === "muted" ? "text-[var(--muted)]" : "text-[var(--navy)]"}`}>{value}</div>
  </div>;
}

function Parties({ kind, m }: { kind: "client" | "supplier"; m: PartyMatch }) {
  const [all, setAll] = useState(false); const [q, setQ] = useState("");
  const isC = kind === "client";
  const rows = useMemo(() => m.rows.filter((r: MRow) => (all || r.daftra === null || Math.abs(r.diff || 0) >= 1) && (!q || r.name.includes(q.trim()))), [m, all, q]);
  const t = m.totals;
  return <section className="space-y-2">
    <h3 className="text-[14px] font-extrabold text-[var(--navy)]">{isC ? "العملاء" : "الموردون"}</h3>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Stat label={isC ? "عملاء لهم رصيد" : "موردون لهم رصيد"} value={t.parties} />
      <Stat label="مطابق لدفترة" value={t.matched} tone="ok" />
      <Stat label="مختلف عن دفترة" value={t.off} tone={t.off ? "bad" : "ok"} />
      <Stat label="لم يُعثر على رصيده في دفترة" value={t.unknown} tone={t.unknown ? "muted" : "ok"} />
    </div>
    <div className="flex flex-wrap items-center gap-2 text-[12px]">
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث بالاسم" className="rounded-lg border border-[var(--border)] px-2 py-1" />
      <label className="flex items-center gap-1"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />عرض المطابقين أيضاً</label>
      <span className="text-[var(--muted)]">{rows.length} صف</span>
    </div>
    {rows.length === 0 ? <p className="rounded-xl bg-emerald-50 p-3 text-[12px] font-bold text-emerald-800">{t.parties ? "كل الأرصدة مطابقة لدفترة." : "لا توجد أرصدة."}</p> :
    <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[640px] text-[12.5px]">
      <thead><tr className="border-b border-[var(--border-strong)] text-[11px] text-[var(--muted)]"><th className="p-2 text-right font-bold">{isC ? "العميل" : "المورد"}</th>
        <th className="p-2 text-left font-bold">في البرنامج</th><th className="p-2 text-left font-bold">في دفترة</th><th className="p-2 text-left font-bold">الفرق</th><th className="p-2 text-right font-bold">مصدر رصيد دفترة</th><th /></tr></thead>
      <tbody>{rows.map(r => { const off = r.diff !== null && Math.abs(r.diff) >= 1;
        return <tr key={r.id} className="border-b border-[var(--border)]">
          <td className="p-2">{r.name}{r.opening ? <span className="mr-1 text-[11px] text-[var(--muted)]">· رصيد افتتاحي {n(r.opening)}</span> : null}</td>
          <td className="p-2 text-left tabular-nums" dir="ltr">{n(r.app)}</td>
          <td className="p-2 text-left tabular-nums" dir="ltr">{n(r.daftra)}</td>
          <td className={`p-2 text-left font-bold tabular-nums ${off ? "text-red-700" : r.diff === null ? "text-[var(--muted)]" : "text-emerald-700"}`} dir="ltr">{r.diff === null ? "—" : off ? n(r.diff) : "✓"}</td>
          <td className="p-2 text-[11px] text-[var(--muted)]">{r.source ? SOURCE[r.source] : "غير موجود"}</td>
          <td className="p-2"><a href={`/report/statement?kind=${kind}&id=${r.id}`} target="_blank" rel="noreferrer" className="text-[11px] font-bold text-[var(--navy)] underline">الكشف</a></td>
        </tr>; })}</tbody></table></div>}
    {m.others.length > 0 && <div className="rounded-xl bg-amber-50 p-3 text-[12px] text-amber-900 ring-1 ring-amber-200">
      <b>حسابات تحت {isC ? "العملاء" : "الموردين"} في دفترة لا تخص {isC ? "عميلاً" : "مورداً"} بعينه</b> — رصيدها داخل الإجمالي في دفاتر دفترة ولا يظهر في أي {isC ? "عميل" : "مورد"}، فهي تفسّر فرق الإجمالي:
      <table className="mt-1 w-full"><tbody>{m.others.map(o => <tr key={o.id} className="border-t border-amber-200"><td className="p-1">{o.name}</td><td className="p-1 text-left font-bold tabular-nums" dir="ltr">{n(o.amount)}</td></tr>)}</tbody></table>
      <p className="mt-1">افتح كل حساب منها في دفترة: إن كان قيداً يخص {isC ? "عميلاً" : "مورداً"} فانقله إلى حسابه، وإن كان حساباً آخر (أوراق قبض، مستحقات…) فانقله إلى مكانه الصحيح في شجرة الحسابات.</p>
    </div>}
  </section>;
}

/** Every customer's and supplier's balance, the totals and each account, against Daftra — as they stand today. */
export function DaftraMatch() {
  const [d, setD] = useState<Data | null>(null); const [err, setErr] = useState("");
  useEffect(() => { void fetch("/api/admin/finance/match", { cache: "no-store" }).then(async r => { const j = await r.json(); if (!r.ok) setErr(j.error || "تعذرت المطابقة"); else setD(j); }).catch(() => setErr("تعذرت المطابقة")); }, []);
  if (err) return <p className="text-sm text-red-700">{err}</p>;
  if (!d) return <div className="h-40 animate-pulse rounded-xl bg-[var(--bg)]" />;
  const b = d.books, gaps = b.accounts.gaps;
  return <div className="space-y-6">
    <p className="text-[12px] leading-6 text-[var(--muted)]">الأرصدة كما هي اليوم ({d.today}) بعد آخر مزامنة. «في البرنامج» هو ما تعرضه شاشات العملاء والموردين وكشوف الحساب، و«في دفترة» هو رصيد الطرف في دفترة نفسها.
      الفرق يعني حركة في جهة دون الأخرى: قيد يدوي على حساب العميل، أو رصيد افتتاحي، أو مستند لم يصل بعد — افتح الكشف وقارنه بكشف دفترة.</p>
    {d.synced.parties === 0 && <p className="rounded-xl bg-amber-50 p-3 text-[12px] font-bold text-amber-900">لم تُقرأ بطاقات العملاء والموردين من دفترة بعد. اضغط «حدّث من دفترة» وانتظر اكتمال المزامنة ثم افتح هذه الصفحة.</p>}
    <section className="space-y-2">
      <h3 className="text-[14px] font-extrabold text-[var(--navy)]">الإجماليات</h3>
      <table className="w-full text-[12.5px]"><thead><tr className="border-b border-[var(--border-strong)] text-[11px] text-[var(--muted)]"><th className="p-2 text-right font-bold">الرصيد</th><th className="p-2 text-left font-bold">في البرنامج</th><th className="p-2 text-left font-bold">في دفاتر دفترة</th><th className="p-2 text-left font-bold">الفرق</th></tr></thead>
        <tbody>{b.controls.map(c => <tr key={c.key} className="border-b border-[var(--border)]"><td className="p-2 font-bold">{c.label}</td><td className="p-2 text-left tabular-nums" dir="ltr">{n(c.app)}</td><td className="p-2 text-left tabular-nums" dir="ltr">{n(c.books)}</td>
          <td className={`p-2 text-left font-bold tabular-nums ${Math.abs(c.diff) >= 1 ? "text-red-700" : "text-emerald-700"}`} dir="ltr">{Math.abs(c.diff) >= 1 ? n(c.diff) : "✓"}</td></tr>)}</tbody></table>
    </section>
    <Parties kind="client" m={d.customers} />
    <Parties kind="supplier" m={d.suppliers} />
    <section className="space-y-2">
      <h3 className="text-[14px] font-extrabold text-[var(--navy)]">أرصدة الحسابات</h3>
      {b.accounts.compared === 0 ? <p className="text-[12px] text-[var(--muted)]">لم ترسل دفترة أرصدة الحسابات، فلا يمكن مقارنة كل حساب برصيده هناك.</p>
        : gaps.length === 0 ? <p className="rounded-xl bg-emerald-50 p-3 text-[12px] font-bold text-emerald-800">أرصدة {b.accounts.compared} حساباً من القيود تساوي أرصدتها في دفترة.</p>
        : <><p className="text-[12px] text-[var(--muted)]">{gaps.length} من {b.accounts.compared} حساباً رصيدها من القيود المنسوخة يختلف عن رصيدها في دفترة — القوائم المالية لهذه الحسابات تحتاج مزامنة كاملة للقيود.</p>
          <table className="w-full text-[12.5px]"><thead><tr className="border-b border-[var(--border-strong)] text-[11px] text-[var(--muted)]"><th className="p-2 text-right font-bold">الحساب</th><th className="p-2 text-left font-bold">من القيود</th><th className="p-2 text-left font-bold">في دفترة</th><th className="p-2 text-left font-bold">الفرق</th></tr></thead>
            <tbody>{gaps.map(g => <tr key={g.id} className="border-b border-[var(--border)]"><td className="p-2">{g.code} · {g.name}</td><td className="p-2 text-left tabular-nums" dir="ltr">{n(g.journal)}</td><td className="p-2 text-left tabular-nums" dir="ltr">{n(g.daftra)}</td><td className="p-2 text-left font-bold tabular-nums text-red-700" dir="ltr">{n(g.diff)}</td></tr>)}</tbody></table></>}
    </section>
  </div>;
}
