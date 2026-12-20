"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sendJson } from "@/lib/send-json";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { analyze, CATS, CAT_KEYS, type Alert, type CatKey, type Filter, type SalesByMonth, type XEntry } from "@/lib/expenses";
import { sar, mLabel, Card } from "./kit";
import type { AccData } from "./AccountsHub";
import { BudgetSection } from "./opex-budget";

type Data = { today: string; books_start: string | null; source?: "ledger" | "vouchers"; entries: XEntry[]; sales: SalesByMonth; chosen: Record<number, CatKey>; spread: Record<number, number>; budget: Partial<Record<CatKey, number>>; plan: Record<string, Partial<Record<CatKey, number>>> };
type Sort = "date" | "amount";

const n = (x: number) => Math.round(x).toLocaleString("en-US");
const TREAT: Record<string, string> = { opex: "مصروف تشغيلي", cogs: "تكلفة مبيعات", exclude: "ليس مصروفاً" };
const ALERT_CLS: Record<Alert["level"], [string, string]> = { danger: ["border-red-200 bg-red-50", "text-red-700"], warn: ["border-amber-200 bg-amber-50", "text-amber-800"], info: ["border-sky-200 bg-sky-50", "text-sky-800"] };
const ALERT_ICON: Record<Alert["kind"], string> = { spike: "warn", duplicate: "repeat", new: "sparkle", missing: "clock", review: "edit" };
const entryWord = (k: number) => k === 1 ? "قيد واحد" : k === 2 ? "قيدان" : k % 100 >= 3 && k % 100 <= 10 ? `${k} قيود` : `${k} قيداً`;

