"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { sendJson } from "@/lib/send-json";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { addMonths } from "@/lib/fmt";
import { bucketOf, reminderText, weekOf, WEEKS, type Age, type Bucket, type PartyLine, type Row } from "@/lib/collections";
import { concentration, prioritize, type Habit } from "@/lib/receivables";
import { netSuppliers, orderKey, supplierAlerts, type SupAlert } from "@/lib/supplier-net";
import type { OffsetOrder, OffsetRow } from "@/lib/offsets";
import { sar, Bars, C } from "./kit";
import { Drill, letterHref, OrderForm, Prices, useOffsets } from "./offsets";
import type { AccData, Open } from "./AccountsHub";
import { promiseLine } from "@/lib/promises";
import type { CollectionPlan } from "@/lib/collections-data";
import { ImpactCard, PromiseBadge, PromiseForm, PromisesSection } from "./collection-plan";

type Kind = "client" | "supplier";
type Data = { kind: Kind; today: string; current: string; done: number | null; buckets: Bucket[]; parties: PartyLine[]; habits: Record<string, Habit>;
  totals: { open: number; overdue: number; age: Age }; plan: CollectionPlan | null };
type View = "due" | "age" | "week";
type Sort = "amount" | "overdue" | "oldest";
type AgeKey = "ok" | keyof Age;

const AGE_SEG: Array<[AgeKey, string, string]> = [["ok", "لم يحن موعده", "#80bbd9"], ["d30", "1–30 يوماً", "#e3b98a"], ["d60", "31–60 يوماً", "#c2620e"], ["d90", "61–90 يوماً", "#b42318"], ["over", "أكثر من 90 يوماً", "#7a1a12"]];
const HABIT_CLS: Record<string, string> = { "ممتاز": "bg-emerald-50 text-emerald-700", "جيد": "bg-sky-50 text-sky-700", "متأخر": "bg-amber-50 text-amber-800", "متعثر": "bg-red-50 text-red-700", "جديد": "bg-slate-100 text-slate-600" };
const n = (x: number) => Math.round(x).toLocaleString("en-US");
/** Arabic count of customers or suppliers: عميل واحد، عميلان، 3 عملاء، 11 عميلاً. */
const cnt = (k: number, isC: boolean) => { const [one, two, few, many] = isC ? ["عميل واحد", "عميلان", "عملاء", "عميلاً"] : ["مورد واحد", "موردان", "موردين", "مورداً"];
  if (k === 0) return isC ? "لا عملاء" : "لا موردين";
  return k === 1 ? one : k === 2 ? two : k % 100 >= 3 && k % 100 <= 10 ? `${k} ${few}` : `${k} ${many}`; };
const ageAmount = (p: PartyLine, k: AgeKey) => k === "ok" ? Math.max(0, p.total - p.overdue) : p.age[k];
const severity = (p: PartyLine) => p.age.over > 0 || p.age.d90 > 0 ? "#b42318" : p.age.d60 > 0 ? "#c2620e" : p.overdue > 0 ? "#e3b98a" : "#80bbd9";
const ageBtn = (on: boolean) => `flex flex-col items-start gap-0.5 rounded-xl border-[1.5px] px-3 py-2.5 text-right transition ${on ? "border-[var(--navy)] bg-[var(--sky-light)]" : "border-[var(--border)] bg-[var(--card)] hover:border-[var(--border-strong)]"}`;
/** A flat figure card (the design's KPI row). */
function Kpi({ label, value, text, sub, tone, onClick }: { label: string; value: number | null; text?: string; sub?: string; tone?: "warn"; onClick?: () => void }) {
  const El = onClick ? "button" : "div";
  return <El type={onClick ? "button" : undefined} onClick={onClick} className={`min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--card)] px-[18px] py-4 text-right ${onClick ? "transition hover:border-[var(--navy)]" : ""}`}>
    <div className="text-[13px] font-semibold text-[var(--muted)]">{label}</div>
    <div className={`mt-1 text-[22px] font-bold tabular-nums sm:text-[26px] ${tone === "warn" ? "text-orange-800" : "text-[var(--navy)]"}`}>{text ?? (value === null ? "—" : n(value))}{text === undefined && <span className="ms-1 text-[13px] font-medium text-[var(--muted)]">ر.س</span>}</div>
    {sub && <div className="mt-0.5 text-[12.5px] text-[var(--muted)]">{sub}</div>}
  </El>;
}
const rowLabel = (r: Row) => r.status === "overdue" ? `متأخرة ${r.days} يوماً` : r.days === 0 ? "تستحق اليوم" : `بعد ${-r.days} يوماً`;
const ROW_CLS: Record<Row["status"], string> = { overdue: "bg-red-50 text-red-700", week: "bg-amber-50 text-amber-800", month: "bg-emerald-50 text-emerald-700" };

/** Progress ring: `value` of `total`, drawn clockwise from the top. */
function Ring({ pct, label, sub }: { pct: number; label: string; sub: string }) {
  const R = 40, L = 2 * Math.PI * R, p = Math.max(0, Math.min(100, pct));
  return <div className="flex items-center gap-3">
    <svg viewBox="0 0 100 100" className="h-24 w-24 shrink-0 -rotate-90">
      <circle cx="50" cy="50" r={R} fill="none" stroke="rgba(255,255,255,.14)" strokeWidth="9" />
      <circle cx="50" cy="50" r={R} fill="none" stroke="#5eead4" strokeWidth="9" strokeLinecap="round" strokeDasharray={L} strokeDashoffset={L * (1 - p / 100)} style={{ transition: "stroke-dashoffset .9s cubic-bezier(.2,.8,.2,1)" }} />
      <text x="50" y="50" textAnchor="middle" dominantBaseline="central" transform="rotate(90 50 50)" fill="#fff" fontSize="21" fontWeight="800">{Math.round(p)}%</text>
    </svg>
    <div className="min-w-0"><div className="text-[13px] font-bold text-white">{label}</div><div className="mt-0.5 text-[11.5px] leading-5 text-white/70">{sub}</div></div>
  </div>;
}

