"use client";
import { send, sendJson } from "@/lib/send-json";
import { LoadFailed, useLoad } from "@/components/useLoad";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { tabLabel } from "@/lib/nav";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import type { FinData } from "./types";
import { monthEnd as lastDay, quarters } from "@/lib/fmt";
import { ExcelBtn, sar } from "./kit";
import { Summary } from "./summary";
import { FinTree } from "./FinTree";
import { Status } from "./Status";
import { StatementDrawer, type PartyKind } from "./parties";
import { Receivables } from "./receivables";
import { Vat } from "./books";
import { Products } from "./products";
import { ProfitCash } from "./profit";
import { Expenses } from "./expenses";
import { AuditTab } from "./audit";
import { StatementsTab } from "./statements";
import { SamplesTab } from "./samples";
import { DealsTab } from "./deals";
import { CommissionsTab } from "./commissions";
import { FxAlert } from "./fx";
import { PayrollTab } from "./payroll";

export type AccData = FinData;
/** Old tab names ("ar", "ap", "pricing") still work so restored links keep opening the right place. */
export type Tab = "summary" | "status" | "collections" | "clients" | "suppliers" | "offsets" | "expenses" | "pnl" | "statements" | "vat" | "cash" | "samples" | "deals" | "commissions" | "payroll" | "products" | "audit" | "ar" | "ap" | "pricing" | "advisor" | "sales";
export type Open = (kind: PartyKind, name: string, id?: number | null) => void;
const ALIAS: Partial<Record<Tab, Tab>> = { collections: "clients", offsets: "suppliers", cash: "pnl", ar: "clients", ap: "suppliers", pricing: "products", advisor: "summary", sales: "clients" };
const TABS: Array<[Tab, string, string]> = [["status", "Status", "coverage"], ["summary", "الملخص", "dashboard"], ["clients", "العملاء والتحصيل", "doctors"], ["suppliers", "الموردون", "send"], ["expenses", "المصروفات", "wallet"],
  ["pnl", "الأرباح والسيولة", "reports"], ["statements", "القوائم المالية", "file"], ["payroll", "الرواتب", "reps"], ["vat", "الضريبة", "file"], ["samples", "العينات والدعاية", "samples"], ["deals", "اتفاقيات العيادات", "signature"], ["commissions", "العمولات", "coverage"], ["products", "المنتجات والأسعار", "products"], ["audit", "مراجعة الحسابات", "check"]];
const EXCEL: Partial<Record<Tab, string>> = { summary: "summary", clients: "ar", suppliers: "ap", expenses: "pnl", pnl: "pnl", vat: "summary", products: "pricing" };
const SUB: Partial<Record<Tab, string>> = { summary: "أين أموالك اليوم، وهل الشهر على المسار، وما الذي ينتظرك", clients: "مستحقاتك لدى العملاء: ما يحين موعده، وما تأخر، ومن تبدأ به", suppliers: "ما عليك للموردين كما في دفترة، والمقاصة المفتوحة للعلم — ومتابعة أوامر المقاصة حتى تُخصم", offsets: "فروق الأسعار التي يخصمها الموردون — متابعة كل طلب حتى المقاصة", expenses: "أين تذهب أموال الشركة — من قيود المصروفات في دفترة",
  pnl: "أين تربح وأين تخسر، ورصيد البنك، والسيولة المتوقعة — من دفترة", payroll: "قسيمة راتب لكل موظف: الراتب، وما يُضاف له، وما يُخصم منه، والمبالغ المستردة", statements: "قائمة الدخل والمركز المالي والتدفقات النقدية وميزان المراجعة — من دفتر الأستاذ في دفترة", vat: "ضريبة القيمة المضافة شهراً بشهر", cash: "التدفقات النقدية الداخلة والخارجة خلال الأسابيع الـ 13 القادمة",
  samples: "متابعة عينات المندوبين ومصروفات الدعاية", commissions: "عمولات المناديب بشرائح الإنجاز: الهدف من «الميدان» والمبيعات من دفترة", deals: "الحوافز المقدَّمة للعيادات والتزامها الشرائي شهراً بشهر من فواتيرها في دفترة", products: "الأسعار والتكلفة والمخزون", audit: "فحوصات تلقائية على قيود دفترة" };