/** Where the company's money goes — Daftra's expense accounts as its income statement counts them, grouped into headings the owner can read. */
export function Expenses({ d: fin, range, pickMonth, reload, subdomain }: { d: AccData; range: [string, string]; pickMonth: (m: string) => void; reload: () => void; subdomain: string }) {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState<Filter>({});
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("date");
  const [hover, setHover] = useState<number | null>(null);
  const [allAlerts, setAllAlerts] = useState(false);
  const [allRows, setAllRows] = useState(false);
  const [openCat, setOpenCat] = useState<CatKey | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const j = await fetch("/api/admin/finance/expenses", { cache: "no-store" }).then(r => r.json()).catch(() => null);
    if (j?.entries) setD(j); else toast(j?.error || "تعذر تحميل المصروفات", "error");
  }, [toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setF({}); setAllRows(false); }, [range]);

  const a = useMemo(() => d ? analyze(d.entries, range[0], range[1], d.today, d.sales, f) : null, [d, range, f]);
  const rows = useMemo(() => {
    if (!a) return [];
    const t = q.trim();
    const l = t ? a.list.filter(e => `${e.note} ${e.vendor} ${e.account} ${e.code}`.includes(t)) : a.list;
    return sort === "amount" ? [...l].sort((x, y) => y.amount - x.amount) : l;
  }, [a, q, sort]);

  const focus = (nf: Filter) => { setF(nf); setAllRows(false); setTimeout(() => listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };
  async function put(url: string, body: object, ok: string) {
    const r = await sendJson(url, body);
    if (!r.ok) { toast((await r.json().catch(() => null))?.error || "تعذر الحفظ", "error"); return; }
    toast(ok, "success"); await load(); reload();
  }
  const setCat = (account_id: number | null, category: CatKey) => account_id
    ? void put("/api/admin/finance/expenses", { account_id, category }, `نُقل الحساب إلى «${CATS[category].label}» في البرنامج فقط، دون تغيير في دفترة.`)
    : toast("هذه القيود ليس لها حساب في دفترة، فيُحدَّد بندها من بيانها.", "error");
  const setTreat = (account_id: number | null, treatment: string) => account_id
    ? void put("/api/admin/finance/overrides", { account_id, treatment }, "تغيّرت معاملة الحساب في البرنامج فقط، دون تغيير في دفترة.")
    : toast("هذه القيود ليس لها حساب في دفترة.", "error");

  if (!d || !a) return <div className="space-y-4"><div className="h-48 animate-pulse rounded-2xl bg-[var(--card)]" /><div className="h-24 animate-pulse rounded-2xl bg-[var(--card)]" /><div className="h-72 animate-pulse rounded-2xl bg-[var(--card)]" /></div>;

  const fixedPct = a.recurring.avg ? Math.min(100, a.recurring.floor / a.recurring.avg * 100) : 0;
  const up = (a.delta ?? 0) > 0;
  const filterLabel = f.ids ? "القيود المشتبه في تكرارها" : f.cat ? CATS[f.cat].label : f.vendor !== undefined ? f.vendor : f.account !== undefined
    ? (d.entries.find(e => e.account_id === f.account)?.account || "بدون حساب") : "";
  const alerts = allAlerts ? a.alerts : a.alerts.slice(0, 4);
  const trendMax = Math.max(1, ...a.trend.map(t => Number(t.total)));
  const shown = allRows ? rows : rows.slice(0, 60);

  return <div className="space-y-4">
    {d.source === "vouchers" && <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800">
      لم تصل القيود اليومية من دفترة في آخر مزامنة، فالأرقام هنا من سندات الصرف وحدها، وقد لا تطابق قائمة الدخل في دفترة (القيود اليدوية مثل الرواتب المستحقة وتسويات المخزون لا تظهر).
    </div>}
    {/* ── the picture in one glance ── */}
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-[18px]">
      <div className="grid gap-5 lg:grid-cols-[1fr_auto] lg:items-center">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-[var(--muted)]">إجمالي المصروفات في الفترة · من دفترة</div>
          <div className="mt-1 text-[30px] font-bold leading-none tabular-nums text-[var(--navy)] sm:text-[34px]">{n(a.spent)} <span className="text-[14px] font-medium text-[var(--muted)]">ر.س</span></div>
          <div className="mt-2.5 flex flex-wrap gap-2 text-[12.5px]">
            <span className="rounded-full bg-[var(--sky-light)] px-3 py-1 text-[var(--navy)]">مصروفات التشغيل <b className="tabular-nums">{sar(a.total)}</b></span>
            <span className="rounded-full bg-[var(--bg)] px-3 py-1 text-[var(--ink-soft)] ring-1 ring-[var(--border)]">تكلفة المبيعات والعينات <b className="tabular-nums">{sar(a.cogs)}</b></span>
          </div>
          <div className="mt-3.5 flex h-3.5 gap-0.5 overflow-hidden rounded-lg bg-[var(--bg)]">{a.byCat.filter(c => c.amount > 0).map(c =>
            <button key={c.cat} type="button" title={`${CATS[c.cat].label}: ${sar(c.amount)} (${c.share}%)`} aria-label={`${CATS[c.cat].label}: ${sar(c.amount)}`} onClick={() => focus({ cat: c.cat })}
              className={`h-full transition hover:brightness-110 ${f.cat && f.cat !== c.cat ? "opacity-30" : ""}`} style={{ flex: c.amount, background: CATS[c.cat].color }} />)}
            {a.cogs > 0 && <span title={`تكلفة المبيعات والعينات: ${sar(a.cogs)}`} className="h-full bg-[#d9d3c7]" style={{ flex: a.cogs }} />}</div>
          <div className="mt-3 flex flex-wrap gap-2 text-[12px] font-semibold">
            {a.delta !== null && <span className={`rounded-full px-3 py-1 ${up ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}>{up ? "▲" : "▼"} {sar(Math.abs(a.delta))}{a.delta_pct !== null ? ` (${Math.abs(a.delta_pct).toFixed(0)}%)` : ""} في مصروفات التشغيل عن الفترة السابقة</span>}
            {a.of_sales !== null && <span className="rounded-full bg-[var(--bg)] px-3 py-1 text-[var(--ink-soft)] ring-1 ring-[var(--border)]">مصروفات التشغيل {a.of_sales.toFixed(1)}% من المبيعات</span>}
            {a.months > 1 && <span className="rounded-full bg-[var(--bg)] px-3 py-1 text-[var(--ink-soft)] ring-1 ring-[var(--border)]">متوسط التشغيل الشهري {sar(a.monthly_avg)}</span>}
            <span className="rounded-full bg-[var(--bg)] px-3 py-1 text-[var(--muted)] ring-1 ring-[var(--border)]">{entryWord(a.n)}</span>
          </div>
        </div>
        {a.recurring.list.length > 0 && <FixedRing pct={fixedPct} floor={a.recurring.floor} avg={a.recurring.avg} />}
      </div>
    </section>

    {/* ── what deserves a look ── */}
    {a.alerts.length > 0 && <section>
      <div className="mb-2 flex items-center justify-between"><h3 className="flex items-center gap-1.5 font-bold text-[var(--navy)]"><Icon name="bell" size={16} />تستحق نظرة</h3>
        {a.alerts.length > 4 && <button type="button" onClick={() => setAllAlerts(!allAlerts)} className="text-xs font-bold text-[var(--sky-deep)]">{allAlerts ? "عرض أقل" : `عرض الكل (${a.alerts.length})`}</button>}</div>
      <div className="grid gap-2 sm:grid-cols-2">{alerts.map((x, i) => { const [box, ink] = ALERT_CLS[x.level];
        return <button key={i} type="button" onClick={() => x.filter && focus(x.filter)} className={`group flex items-start gap-2.5 rounded-2xl border p-3 text-right transition hover:border-[var(--border-strong)] ${box}`}>
          <span className={`mt-0.5 shrink-0 ${ink}`}><Icon name={ALERT_ICON[x.kind]} size={17} /></span>
          <span className="min-w-0"><b className={`block text-[13px] ${ink}`}>{x.title}</b><span className="mt-0.5 block text-[11.5px] leading-5 text-[var(--ink)]/80">{x.text}</span>
            {x.filter && <span className="mt-1 block text-[10.5px] font-bold text-[var(--sky-deep)] opacity-0 transition group-hover:opacity-100">عرض القيود ‹</span>}</span>
        </button>; })}</div>
    </section>}

    {/* ── where the money is spent, by heading ── */}
    <Card title="أين تُصرف الأموال" hint="مصروفات التشغيل في الفترة مجمّعة حسب البند، كما في قائمة الدخل في دفترة. اضغط على البند لعرض حساباته، وعلى الحساب لعرض قيوده. تغيير البند أو المعاملة يُحفظ في البرنامج فقط ولا يمسّ دفترة. تكلفة المبيعات لا تدخل هنا.">
      {!a.byCat.length ? <div className="py-8 text-center text-sm text-[var(--muted)]">لا توجد مصروفات تشغيلية في الفترة.</div>
        : <div className="space-y-1.5">{a.byCat.map(c => { const open = openCat === c.cat, color = CATS[c.cat].color, max = Math.max(1, a.byCat[0].amount), rise = (c.delta ?? 0) > 0;
          return <div key={c.cat} className={`rounded-2xl border transition ${open ? "border-[var(--border-strong)] bg-[var(--bg)]" : "border-transparent hover:bg-[var(--bg)]"}`}>
            <button type="button" aria-expanded={open} onClick={() => setOpenCat(open ? null : c.cat)} className="block w-full p-2.5 text-right">
              <span className="flex items-baseline gap-2">
                <i className="h-2.5 w-2.5 shrink-0 self-center rounded-sm" style={{ background: color }} />
                <b className="min-w-0 flex-1 truncate text-[14px]">{CATS[c.cat].label}</b>
                {c.delta !== null && Math.abs(c.delta) >= 1 && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${rise ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}>{rise ? "▲" : "▼"} {n(Math.abs(c.delta))}</span>}
                <b className="w-28 shrink-0 text-left text-[14px] tabular-nums">{sar(c.amount)}</b>
                <span className={`shrink-0 text-[var(--muted)] transition ${open ? "rotate-90" : ""}`}>‹</span>
              </span>
              <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-[var(--card)] ring-1 ring-[var(--border)]"><span className="block h-full rounded-full" style={{ width: `${Math.max(0, c.amount) / max * 100}%`, background: color }} /></span>
              <span className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-[var(--muted)]"><span>{c.share}% من المصروفات</span>{c.of_sales !== null && <span>{c.of_sales.toFixed(1)}% من المبيعات</span>}
                <span>{c.accounts.length === 1 ? "حساب واحد" : `${c.accounts.length} حسابات`}</span>{c.delta !== null && <span>الفترة السابقة {sar(c.prev)}</span>}</span>
            </button>
            {open && <div className="border-t border-[var(--border)] px-2.5 pb-2.5 pt-1.5">
              {c.accounts.map(x => <div key={String(x.account_id)} className={`flex flex-wrap items-center gap-2 rounded-xl px-2 py-1.5 ${f.account === x.account_id ? "bg-[var(--sky-light)]/60 ring-1 ring-[var(--sky-border)]" : ""}`}>
                <button type="button" onClick={() => focus({ account: x.account_id })} className="flex min-w-0 flex-1 items-baseline justify-between gap-2 text-right text-[13px] hover:underline">
                  <span className="min-w-0 truncate">{x.account} <span className="text-[11px] text-[var(--muted)]" dir="ltr">{x.code}</span> <span className="text-[11px] text-[var(--muted)]">· {entryWord(x.n)}</span></span>
                  <b className="shrink-0 tabular-nums">{sar(x.amount)}</b></button>
                <select value={c.cat} onChange={e => setCat(x.account_id, e.target.value as CatKey)} aria-label={`بند ${x.account}`} className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-1.5 py-1 text-[11px]">
                  {CAT_KEYS.map(ck => <option key={ck} value={ck}>{CATS[ck].label}</option>)}</select>
                <select value="opex" onChange={e => setTreat(x.account_id, e.target.value)} aria-label={`معاملة ${x.account}`} className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-1.5 py-1 text-[11px]">
                  {Object.entries(TREAT).map(([t, l]) => <option key={t} value={t}>{l}</option>)}</select>
              </div>)}
              <button type="button" onClick={() => focus({ cat: c.cat })} className="mt-1 text-[11.5px] font-bold text-[var(--sky-deep)]">عرض كل قيود «{CATS[c.cat].label}» ‹</button>
            </div>}
          </div>; })}</div>}
      {(a.cogs_accounts.length > 0 || a.excluded_accounts.length > 0) && <details className="mt-3 border-t border-[var(--border)] pt-3 text-[12px]">
        <summary className="cursor-pointer font-bold text-[var(--muted)]">خارج متابعة المصروفات{a.cogs !== 0 ? ` — تكلفة المبيعات والعينات ${sar(a.cogs)}` : ""}{a.excluded !== 0 ? ` — مستبعد ${sar(a.excluded)}` : ""}</summary>
        <p className="mt-2 leading-5 text-[var(--muted)]">هذه الحسابات لا تدخل في أي رقم في هذه الصفحة. تكلفة المبيعات تُتابَع في «الأرباح والخسائر». إن كان حساب منها مصروفاً تشغيلياً فغيّر معاملته هنا.</p>
        {[...a.cogs_accounts.map(x => ({ ...x, t: "cogs" })), ...a.excluded_accounts.map(x => ({ ...x, t: "exclude" }))].map(x => <div key={`${x.t}:${x.account_id}`} className="mt-1 flex flex-wrap items-center gap-2 rounded-lg px-2 py-1 hover:bg-[var(--bg)]">
          <button type="button" onClick={() => focus({ account: x.account_id })} className="flex min-w-0 flex-1 items-baseline justify-between gap-2 text-right hover:underline">
            <span className="min-w-0 truncate">{x.account} <span className="text-[11px] text-[var(--muted)]" dir="ltr">{x.code}</span> · {entryWord(x.n)}</span><b className="shrink-0 tabular-nums">{sar(x.amount)}</b></button>
          <select value={x.t} onChange={e => setTreat(x.account_id, e.target.value)} aria-label={`معاملة ${x.account}`} className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-1.5 py-1 text-[11px]">
            {Object.entries(TREAT).map(([t, l]) => <option key={t} value={t}>{l}</option>)}</select>
        </div>)}
      </details>}
    </Card>

    {/* ── the year's budget per heading ── */}
    <BudgetSection onChange={() => { void load(); reload(); }} />

    {/* ── month by month ── */}
    <Card title={`المصروفات شهراً بشهر${f.cat ? ` — ${CATS[f.cat].label}` : ""}`} hint="آخر 12 شهراً حتى نهاية الفترة، مقسّمة حسب البند. الخط المنقّط نسبة المصروفات إلى المبيعات. اضغط على شهر لعرضه وحده."
      right={<div className="h-5 text-xs text-[var(--muted)]">{hover !== null && a.trend[hover] ? <span><b className="text-[var(--navy)]">{mLabel(String(a.trend[hover].m), true)}</b> · {sar(Number(a.trend[hover].total))}
        {Number(a.trend[hover].sales) > 0 && ` · ${(Number(a.trend[hover].total) / Number(a.trend[hover].sales) * 100).toFixed(1)}% من المبيعات`}</span> : "مرّر على شهر لقراءته"}</div>}>
      {!a.trend.length ? <div className="py-8 text-center text-sm text-[var(--muted)]">لا توجد بيانات.</div> : <>
        <div className="relative flex items-end gap-1 sm:gap-2" style={{ height: 180 }}>
          {a.trend.map((t, i) => { const tot = Number(t.total), h = tot / trendMax * 100;
            return <button key={String(t.m)} type="button" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => pickMonth(String(t.m))}
              className={`relative flex h-full min-w-0 flex-1 flex-col justify-end rounded-lg transition ${hover === i ? "bg-[var(--sky-light)]" : ""} ${t.in ? "" : "opacity-45"}`}>
              <div className="mx-auto flex w-full max-w-9 flex-col-reverse overflow-hidden rounded-t-md transition-all duration-700" style={{ height: `${h}%` }}>
                {CAT_KEYS.map(c => Number(t[c]) > 0 && <div key={c} style={{ height: `${Number(t[c]) / (tot || 1) * 100}%`, background: CATS[c].color }} />)}
              </div>
            </button>; })}
        </div>
        <div className="mt-1 flex gap-1 sm:gap-2">{a.trend.map((t, i) => <span key={String(t.m)} className={`min-w-0 flex-1 truncate text-center text-[9.5px] ${hover === i ? "font-bold text-[var(--navy)]" : "text-[var(--muted)]"}`}>{mLabel(String(t.m))}</span>)}</div>
        <div className="mt-1 flex gap-1 sm:gap-2">{a.trend.map(t => { const s = Number(t.sales), r = s > 0 ? Number(t.total) / s * 100 : null;
          return <span key={String(t.m)} className={`min-w-0 flex-1 truncate text-center text-[9.5px] font-bold ${r === null ? "text-[var(--muted)]" : r > 35 ? "text-red-700" : r > 20 ? "text-amber-700" : "text-emerald-700"}`}>{r === null ? "—" : `${r.toFixed(0)}%`}</span>; })}</div>
        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--muted)]">{CAT_KEYS.filter(c => a.trend.some(t => Number(t[c]) > 0)).map(c =>
          <button key={c} type="button" onClick={() => setF(f.cat === c ? {} : { cat: c })} className={`flex items-center gap-1 ${f.cat && f.cat !== c ? "opacity-40" : ""}`}><i className="h-2.5 w-2.5 rounded-sm" style={{ background: CATS[c].color }} />{CATS[c].label}</button>)}
          <span className="mr-auto">النسبة أسفل كل شهر: المصروفات ÷ المبيعات</span></div>
        <div className="relative mt-4 overflow-x-auto rounded-xl ring-1 ring-[var(--border)]">
          <table className="w-full min-w-[640px] text-[11.5px] tabular-nums">
            <caption className="sr-only">مصروفات كل بند شهراً بشهر</caption>
            <thead><tr className="bg-[var(--bg)] text-[var(--muted)]"><th scope="col" className="sticky right-0 bg-[var(--bg)] px-2 py-1.5 text-right font-bold">البند</th>
              {a.table.months.map(m => <th key={m} scope="col" className="px-1.5 py-1.5 text-left font-bold">{mLabel(m)}</th>)}<th scope="col" className="px-2 py-1.5 text-left font-bold">المجموع</th></tr></thead>
            <tbody>{a.table.rows.map(r => <tr key={r.cat} className="border-t border-[var(--border)]">
              <th scope="row" className="sticky right-0 bg-[var(--card)] px-2 py-1.5 text-right font-bold"><button type="button" onClick={() => setF(f.cat === r.cat ? {} : { cat: r.cat })} className="flex items-center gap-1.5"><i className="h-2 w-2 shrink-0 rounded-sm" style={{ background: CATS[r.cat].color }} />{CATS[r.cat].label}</button></th>
              {r.cells.map(c => <td key={c.m} title={c.high ? "أعلى من المعتاد لهذا البند" : undefined} className={`px-1.5 py-1.5 text-left ${c.high ? "bg-amber-50 font-bold text-amber-800" : c.amount ? "" : "text-[var(--muted)]"}`}>{c.amount ? n(c.amount) : "—"}{c.high && <span className="sr-only"> (أعلى من المعتاد)</span>}</td>)}
              <td className="px-2 py-1.5 text-left font-bold">{n(r.total)}</td></tr>)}
              <tr className="border-t-2 border-[var(--border-strong)] bg-[var(--bg)] font-bold"><th scope="row" className="sticky right-0 bg-[var(--bg)] px-2 py-1.5 text-right">الإجمالي</th>
                {a.table.totals.map((t, i) => <td key={i} className="px-1.5 py-1.5 text-left">{n(t)}</td>)}<td className="px-2 py-1.5 text-left">{n(a.table.totals.reduce((x, y) => x + y, 0))}</td></tr>
            </tbody></table></div>
        <p className="mt-1.5 text-[11px] text-[var(--muted)]">الخانة المظلّلة: شهر زاد فيه البند عن مرة ونصف من معتاده في بقية الأشهر.</p>
      </>}
    </Card>

    <div className="grid gap-4 lg:grid-cols-2">
      {/* ── fixed and variable ── */}
      <Card title="الثابت والمتغير" hint="الثابت: حسابات تكررت في معظم الأشهر الستة المقفلة الأخيرة (الرواتب والإيجار عادةً). مبلغه هو الوسيط الشهري لكل حساب، وهو الحد الأدنى الذي تدفعه الشركة كل شهر أياً كانت مبيعاتها.">
        {!a.recurring.list.length ? <div className="py-6 text-center text-sm text-[var(--muted)]">{a.recurring.months.length < 3 ? "يلزم ثلاثة أشهر مقفلة على الأقل لاكتشاف المصروفات المتكررة." : "لا توجد حسابات تتكرر شهرياً."}</div> : <>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-[var(--sky-light)] p-3"><div className="text-[11px] font-bold text-[var(--muted)]">ثابت شهرياً</div><div className="mt-0.5 text-lg font-bold text-[var(--navy)] tabular-nums">{sar(a.recurring.floor)}</div></div>
            <div className="rounded-2xl bg-amber-50 p-3"><div className="text-[11px] font-bold text-[var(--muted)]">متغير (متوسط)</div><div className="mt-0.5 text-lg font-bold text-amber-800 tabular-nums">{sar(Math.max(0, a.recurring.avg - a.recurring.floor))}</div></div>
          </div>
          <p className="mt-2 rounded-xl bg-[var(--bg)] px-3 py-2 text-[11.5px] leading-5">المصروفات الشهرية المعتمدة في التوقع ونقطة التعادل <b>{sar(fin.plan.monthly_fixed)}</b>{fin.plan.break_even_sales !== null && <> — ولتغطيتها تحتاج الشركة مبيعات شهرية لا تقل عن <b>{sar(fin.plan.break_even_sales)}</b> بهامشها الإجمالي المعتاد ({Math.round(fin.plan.gm)}%)</>}. تُعدَّل من «المصروفات المتوقعة» في صفحة الأرباح والسيولة.</p>
          <div className="mt-3 divide-y divide-[var(--border)]">{a.recurring.list.map(r => <button key={String(r.account_id)} type="button" onClick={() => focus({ account: r.account_id })} className="flex w-full items-center gap-2 py-2 text-right text-[12.5px] hover:bg-[var(--bg)]">
            <i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: CATS[r.cat].color }} /><span className="min-w-0 flex-1 truncate font-bold">{r.account}</span>
            <span className="shrink-0 text-[11px] text-[var(--muted)]">حوالي يوم {r.day} · {r.months}/{a.recurring.months.length} أشهر</span><b className="w-24 shrink-0 text-left tabular-nums">{sar(r.monthly)}</b></button>)}</div>
        </>}
      </Card>

      {/* ── who receives the money ── */}
      <Card title="أكبر الجهات المستلمة" hint="الجهات المسجلة في حقل المورد على قيود المصروفات في دفترة. اضغط على جهة لعرض قيودها.">
        {!a.vendors.length ? <div className="py-6 text-center text-sm text-[var(--muted)]">لا توجد جهات مسجلة على قيود الفترة.</div>
          : <div className="space-y-2">{a.vendors.slice(0, 8).map(v => <button key={v.vendor} type="button" onClick={() => focus({ vendor: v.vendor })} className="block w-full rounded-xl p-1.5 text-right hover:bg-[var(--bg)]">
            <div className="mb-1 flex justify-between gap-2 text-xs"><span className="min-w-0 truncate font-bold" dir="auto">{v.vendor}</span><span className="shrink-0 font-bold tabular-nums">{sar(v.amount)} <span className="font-normal text-[var(--muted)]">· {v.share}%</span></span></div>
            <div className="flex h-2 overflow-hidden rounded-full bg-[var(--bg)]"><div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${v.amount / (a.vendors[0].amount || 1) * 100}%`, background: CATS[v.cats[0]].color }} /></div>
            <div className="mt-0.5 text-[10.5px] text-[var(--muted)]">{entryWord(v.n)} · {v.cats.map(c => CATS[c].label).join("، ")}</div>
          </button>)}</div>}
      </Card>
    </div>

    {/* ── the entries ── */}
    <div ref={listRef} className="scroll-mt-4">
      <Card title="القيود" right={<div className="flex rounded-xl bg-[var(--bg)] p-1">{([["date", "الأحدث"], ["amount", "الأكبر"]] as Array<[Sort, string]>).map(([s, l]) =>
        <button key={s} type="button" onClick={() => setSort(s)} className={`rounded-lg px-3 py-1 text-xs font-bold transition ${sort === s ? "bg-[var(--card)] text-[var(--navy)] shadow-sm" : "text-[var(--muted)]"}`}>{l}</button>)}</div>}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1"><input value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث في البيان أو الجهة أو الحساب" className="w-full rounded-xl border border-[var(--border)] py-2 pl-3 pr-9 text-sm" />
            <span className="absolute right-3 top-2.5 text-[var(--muted)]"><Icon name="search" size={16} /></span></div>
          {filterLabel && <button type="button" onClick={() => setF({})} className="flex items-center gap-1.5 rounded-lg bg-[var(--navy)] px-3 py-1.5 text-xs font-semibold text-white">{filterLabel}<Icon name="x" size={13} /></button>}
        </div>
        <div className="mb-2 text-[11.5px] text-[var(--muted)]">{entryWord(rows.length)} · المصروف التشغيلي منها <b className="text-[var(--ink)]">{sar(rows.filter(e => e.treatment === "opex").reduce((s, e) => s + e.amount, 0))}</b></div>
        {!rows.length ? <div className="py-8 text-center text-sm text-[var(--muted)]">لا توجد قيود.</div>
          : <div className="divide-y divide-[var(--border)]">{shown.map(e => <div key={`${e.id}-${e.part || 0}`} className="flex items-center gap-2"><a href={`https://${subdomain}/owner/expenses/view/${e.id}`} target="_blank" rel="noreferrer"
            className={`flex min-w-0 flex-1 items-center gap-3 py-2.5 text-sm transition hover:bg-[var(--bg)] ${e.treatment !== "opex" ? "opacity-60" : ""}`}>
            <span className="w-1 self-stretch rounded-full" style={{ background: CATS[e.cat].color }} />
            <span className="min-w-0 flex-1"><b className="block truncate">{e.note || e.vendor || e.account}</b>
              <span className="block truncate text-[11px] text-[var(--muted)]">{e.date} · {e.account}{e.vendor && e.note ? ` · ${e.vendor}` : ""} · {CATS[e.cat].label}{e.treatment !== "opex" ? ` · ${TREAT[e.treatment]}` : ""}</span></span>
            <b className={`shrink-0 tabular-nums ${e.treatment === "exclude" ? "line-through" : ""}`}>{sar(e.amount)}</b>
          </a>{e.treatment !== "exclude" && (e.parts || e.amount >= 1000) && (!e.part || e.part === 1) && <button type="button" title="مصروف مدفوع مقدماً يغطي عدة أشهر (إيجار سنوي، تأمين، اشتراك)"
            onClick={() => { const v = prompt("وزّع هذا المصروف على كم شهراً؟ (1 = يبقى في شهر دفعه)", String(e.parts || 12)); if (v !== null) void put("/api/admin/finance/expenses", { entry_id: e.id, months: Number(v) }, Number(v) >= 2 ? `وُزّع على ${Number(v)} شهراً` : "أُعيد إلى شهر دفعه"); }}
            className={`shrink-0 rounded-full px-2 py-1 text-[10.5px] font-bold ${e.parts ? "bg-[var(--navy)] text-white" : "text-[var(--sky-deep)] ring-1 ring-[var(--border)]"}`}>{e.parts ? `موزّع ${e.parts} ش` : "وزّع"}</button>}</div>)}</div>}
        {rows.length > shown.length && <button type="button" onClick={() => setAllRows(true)} className="mt-2 w-full rounded-xl bg-[var(--bg)] py-2 text-xs font-bold text-[var(--navy)]">عرض الكل ({rows.length})</button>}
      </Card>
    </div>
  </div>;
}