/** The one page for money owed: what is due, how late it is, and who to act on first — customers or suppliers. */
export function Receivables({ kind, d: fin, subdomain, open, x }: { kind: Kind; d: AccData; subdomain: string; open: Open; x: (s: string) => string }) {
  const toast = useToast();
  const isC = kind === "client", whoPl = isC ? "العملاء" : "الموردون";
  const [d, setD] = useState<Data | null>(null);
  const [view, setView] = useState<View>("due");
  const [pick, setPick] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("amount");
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [analysis, setAnalysis] = useState(false);
  // suppliers only: the offsets the owner records, netted against the Daftra balance
  const offs = useOffsets(toast, kind === "supplier"), off = isC ? null : offs.d;
  const [drill, setDrill] = useState<{ key: string; name: string; client: string | null } | null>(null);
  const [form, setForm] = useState<{ order: OffsetOrder | "new"; preset?: { id: number | null; name: string } } | null>(null);
  const [prices, setPrices] = useState(false);
  const [linking, setLinking] = useState(false);
  const [promiseFor, setPromiseFor] = useState<PartyLine | null>(null);

  const load = useCallback(async () => {
    const j = await fetch(`/api/admin/finance/collections?kind=${kind}`, { cache: "no-store" }).then(r => r.json()).catch(() => null);
    if (j?.totals) setD(j); else toast(j?.error || "تعذر تحميل البيانات", "error");
  }, [kind, toast]);
  useEffect(() => { setD(null); setPick(null); setOpenRow(null); setSel(new Set()); setQ(""); void load(); }, [load]);

  const horizon = d ? addMonths(d.current, 5) : "";
  const inPick = useCallback((r: Row) => !pick || !d ? true : view === "week" ? weekOf(r.due, d.today) === pick : view === "due" ? bucketOf(r.due, d.today, horizon) === pick
    : pick === "ok" ? r.status !== "overdue" : r.status === "overdue" && (r.days <= 30 ? "d30" : r.days <= 60 ? "d60" : r.days <= 90 ? "d90" : "over") === pick, [pick, view, d, horizon]);
  /** What each party owes inside the chosen slice (the whole balance when nothing is chosen). */
  const amountOf = useCallback((p: PartyLine) => !pick ? p.total : view === "age" ? ageAmount(p, pick as AgeKey) : p.rows.filter(inPick).reduce((s, r) => s + r.unpaid, 0), [pick, view, inPick]);

  const segments = useMemo(() => !d ? [] : view !== "age"
    ? d.buckets.map(b => ({ key: b.key, label: b.key === "later" ? "لاحقاً" : b.label.split(" ")[0], amount: b.amount, late: b.overdue, count: b.parties, color: b.key === d.current ? "#09233d" : b.key === "later" ? "#d9d3c7" : "#80bbd9" }))
    : AGE_SEG.map(([k, l, c]) => ({ key: k as string, label: l, amount: d.parties.reduce((s, p) => s + ageAmount(p, k), 0), late: 0, count: d.parties.filter(p => ageAmount(p, k) > 0).length, color: c })), [d, view]);
  const max = Math.max(1, ...segments.map(s => s.amount));

  const rows = useMemo(() => {
    const t = q.trim();
    const list = (d?.parties || []).map(p => ({ p, amount: amountOf(p) })).filter(r => r.amount > 0 && (!t || r.p.party.includes(t)));
    return list.sort((a, b) => sort === "overdue" ? b.p.overdue - a.p.overdue || b.amount - a.amount : sort === "oldest" ? b.p.oldest - a.p.oldest || b.p.overdue - a.p.overdue : b.amount - a.amount || b.p.total - a.p.total);
  }, [d, q, sort, amountOf]);

  const byName = useMemo(() => new Map((d?.parties || []).map(p => [p.party, p.key])), [d]);
  const net = useMemo(() => d && off ? netSuppliers(d.parties, off.rows) : null, [d, off]);
  const supAlerts = useMemo(() => net && off ? supplierAlerts(Object.values(net.lines), off.unlinked) : [], [net, off]);
  const drillPick = useMemo(() => (r: OffsetRow) => !!drill && orderKey(r, byName) === drill.key, [drill, byName]);
  const reloadOff = useCallback(async () => { await offs.load(); }, [offs]);
  const actOn = (a: SupAlert) => { if (a.kind === "unlinked") setLinking(true); else if (a.key && net?.lines[a.key]) setDrill({ key: a.key, name: net.lines[a.key].supplier, client: null }); };
  const netOf = (key: string) => net?.lines[key];
  const top = useMemo(() => d ? prioritize(d.parties, d.habits, d.today, kind, 5, { cost: d.plan?.cost, promise: d.plan?.current }) : [], [d, kind]);
  const conc = useMemo(() => d ? concentration(d.parties) : null, [d]);
  const thisMonth = d?.buckets.find(b => b.key === d.current);
  const dueNow = thisMonth ? thisMonth.amount : 0;
  const chosen = (d?.parties || []).filter(p => sel.has(p.key));
  const chosenSum = chosen.reduce((s, p) => s + p.total, 0), chosenNet = chosen.reduce((s, p) => s + (netOf(p.key)?.net ?? p.total), 0), chosenLate = chosen.reduce((s, p) => s + p.overdue, 0);

  const docUrl = (id: number) => `https://${subdomain}/owner/${isC ? "invoices" : "purchase_invoices"}/view/${id}`;
  const remind = (p: PartyLine) => { const pr = isC ? d?.plan?.current[p.key] : undefined, t = reminderText({ party: p.party, total: p.total, overdue: p.overdue, rows: p.rows });
    return pr ? `${t}\n${promiseLine(pr)}` : t; };
  const wa = (p: PartyLine) => `https://wa.me/?text=${encodeURIComponent(remind(p))}`;
  const pdf = (p: PartyLine) => `/report/statement?kind=${kind}&name=${encodeURIComponent(p.party)}${p.party_id ? `&id=${p.party_id}` : ""}`;
  const report = d ? `/report/collections?kind=${kind}&sel=${view === "due" && pick ? pick : d.current}&invoices=1${pick ? "" : "&all=1"}` : "#";
  const toggle = (k: string) => setSel(s => { const c = new Set(s); if (c.has(k)) c.delete(k); else c.add(k); return c; });
  async function copyAll() {
    try { await navigator.clipboard.writeText(chosen.map(remind).join("\n\n———\n\n")); toast(`نُسخت ${chosen.length} رسالة تذكير.`, "success"); }
    catch { toast("تعذر النسخ", "error"); }
  }
  const seg = (on: boolean) => `rounded-lg px-3 py-1.5 text-xs font-bold transition ${on ? "bg-[var(--card)] text-[var(--navy)] shadow-sm" : "text-[var(--muted)] hover:text-[var(--navy)]"}`;
  const pickLabel = !pick ? "" : view === "week" ? WEEKS.find(w => w[0] === pick)?.[1] || "" : segments.find(s => s.key === pick)?.label || "";
  const weeks = d ? WEEKS.map(([k, l]) => ({ key: k, label: l, amount: d.parties.reduce((s, p) => s + p.rows.filter(r => weekOf(r.due, d.today) === k).reduce((a, r) => a + r.unpaid, 0), 0),
    count: d.parties.filter(p => p.rows.some(r => weekOf(r.due, d.today) === k)).length })) : [];
  const weekMax = Math.max(1, ...weeks.map(w => w.amount));

  if (!d) return <div className="space-y-4"><div className="h-44 animate-pulse rounded-2xl bg-[var(--card)]" /><div className="h-28 animate-pulse rounded-2xl bg-[var(--card)]" /><div className="h-64 animate-pulse rounded-2xl bg-[var(--card)]" /></div>;

  const latePct = d.totals.open ? Math.round(d.totals.overdue / d.totals.open * 100) : 0;
  const ring = isC
    ? { pct: (d.done || 0) + dueNow > 0 ? (d.done || 0) / ((d.done || 0) + dueNow) * 100 : 0, label: "تحصيل هذا الشهر", sub: `حُصّل ${sar(d.done || 0)} · المتبقي ${sar(dueNow)}` }
    : { pct: 100 - latePct, label: "ضمن مواعيد السداد", sub: `${sar(d.totals.open - d.totals.overdue)} لم يحن موعدها بعد` };

  return <div className="space-y-4">
    {/* ── the picture in one glance ── */}
    <section className={`grid grid-cols-2 gap-3.5 ${isC && d.plan ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
      <Kpi label={isC ? "لك لدى العملاء" : "عليك للموردين بعد المقاصة"} value={isC || !net ? d.totals.open : net.totals.net} sub={`${cnt(d.parties.length, isC)} · ${d.parties.reduce((s, p) => s + p.rows.length, 0)} فاتورة مفتوحة`} />
      <Kpi label={isC ? "متأخر" : "متأخر السداد"} value={d.totals.overdue} tone={d.totals.overdue ? "warn" : undefined} sub={d.totals.overdue ? `${latePct}% من الإجمالي` : "لا توجد متأخرات"}
        onClick={d.totals.overdue ? () => { setView("age"); setPick(null); setSort("overdue"); } : undefined} />
      <Kpi label={isC ? "المطلوب تحصيله هذا الشهر" : "المطلوب دفعه هذا الشهر"} value={dueNow} sub={ring.sub} onClick={() => { setView("due"); setPick(d.current); }} />
      {!isC && net && net.totals.offset > 0
        ? <Kpi label="مقاصة لم تُخصم بعد" value={net.totals.offset - net.totals.owes_us} sub={`في دفترة ${n(net.totals.daftra)}${net.totals.owes_us > 0 ? ` · ولك فوق ذلك ${n(net.totals.owes_us)}` : ""}`} />
        : <Kpi label={ring.label} value={null} text={`${Math.round(ring.pct)}%`} sub={isC ? "مما يستحق هذا الشهر" : "من الرصيد لم يحن موعده"} />}
      {isC && d.plan && <Kpi label="التأخير يكلّف شهرياً" value={d.plan.total_cost.monthly} tone={d.plan.total_cost.monthly ? "warn" : undefined}
        sub={`كلّف حتى اليوم ${n(d.plan.total_cost.so_far)} ر.س · بتكلفة أموال ${d.plan.money_pct}% سنوياً`} />}
    </section>

    <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-[16px] font-bold text-[var(--navy)]">أعمار الديون</h3>
        <span className="text-[12.5px] text-[var(--muted)]">اضغط شريحة لتصفية القائمة</span></div>
      <div className="mt-3.5 flex h-3.5 gap-0.5 overflow-hidden rounded-lg bg-[var(--bg)]">{AGE_SEG.map(([k, l, c]) => { const v = d.parties.reduce((s, p) => s + ageAmount(p, k), 0);
        return v > 0 ? <button key={k} type="button" title={`${l}: ${sar(v)}`} aria-label={`${l}: ${sar(v)}`} onClick={() => { setView("age"); setPick(pick === k && view === "age" ? null : k); }} className="h-full transition hover:brightness-110" style={{ flex: v, background: c }} /> : null; })}</div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <button type="button" onClick={() => setPick(null)} aria-pressed={!pick} className={ageBtn(!pick)}><span className="text-[12.5px] text-[var(--muted)]">الكل</span><b className="text-[16px] tabular-nums">{n(d.totals.open)}</b></button>
        {AGE_SEG.map(([k, l, c]) => { const v = d.parties.reduce((s, p) => s + ageAmount(p, k), 0), on = view === "age" && pick === k;
          return <button key={k} type="button" disabled={!v} aria-pressed={on} onClick={() => { setView("age"); setPick(on ? null : k); setOpenRow(null); }} className={`${ageBtn(on)} disabled:opacity-40`}>
            <span className="flex items-center gap-1.5 text-[12.5px] text-[var(--muted)]"><span className="h-2 w-2 rounded-full" style={{ background: c }} />{l}</span><b className="text-[16px] tabular-nums">{v ? n(v) : "—"}</b></button>; })}
      </div>
      {conc && conc.of > conc.parties && <p className="mt-3 text-[12.5px] leading-6 text-[var(--muted)]">{cnt(conc.parties, isC)} من أصل {conc.of} {conc.parties === 1 ? "يحمل" : conc.parties === 2 ? "يحملان" : "يحملون"} <b className="text-[var(--ink)]">{conc.pct}%</b> من المتأخر ({sar(conc.amount)})، و{conc.parties === 1 ? "البدء به" : "البدء بهم"} يحقق أكبر أثر.</p>}
    </section>

    {/* ── suppliers: the payment schedule by week ── */}
    {!isC && <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-[16px] font-bold text-[var(--navy)]">جدول السداد</h3>
        <span className="text-[12.5px] text-[var(--muted)]">اضغط أسبوعاً لعرض ما يستحق فيه · المبالغ من رصيد دفترة قبل المقاصة</span></div>
      <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">{weeks.map(w => { const on = view === "week" && pick === w.key;
        return <button key={w.key} type="button" disabled={!w.amount} aria-pressed={on} onClick={() => { setView("week"); setPick(on ? null : w.key); setOpenRow(null); }}
          className={`flex flex-col items-start gap-1.5 rounded-xl border-[1.5px] px-3.5 py-3 text-right transition disabled:opacity-40 ${on ? "border-[var(--navy)] bg-[var(--sky-light)]" : "border-[var(--border)] bg-[var(--card)] hover:border-[var(--border-strong)]"}`}>
          <span className="text-[12.5px] text-[var(--muted)]">{w.label}{w.count ? ` · ${cnt(w.count, false)}` : ""}</span>
          <b className="text-[18px] tabular-nums text-[var(--ink)]">{w.amount ? n(w.amount) : "—"}</b>
          <span className="block h-1.5 w-full rounded bg-[var(--bg)]"><span className={`block h-1.5 rounded ${w.key === "late" ? "bg-red-700" : "bg-[var(--navy)]"}`} style={{ width: `${w.amount / weekMax * 100}%` }} /></span>
        </button>; })}</div>
    </section>}

    {/* ── suppliers: offsets in the same place ── */}
    {!isC && <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[15px] text-[var(--ink)]">المقاصة</b>
        <span className="text-[11.5px] text-[var(--muted)]">فروق الأسعار التي تسجّلها هنا ويخصمها المورد؛ الخصم الفعلي يُسجَّل في دفترة.</span>
        <span className="mr-auto flex flex-wrap gap-1.5">
          <button type="button" disabled={!off} onClick={() => setForm({ order: "new" })} className="flex items-center gap-1.5 rounded-lg bg-[var(--navy)] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"><Icon name="pen" size={13} />أمر مقاصة جديد</button>
          <button type="button" disabled={!off} onClick={() => setPrices(true)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--navy)]">الأسعار المتفق عليها</button>
          <a href="/report/offsets" target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--navy)]"><Icon name="file" size={13} />تقرير المقاصة</a>
        </span>
      </div>
      {supAlerts.length > 0 && <div className="grid gap-2 sm:grid-cols-2">{supAlerts.slice(0, 6).map((a, i) => <button key={i} type="button" onClick={() => actOn(a)}
        className={`group flex items-start gap-2.5 rounded-2xl border p-3 text-right transition hover:border-[var(--border-strong)] ${a.level === "danger" ? "border-red-200 bg-red-50" : a.level === "warn" ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50"}`}>
        <span className={`mt-0.5 shrink-0 ${a.level === "danger" ? "text-red-700" : a.level === "warn" ? "text-amber-800" : "text-emerald-700"}`}><Icon name={a.kind === "unlinked" ? "warn" : a.kind === "ask" ? "wallet" : a.kind === "owes" ? "repeat" : "clock"} size={17} /></span>
        <span className="min-w-0"><b className={`block text-[13px] ${a.level === "danger" ? "text-red-700" : a.level === "warn" ? "text-amber-900" : "text-emerald-800"}`}>{a.title}</b>
          <span className="mt-0.5 block text-[11.5px] leading-5 text-[var(--ink)]/80">{a.text}</span>
          <span className="mt-1 block text-[10.5px] font-bold text-[var(--sky-deep)] opacity-0 transition group-hover:opacity-100">{a.kind === "unlinked" ? "ربط الأسماء ‹" : "أوامر المقاصة ‹"}</span></span>
      </button>)}</div>}
      {off && !off.rows.length && <div className="rounded-2xl border border-dashed border-[var(--border)] px-4 py-3 text-[12px] text-[var(--muted)]">لا توجد أوامر مقاصة بعد. سجّل أول أمر من «أمر مقاصة جديد» ليُخصم من صافي المورد.</div>}
    </section>}

    {/* ── who to act on first ── */}
    {top.length > 0 && <section>
      <div className="mb-2 flex items-baseline gap-2 px-1"><b className="text-[15px] text-[var(--ink)]">{isC ? "أولويات التحصيل اليوم" : "أولويات السداد"}</b>
        <span className="text-[11.5px] text-[var(--muted)]">مرتّبة بحسب المبلغ المتأخر ومدة تأخره{isC ? " وعادة العميل في السداد" : ""}</span></div>
      <div className="flex snap-x gap-3 overflow-x-auto pb-1">{top.map((t, i) => { const p = d.parties.find(z => z.key === t.key)!;
        return <article key={t.key} className="group relative w-[270px] shrink-0 snap-start overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 transition hover:border-[var(--navy)]">
          <span aria-hidden className="absolute inset-y-0 right-0 w-1.5" style={{ background: severity(p) }} />
          <div className="flex items-start gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--navy)] text-[13px] font-bold text-white">{i + 1}</span>
            <div className="min-w-0"><b className="block truncate text-[14px] text-[var(--ink)]">{t.party}{p.dup && p.party_id ? <span className="mr-1 text-[11px] font-semibold text-[var(--muted)]" dir="ltr">#{p.party_id}</span> : null}</b><span className="text-[19px] font-bold tabular-nums text-red-700">{sar(t.amount)}</span></div>
          </div>
          <p className="mt-2 min-h-[2.75rem] text-[11.5px] leading-[1.375rem] text-[var(--muted)]">{t.reason}</p>
          {(t.cost || t.promise) && <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            {t.promise && <PromiseBadge p={t.promise} />}
            {t.cost && t.cost.so_far > 0 && <span className="text-orange-800">كلّف التأخير {n(t.cost.so_far)} ر.س · يزيد {n(t.cost.monthly)} شهرياً</span>}
          </div>}
          <div className="mt-2 flex gap-1.5">
            {isC && <a href={wa(p)} target="_blank" rel="noreferrer" className="flex flex-1 items-center justify-center gap-1 rounded-full bg-emerald-600 px-3 py-1.5 text-[11.5px] font-bold text-white transition hover:bg-emerald-700"><Icon name="send" size={12} />تذكير واتساب</a>}
            {isC && <button type="button" onClick={() => setPromiseFor(p)} className="flex-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-[11.5px] font-bold text-[var(--navy)] transition hover:bg-[var(--sky-light)]">سجّل وعداً</button>}
            <button type="button" onClick={() => open(kind, p.party, p.party_id)} className="flex-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-[11.5px] font-bold text-[var(--navy)] transition hover:bg-[var(--sky-light)]">كشف الحساب</button>
          </div>
        </article>; })}</div>
    </section>}

    {isC && d.plan && <ImpactCard plan={d.plan} />}
    {isC && d.plan && <PromisesSection plan={d.plan} reload={() => void load()} />}
    {promiseFor && <PromiseForm party={{ key: promiseFor.key, party: promiseFor.party, party_id: promiseFor.party_id, amount: promiseFor.overdue || promiseFor.total, today: d.today }}
      onClose={() => setPromiseFor(null)} onSaved={() => void load()} />}

    {/* ── one filter: by due month or by age ── */}
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-[10px] bg-[var(--bg)] p-[3px] ring-1 ring-[var(--border)]">
          <button type="button" onClick={() => { setView("due"); setPick(null); }} className={seg(view === "due")}>حسب موعد الاستحقاق</button>
          <button type="button" onClick={() => { setView("age"); setPick(null); }} className={seg(view === "age")}>حسب عمر الدين</button>
        </div>
        <span className="text-[11.5px] text-[var(--muted)]">{view === "due" ? "المتأخر محسوب على الشهر الحالي · اضغط على أي شهر لتصفية القائمة" : "المدة منذ تاريخ الاستحقاق · اضغط على أي فئة لتصفية القائمة"}</span>
        {pick && <button type="button" onClick={() => setPick(null)} className="mr-auto rounded-full bg-[var(--navy)] px-3 py-1 text-[11.5px] font-bold text-white">{pickLabel} ✕</button>}
      </div>
      <div className={`grid gap-2 ${view !== "age" ? "grid-cols-4 sm:grid-cols-7" : "grid-cols-2 sm:grid-cols-5"}`}>{segments.map(s => { const on = pick === s.key;
        return <button key={s.key} type="button" disabled={!s.amount} aria-pressed={on} onClick={() => { setPick(on ? null : s.key); setOpenRow(null); }}
          className={`flex flex-col items-stretch rounded-2xl border p-2 text-center transition disabled:opacity-40 ${on ? "border-[var(--navy)] bg-[var(--sky-light)] ring-2 ring-[var(--navy)]/15" : pick ? "border-[var(--border)] opacity-60 hover:opacity-100" : "border-[var(--border)] hover:-translate-y-0.5 hover:border-[var(--sky-border)]"}`}>
          <span className="flex h-16 items-end justify-center"><span className="flex w-8 flex-col justify-end overflow-hidden rounded-t-lg transition-all duration-700" style={{ height: `${Math.max(5, s.amount / max * 100)}%`, background: s.color }}>
            {s.late > 0 && <span className="w-full bg-red-700" style={{ height: `${s.late / s.amount * 100}%` }} />}</span></span>
          <span className="mt-1.5 text-[11.5px] font-bold text-[var(--ink)]">{s.label}</span>
          <span className="text-[12px] font-bold tabular-nums text-[var(--ink)]">{s.amount ? n(s.amount) : "—"}</span>
          {s.late > 0 && <span className="text-[10px] font-bold tabular-nums text-red-700">منه {n(s.late)} متأخر</span>}
          <span className="text-[10px] text-[var(--muted)]">{s.count ? cnt(s.count, isC) : ""}</span>
        </button>; })}</div>
    </section>

    {/* ── the one list ── */}
    <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)]">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-3 sm:px-5">
        <b className="text-[15px]">{whoPl}{pick ? ` — ${pickLabel}` : ""} <span className="font-semibold text-[var(--muted)]">({rows.length})</span></b>
        <div className="relative"><input value={q} onChange={e => setQ(e.target.value)} placeholder={`ابحث باسم ${isC ? "العميل" : "المورد"}…`} className="w-44 rounded-full border border-[var(--border)] bg-[var(--bg)] py-1.5 pl-3 pr-8 text-xs sm:w-56" />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"><Icon name="search" size={13} /></span></div>
        <span className="mr-auto flex flex-wrap items-center gap-2">
          <span className="flex gap-1 rounded-[10px] bg-[var(--bg)] p-[3px] ring-1 ring-[var(--border)]">{([["amount", pick ? "مبلغ الفئة" : "الرصيد"], ["overdue", "المتأخر"], ["oldest", "الأقدم"]] as const).map(([k, l]) => <button key={k} type="button" onClick={() => setSort(k)} className={seg(sort === k)}>{l}</button>)}</span>
          <a href={report} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-lg bg-[var(--navy)] px-3 py-1.5 text-xs font-semibold text-white"><Icon name="file" size={13} />PDF</a>
          <a href={x(isC ? "ar" : "ap")} className="rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--navy)]">Excel</a>
        </span>
      </div>
      {!rows.length ? <div className="p-10 text-center text-sm text-[var(--muted)]">{q ? "لا توجد نتائج مطابقة للبحث." : `لا توجد مبالغ ${pick ? "في هذه الفئة" : "مستحقة"}.`}</div>
        : <div className="divide-y divide-[var(--border)]">{rows.map(({ p, amount }) => { const on = openRow === p.key, h = d.habits[p.key], checked = sel.has(p.key), nl = netOf(p.key);
          return <div key={p.key} className={`relative transition ${checked ? "bg-[var(--sky-light)]" : ""}`}>
            <span aria-hidden className="absolute inset-y-0 right-0 w-1" style={{ background: severity(p) }} />
            <div className="flex items-center gap-2 pr-3 sm:pr-4">
              <input type="checkbox" checked={checked} onChange={() => toggle(p.key)} aria-label={`تحديد ${p.party}`} className="h-4 w-4 shrink-0" />
              <button type="button" onClick={() => setOpenRow(on ? null : p.key)} aria-expanded={on} className="grid min-w-0 flex-1 grid-cols-2 items-center gap-x-3 gap-y-1.5 py-3 pl-4 text-right transition hover:bg-[var(--sky-light)] sm:pl-5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_110px_110px]">
                <span className="col-span-2 flex min-w-0 items-center gap-2.5 md:col-span-1">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[13px] font-bold text-white" style={{ background: severity(p) }}>{p.party.trim().charAt(0)}</span>
                  <span className="min-w-0"><b className="flex items-center gap-1.5 truncate text-[14px] text-[var(--ink)]"><span className="truncate">{p.party}</span>{p.dup && p.party_id && <span className="text-[11px] font-semibold text-[var(--muted)]" dir="ltr">#{p.party_id}</span>}
                    {h && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${HABIT_CLS[h.label] || HABIT_CLS["جديد"]}`}>{h.label}</span>}</b>
                    <span className="block truncate text-[11px] text-[var(--muted)]">{p.overdue > 0 ? `أقدم تأخير ${p.oldest} يوماً` : p.next_due ? `أول استحقاق ${p.next_due}` : ""} · {p.rows.length} فاتورة{h?.avg_days != null ? ` · يسدّد خلال ${h.avg_days} يوماً في المتوسط` : ""}</span>
                    {nl && nl.offset > 0 && <span className="mt-0.5 flex flex-wrap gap-1"><span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">مقاصة {sar(nl.offset)}</span>
                      {nl.collected > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">حصّل {sar(nl.collected)} — اطلب خصمها</span>}</span>}</span>
                </span>
                <span className="col-span-2 md:col-span-1"><span className="flex h-2 overflow-hidden rounded-full bg-[var(--bg)]">{AGE_SEG.map(([k, l, c]) => { const v = ageAmount(p, k); return v > 0 ? <span key={k} title={`${l}: ${sar(v)}`} className="h-full transition-all duration-500" style={{ width: `${v / p.total * 100}%`, background: c }} /> : null; })}</span>
                  <span className="mt-1 block text-[10.5px] text-[var(--muted)]">{p.overdue > 0 ? <><b className="text-red-700">{sar(p.overdue)}</b> متأخر من {sar(p.total)}</> : "جميعها ضمن موعدها"}</span></span>
                <span className="text-left">{pick ? <><span className="block text-[10px] text-[var(--muted)]">{pickLabel}</span><b className="text-[15px] tabular-nums text-[var(--navy)]">{sar(amount)}</b></> : <><span className="block text-[10px] text-[var(--muted)]">المتأخر</span><span className={`tabular-nums ${p.overdue ? "font-bold text-red-700" : "text-[var(--muted)]"}`}>{p.overdue ? sar(p.overdue) : "—"}</span></>}</span>
                {nl && nl.offset > 0
                  ? <span className="text-left"><span className="block text-[10px] text-[var(--muted)]">الصافي بعد المقاصة</span><b className={`text-[15px] tabular-nums ${nl.net < 0 ? "text-emerald-700" : "text-[var(--ink)]"}`}>{nl.net < 0 ? `لك ${sar(-nl.net)}` : sar(nl.net)}</b>
                    <span className="block text-[10px] tabular-nums text-[var(--muted)]">في دفترة {sar(p.total)}</span></span>
                  : <span className="text-left"><span className="block text-[10px] text-[var(--muted)]">الرصيد</span><b className="text-[15px] tabular-nums text-[var(--ink)]">{sar(p.total)}</b></span>}
              </button>
            </div>
            {on && <div className="bg-[var(--bg)] px-4 pb-3 pt-2 sm:px-5">
              <div className="mb-2 flex flex-wrap gap-1.5">
                <button type="button" onClick={() => open(kind, p.party, p.party_id)} className="rounded-lg bg-[var(--navy)] px-3 py-1.5 text-xs font-semibold text-white">كشف الحساب</button>
                <a href={pdf(p)} target="_blank" rel="noreferrer" className="rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--navy)]">كشف PDF</a>
                {isC && <a href={wa(p)} target="_blank" rel="noreferrer" className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">تذكير واتساب</a>}
                {!isC && nl && nl.orders > 0 && <button type="button" onClick={() => setDrill({ key: p.key, name: p.party, client: null })} className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">أوامر المقاصة ({nl.orders})</button>}
                {!isC && nl && nl.offset > 0 && <a href={letterHref(p.party_id, p.party)} target="_blank" rel="noreferrer" className="rounded-full border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800">تقرير المقاصة للمورد</a>}
                {!isC && off && <button type="button" onClick={() => setForm({ order: "new", preset: { id: p.party_id, name: p.party } })} className="rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--navy)]">+ أمر مقاصة</button>}
                {p.party_id && <a href={`https://${subdomain}/owner/${isC ? "clients" : "suppliers"}/view/${p.party_id}`} target="_blank" rel="noreferrer" className="rounded-lg border border-[var(--border-strong)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--navy)]">فتح في دفترة</a>}
              </div>
              <div className="divide-y divide-[var(--border)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)]">{p.rows.map(r => <div key={r.id} className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-[12.5px] transition ${pick && !inPick(r) ? "opacity-40" : ""}`}>
                <a href={docUrl(r.id)} target="_blank" rel="noreferrer" className="w-16 font-bold text-[var(--navy)] hover:underline" dir="ltr">{r.no}</a>
                <span className="text-[var(--muted)]">فاتورة {r.date}</span><span className="text-[var(--muted)]">استحقاق {r.due}</span>
                <b className="mr-auto tabular-nums">{sar(r.unpaid)}</b><span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${ROW_CLS[r.status]}`}>{rowLabel(r)}</span>
              </div>)}</div>
            </div>}
          </div>; })}</div>}
      {rows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-[var(--border)] bg-[var(--sky-light)] px-4 py-3 text-[13px] font-bold sm:px-5">
        <span>الإجمالي ({cnt(rows.length, isC)})</span>
        <span className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">{pick && <span className="text-[var(--navy)]">{pickLabel}: {sar(rows.reduce((s, r) => s + r.amount, 0))}</span>}
          <span className="text-red-700">متأخر: {sar(rows.reduce((s, r) => s + r.p.overdue, 0))}</span><span>الرصيد: {sar(rows.reduce((s, r) => s + r.p.total, 0))}</span>
          {net && net.totals.offset > 0 && <span className="text-emerald-700">الصافي بعد المقاصة: {sar(rows.reduce((s, r) => s + Math.max(0, netOf(r.p.key)?.net ?? r.p.total), 0))}</span>}</span>
      </div>}
    </section>

    {/* ── analysis, out of the way ── */}
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)]">
      <button type="button" onClick={() => setAnalysis(a => !a)} aria-expanded={analysis} className="flex w-full items-center justify-between px-4 py-3 text-right sm:px-5">
        <span><b className="text-[15px]">{isC ? "تحليل العملاء في الفترة" : "المشتريات حسب المورد في الفترة"}</b><span className="mr-2 text-[11.5px] text-[var(--muted)]">{isC ? "أكبر العملاء مبيعاً" : "حسب الفترة المختارة أعلى الصفحة"}</span></span>
        <span className="text-[var(--muted)]">{analysis ? "▲" : "▼"}</span></button>
      {analysis && <div className="border-t border-[var(--border)] p-4 sm:p-5">
        {isC ? <>
          <Bars rows={fin.salesByClient.slice(0, 10).map(c => ({ label: c.name, value: c.net, sub: `${c.share}% من مبيعاتك · ${c.n} فاتورة · آخر فاتورة ${c.last}` }))}
            color={C.blue} onPick={name => open("client", name)} />
          <p className="mt-2 text-[11px] text-[var(--muted)]">ربح كل عميل بعد العينات والحوافز والعمولة وتكلفة الأموال في «الأرباح» ← «من أين يأتي الربح الحقيقي؟».</p>
        </> : <Bars rows={fin.purchasesBySupplier.slice(0, 10).map(s => ({ label: s.name, value: s.net, sub: `${s.n} فاتورة · ${s.unpaid ? `مستحق عليك ${sar(s.unpaid)}` : "مسدد"}` }))} color={C.teal} onPick={name => open("supplier", name)} />}
      </div>}
    </section>
    <div className="text-[11px] text-[var(--muted)]">الأرقام من الفواتير المسجّلة في دفترة · تاريخ الاستحقاق = تاريخ الفاتورة + مدة السداد · المبالغ شاملة الضريبة{isC ? "" : " · لا تُستورد دفعات الموردين من دفترة"}.</div>

    {/* ── what the ticked rows add up to ── */}
    {chosen.length > 0 && <div className="sticky bottom-24 z-30 mx-auto flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-[var(--navy)] px-4 py-3 text-[13px] text-white shadow-2xl lg:bottom-4">
      <b>المحدد: {cnt(chosen.length, isC)}</b><span className="tabular-nums">الرصيد <b>{sar(chosenSum)}</b></span>
      {!isC && Math.abs(chosenNet - chosenSum) >= 1 && <span className="tabular-nums">تدفع فعلياً بعد المقاصة <b className="text-emerald-300">{sar(Math.max(0, chosenNet))}</b></span>}{chosenLate > 0 && <span className="tabular-nums">منه متأخر <b>{sar(chosenLate)}</b></span>}
      {isC && dueNow > 0 && <span className="text-white/75">= {Math.round(chosenSum / Math.max(1, d.totals.open) * 100)}% من إجمالي المستحق</span>}
      <span className="mr-auto flex gap-2">
        {isC && <button type="button" onClick={() => void copyAll()} className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-[var(--navy)]">نسخ رسائل التذكير</button>}
        <button type="button" onClick={() => setSel(new Set())} className="rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold">إلغاء التحديد</button>
      </span>
    </div>}

    {off && drill && <Drill d={off} supplier={drill.name} pick={drillPick} client={drill.client}
      onPick={c => setDrill({ ...drill, client: c })} onBack={() => { if (form) return; if (drill.client) setDrill({ ...drill, client: null }); else setDrill(null); }} onClose={() => setDrill(null)}
      report={letterHref(netOf(drill.key)?.supplier_id ?? null, drill.name)} move={offs.move} del={id => void offs.del(id)} edit={o => setForm({ order: o })} openSup={() => open("supplier", drill.name)} toast={toast} />}
    {/* after the drill-down so the edit form opens on top of it */}
    {off && form && <OrderForm order={form.order} d={off} preset={form.preset} onClose={() => setForm(null)} reload={reloadOff} toast={toast} />}
    {off && prices && <Sheet title="الأسعار المتفق عليها" onClose={() => setPrices(false)}><Prices d={off} reload={reloadOff} toast={toast} /></Sheet>}
    {off && linking && <Sheet title="ربط أسماء المقاصة بموردي دفترة" onClose={() => setLinking(false)}><LinkNames off={off} reload={reloadOff} toast={toast} /></Sheet>}
  </div>;
}