const NO_RANGE: Partial<Record<Tab, boolean>> = { summary: true, collections: true, clients: true, suppliers: true, offsets: true, cash: true, samples: true, deals: true, commissions: true, payroll: true };

const tz = "Asia/Riyadh";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
const back = (months: number) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - months); return `${new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d).slice(0, 7)}-01`; };
const PRESETS: Array<[string, () => [string, string]]> = [["هذا الشهر", () => [`${today().slice(0, 7)}-01`, today()]], ["الشهر الماضي", () => [back(1), lastDay(back(1).slice(0, 7))]],
  ["آخر 3 أشهر", () => [back(2), today()]], ["هذه السنة", () => [`${today().slice(0, 4)}-01-01`, today()]], ["آخر 12 شهراً", () => [back(11), today()]]];
const ago = (iso: string | null) => { if (!iso) return "—"; const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? "الآن" : m < 60 ? `منذ ${m} دقيقة` : m < 1440 ? `منذ ${Math.round(m / 60)} ساعة` : `منذ ${Math.round(m / 1440)} يوم`; };

export default function AccountsHub({ subdomain }: { subdomain: string }) {
  const toast = useToast();
  const router = useRouter(), sp = useSearchParams();
  const q = sp.get("tab") as Tab | null;
  const tab: Tab = q && TABS.some(x => x[0] === (ALIAS[q] || q)) ? (ALIAS[q] || q) : "status";
  const [preset, setPreset] = useState(0);
  const [range, setRange] = useState<[string, string]>(PRESETS[0][1]());
  const { d, err, loading, load } = useLoad<AccData>(`/api/admin/finance?from=${range[0]}&to=${range[1]}`, true);
  const [syncing, setSyncing] = useState(false);
  const [party, setParty] = useState<{ kind: PartyKind; name: string; id?: number | null } | null>(null);
  const [editStart, setEditStart] = useState<string | null>(null);

  useEffect(() => { if (!d?.sync?.running) return; const t = setTimeout(() => void load(), 6000); return () => clearTimeout(t); }, [d, load]);
  // the menu (sidebar / bottom bar) and in-page links both move between sections through ?tab=
  const go = useCallback((t: Tab) => { const x = ALIAS[t] || t; router.push(x === "status" ? "/" : `/?tab=${x}`, { scroll: false }); window.scrollTo({ top: 0, behavior: "smooth" }); }, [router]);
  const open: Open = (kind, name, id) => setParty({ kind, name, id });
  const pickMonth = (m: string) => { setPreset(-1); setRange([`${m}-01`, lastDay(m)]); };

  async function sync() {
    setSyncing(true);
    const r = await send("/api/admin/daftra/sync", { method: "POST" }); const j = await r.json().catch(() => null); setSyncing(false);
    if (!r.ok) toast(j?.error || "تعذرت المزامنة", "error"); else { toast("تم تحديث البيانات من دفترة", "success"); await load(); }
  }
  async function saveStart(v: string | null) {
    const r = await sendJson("/api/admin/finance/settings", { books_start: v });
    const j = await r.json().catch(() => null);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast(v ? `أصبحت الحسابات تبدأ من ${v}` : "أصبحت الحسابات تبدأ من أول فاتورة", "success"); setEditStart(null); await load();
  }
  const x = (section: string) => `/api/admin/finance/export?from=${range[0]}&to=${range[1]}&section=${section}`;

  // a screen to show, with its own title, figures and refresh
  if (tab === "status") return <Status />;

  return <div className="space-y-4 pb-20">
    {/* header */}
    <div className="flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-1"><h1 className="text-2xl font-bold text-[var(--navy)]">{tabLabel(tab)}</h1>
        <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">{SUB[tab] || ""}</p></div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        <Search open={open} subdomain={subdomain} />
        <button type="button" disabled={syncing} onClick={() => void sync()} className="flex items-center gap-1.5 rounded-full bg-[var(--navy)] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-60"><span className={syncing ? "animate-spin" : ""}><Icon name="repeat" size={14} /></span>{syncing ? "جارٍ التحديث…" : "حدّث من دفترة"}</button>
      </div>
    </div>

    {/* confidence strip */}
    {d && <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-2xl bg-[var(--sky-light)] px-4 py-2.5 text-[12px] font-semibold text-[var(--muted)]">
      <span className="flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${d.sync?.running ? "animate-pulse bg-amber-500" : d.sync?.ok === false ? "bg-red-500" : "bg-emerald-500"}`} />
        {d.sync?.running ? "جارٍ التحديث من دفترة…" : `آخر مزامنة ${ago(d.sync?.finished_at)}`}</span>
      <span title="نسبة المبيعات المعروفة تكلفتها من فواتير الشراء — كلما قلّت، قلّت دقة الربح المحسوب">تكلفة <b className={d.kpi.cost_coverage < 90 ? "text-amber-700" : "text-[var(--ink)]"}>{Math.round(d.kpi.cost_coverage)}%</b> من المبيعات معروفة</span>
      {d.docs && <span>{d.docs.total} فاتورة بيع في البرنامج</span>}
      {d.docs?.returns && (d.docs.returns.docs > 0 || d.docs.returns.refunded > 0) && <span title="مستندات المرتجع (إشعارات الدائن وإيصالات الاسترداد) المجلوبة من دفترة ببنودها. إن وُجدت فواتير مستردة دون مستندات مرتجع، تُحسب مرتجعاتها بنسبة المبلغ المسترد."
        className={d.docs.returns.docs === 0 ? "text-amber-700" : ""}>{d.docs.returns.docs ? `${d.docs.returns.docs} مستند مرتجع (${d.docs.returns.lines} بند)` : `${d.docs.returns.refunded} فاتورة مستردة دون مستند مرتجع مفصّل`}</span>}
      {editStart === null
        ? <button type="button" onClick={() => setEditStart(d.books_start || "")} className="font-bold text-[var(--navy)] hover:underline">الحسابات {d.books_start ? `من ${d.books_start}` : "من أول فاتورة"} · غيّر</button>
        : <span className="flex flex-wrap items-center gap-1.5"><span>الحسابات من</span>
          <input type="date" value={editStart} onChange={e => setEditStart(e.target.value)} className="rounded-lg border border-[var(--border)] px-2 py-1 text-xs" />
          <button type="button" onClick={() => void saveStart(editStart || null)} className="rounded-lg bg-[var(--navy)] px-2.5 py-1 text-xs font-bold text-white">حفظ</button>
          <button type="button" onClick={() => void saveStart(null)} className="rounded-lg px-2 py-1 text-xs font-bold text-[var(--navy)]">من أول فاتورة</button>
          <button type="button" onClick={() => setEditStart(null)} className="rounded-lg px-2 py-1 text-xs">إلغاء</button></span>}
    </div>}
    {d?.docs && d.docs.before_start > 0 && tab !== "clients" && tab !== "suppliers" && <div className="rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-900 ring-1 ring-amber-200">
      {d.docs.before_start} من {d.docs.total} فاتورة بيع تاريخها قبل بداية الحسابات ({d.books_start}) لذا فهي غير محتسبة في الربح والمصروفات{d.docs.in_period === 0 ? " — ولا توجد أي فاتورة في الفترة المختارة" : ""}.
      <button type="button" onClick={() => setEditStart(d.books_start || "")} className="mr-1 underline">غيّر بداية الحسابات</button></div>}
    {d?.fx && d.fx.missing.length > 0 && <FxAlert fx={d.fx} reload={() => void load()} />}
    {d?.sync?.ok === false && tab !== "summary" && <div className="rounded-xl bg-red-50 p-3 text-xs text-red-800 ring-1 ring-red-200">فشل آخر تحديث من دفترة: {d.sync.message}</div>}
    {d?.sync && d.sync.ok !== false && (d.sync.skipped || 0) > 0 && <div className="rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-900 ring-1 ring-amber-200">
      تعذّرت قراءة {d.sync.skipped} مستند من دفترة في آخر مزامنة، فبقيت نسخته السابقة كما هي (والمستند الجديد منها لم يُضف بعد)؛ قد تكون الأرقام ناقصة إلى أن تنجح قراءته. تُعاد المحاولة تلقائياً في المزامنة التالية.</div>}

    {/* period */}
    {!NO_RANGE[tab] && <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap gap-1 rounded-[10px] bg-[var(--bg)] p-[3px] ring-1 ring-[var(--border)]">{PRESETS.map(([l, f], i) => <button key={l} type="button" onClick={() => { setPreset(i); setRange(f()); }} className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${preset === i ? "bg-[var(--card)] text-[var(--navy)] shadow-sm" : "text-[var(--muted)] hover:text-[var(--navy)]"}`}>{l}</button>)}</div>
      <div className="flex items-center gap-1 text-xs"><input type="date" value={range[0]} max={range[1]} onChange={e => { setPreset(-1); setRange([e.target.value, range[1]]); }} className="rounded-lg border border-[var(--border)] px-2 py-1.5" /><span className="text-[var(--muted)]">←</span><input type="date" value={range[1]} min={range[0]} onChange={e => { setPreset(-1); setRange([range[0], e.target.value]); }} className="rounded-lg border border-[var(--border)] px-2 py-1.5" /></div>
      {tab === "vat" && <div className="flex flex-wrap gap-1.5" aria-label="أرباع السنة">{quarters(today()).map(qq => { const on = range[0] === qq.from && range[1] === qq.to;
        return <button key={qq.from} type="button" aria-pressed={on} onClick={() => { setPreset(-1); setRange([qq.from, qq.to]); }}
          className={`rounded-[10px] border px-3 py-1.5 text-xs font-semibold transition ${on ? "border-[var(--navy)] bg-[var(--sky-soft)] text-[var(--navy)]" : "border-[var(--border-strong)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--navy)]"}`}>{qq.label}</button>; })}</div>}
      {EXCEL[tab] && <span className="mr-auto"><ExcelBtn href={x(EXCEL[tab]!)} /></span>}
    </div>}

    {/* salary slips are the app's own records: they show even when the Daftra figures have not loaded */}
    {tab === "payroll" ? <div key="payroll" className="fx-tab"><PayrollTab /></div> : err ? <LoadFailed error={err} retry={() => void load()} /> : !d ? <div className="grid gap-3 sm:grid-cols-4">{[0, 1, 2, 3].map(i => <div key={i} className="h-28 animate-pulse rounded-2xl bg-[var(--card)]" />)}</div>
      : <div key={tab} className={`fx-tab transition-opacity ${loading ? "opacity-50" : ""}`}>
        {tab === "summary" && <div className="space-y-8"><FinTree go={go} open={open} stamp={d.sync?.finished_at || ""} /><Summary go={go} open={open} pickMonth={pickMonth} stamp={d.sync?.finished_at || ""} excel={x("summary")} /></div>}
        {tab === "clients" && <Receivables d={d} kind="client" subdomain={subdomain} open={open} x={x} />}
        {tab === "suppliers" && <Receivables d={d} kind="supplier" subdomain={subdomain} open={open} x={x} />}
        {tab === "expenses" && <Expenses d={d} range={range} reload={load} pickMonth={pickMonth} subdomain={subdomain} />}
        {tab === "pnl" && <ProfitCash d={d} pickMonth={pickMonth} go={go} focusCash={q === "cash"} />}
        {tab === "vat" && <Vat d={d} range={range} today={today()} />}
        {tab === "samples" && <SamplesTab />}
        {tab === "deals" && <DealsTab />}
        {tab === "commissions" && <CommissionsTab />}
        {tab === "products" && <Products d={d} reload={load} subdomain={subdomain} x={x} go={go} />}
        {tab === "statements" && <StatementsTab range={range} />}
        {tab === "audit" && <AuditTab range={range} subdomain={subdomain} go={go} />}
      </div>}

    {party && <StatementDrawer kind={party.kind} name={party.name} id={party.id} subdomain={subdomain} onClose={() => setParty(null)} />}
  </div>;
}