/** Share of the monthly spend that is fixed. */
function FixedRing({ pct, floor, avg }: { pct: number; floor: number; avg: number }) {
  const R = 40, L = 2 * Math.PI * R;
  return <div className="flex items-center gap-3">
    <svg viewBox="0 0 100 100" className="h-24 w-24 shrink-0 -rotate-90">
      <circle cx="50" cy="50" r={R} fill="none" stroke="var(--bg)" strokeWidth="9" />
      <circle cx="50" cy="50" r={R} fill="none" stroke="var(--champagne)" strokeWidth="9" strokeLinecap="round" strokeDasharray={L} strokeDashoffset={L * (1 - pct / 100)} style={{ transition: "stroke-dashoffset .9s cubic-bezier(.2,.8,.2,1)" }} />
      <text x="50" y="50" textAnchor="middle" dominantBaseline="central" transform="rotate(90 50 50)" fill="var(--navy)" fontSize="21" fontWeight="700">{Math.round(pct)}%</text>
    </svg>
    <div className="min-w-0"><div className="text-[13px] font-bold">مصروفات ثابتة</div><div className="mt-0.5 text-[11.5px] leading-5 text-[var(--muted)]">{sar(floor)} شهرياً من متوسط {sar(avg)}<br />تُدفع أياً كانت المبيعات</div></div>
  </div>;
}