/** A bottom sheet on phones, a centred panel on wider screens. */
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; document.addEventListener("keydown", h); return () => document.removeEventListener("keydown", h); }, [onClose]);
  return <div dir="rtl" className="fixed inset-0 z-[90] flex items-end justify-center bg-[#09233d]/40 sm:items-center sm:p-4" onClick={onClose}>
    <div onClick={e => e.stopPropagation()} className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-[var(--bg)] sm:rounded-3xl">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--card)] px-5 py-3"><b className="text-[15px]">{title}</b>
        <button type="button" onClick={onClose} aria-label="إغلاق" className="grid h-8 w-8 place-items-center rounded-full text-lg hover:bg-[var(--sky-light)]">✕</button></div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </div>
  </div>;
}

/** Names typed on old offset orders that match no Daftra supplier: each is tied to one once. */
function LinkNames({ off, reload, toast }: { off: NonNullable<ReturnType<typeof useOffsets>["d"]>; reload: () => Promise<void>; toast: (m: string, t?: "success" | "error") => void }) {
  const [pick, setPick] = useState<Record<string, string>>({});
  const label = (c: { id: number; name: string }) => `${c.name} #${c.id}`;
  async function link(name: string) {
    const c = off.supplier_choices.find(x => label(x) === pick[name]);
    if (!c) { toast("اختر المورد من القائمة", "error"); return; }
    const r = await sendJson("/api/admin/finance/offsets/link", { supplier: name, supplier_id: c.id });
    const j = await r.json().catch(() => null);
    if (!r.ok) { toast(j?.error || "تعذر الربط", "error"); return; }
    toast(`رُبط «${name}» بـ«${c.name}»`, "success"); await reload();
  }
  if (!off.unlinked.length) return <div className="p-6 text-center text-sm text-[var(--muted)]">كل أوامر المقاصة مربوطة بموردي دفترة.</div>;
  return <div className="space-y-2">
    <p className="text-[12px] leading-6 text-[var(--muted)]">هذه أسماء كُتبت على أوامر مقاصة قديمة ولا تطابق مورداً في دفترة. اختر لكل اسم مورده، فتُخصم مقاصته من رصيده الصحيح.</p>
    <datalist id="link-sup">{off.supplier_choices.map(c => <option key={c.id} value={label(c)}>{c.invoices} فاتورة · آخرها {c.last}</option>)}</datalist>
    {off.unlinked.map(name => <div key={name} className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3">
      <b className="min-w-0 flex-1 text-[14px]">{name}</b>
      <input list="link-sup" value={pick[name] || ""} onChange={e => setPick(x => ({ ...x, [name]: e.target.value }))} placeholder="ابحث عن المورد في دفترة" className="w-64 rounded-xl border border-[var(--border)] px-3 py-1.5 text-sm" />
      <button type="button" onClick={() => void link(name)} className="rounded-lg bg-[var(--navy)] px-4 py-1.5 text-xs font-semibold text-white">ربط</button>
    </div>)}
  </div>;
}