type Hit = { name: string; n: number; unpaid: number | null; last: string };
type InvHit = { kind: "sale" | "purchase"; id: number; no: string; date: string; party: string; total: number; unpaid: number };
/** One box for customers, suppliers and invoice numbers (all time, not just the chosen period). */
function Search({ open, subdomain }: { open: Open; subdomain: string }) {
  const [q, setQ] = useState(""); const [res, setRes] = useState<{ clients: Hit[]; suppliers: Hit[]; invoices: InvHit[] } | null>(null); const [show, setShow] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => { fetch(`/api/admin/finance/search?q=${encodeURIComponent(q.trim())}`, { signal: ctl.signal }).then(r => r.ok ? r.json() : null).then(j => j && setRes(j)).catch(() => {}); }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);
  useEffect(() => { const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setShow(false); }; document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h); }, []);
  const pick = (k: PartyKind, n: string) => { setShow(false); setQ(""); open(k, n); };
  const url = (i: InvHit) => `https://${subdomain}/owner/${i.kind === "sale" ? "invoices" : "purchase_invoices"}/view/${i.id}`;
  const empty = res && !res.clients.length && !res.suppliers.length && !res.invoices.length;
  return <div ref={box} className="relative min-w-0 flex-1 sm:w-80 sm:flex-none">
    <input value={q} onChange={e => { setQ(e.target.value); setShow(true); }} onFocus={() => setShow(true)} onKeyDown={e => { if (e.key === "Escape") setShow(false); }}
      placeholder="ابحث عن عميل، مورد، أو رقم فاتورة" aria-label="بحث في الحسابات" className="w-full rounded-full border border-[var(--border)] bg-[var(--card)] px-4 py-2 text-sm" />
    {show && res && <div className="absolute inset-x-0 top-full z-40 mt-1.5 max-h-96 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--card)] p-2 shadow-xl">
      {empty && <div className="p-3 text-center text-xs text-[var(--muted)]">لا توجد نتائج</div>}
      {([["client", "العملاء", res.clients], ["supplier", "الموردون", res.suppliers]] as const).map(([k, l, rows]) => rows.length > 0 && <div key={k} className="mb-1">
        <div className="px-2 py-1 text-[11px] font-bold text-[var(--muted)]">{l}</div>
        {rows.map(r => <button key={r.name} type="button" onClick={() => pick(k, r.name)} className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-2 text-right text-sm hover:bg-[var(--sky-light)]">
          <span className="min-w-0 truncate font-bold">{r.name}</span><span className="shrink-0 text-[11px] text-[var(--muted)]">{r.unpaid ? <b className="text-orange-700">{sar(r.unpaid)}</b> : `${r.n} فاتورة`}</span></button>)}
      </div>)}
      {res.invoices.length > 0 && <div><div className="px-2 py-1 text-[11px] font-bold text-[var(--muted)]">فواتير</div>
        {res.invoices.map(i => <a key={`${i.kind}${i.id}`} href={url(i)} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-2 rounded-xl px-2 py-2 text-sm hover:bg-[var(--sky-light)]">
          <span className="min-w-0 truncate"><b dir="ltr">{i.no}</b> · {i.party}</span><span className="shrink-0 text-[11px] text-[var(--muted)]">{i.kind === "sale" ? "بيع" : "شراء"} · {i.date} · {sar(i.total)}</span></a>)}</div>}
    </div>}
  </div>;
}
