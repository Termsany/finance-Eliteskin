"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sendJson } from "@/lib/send-json";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { analyze, CATS, CAT_KEYS, type Alert, type CatKey, type Filter, type SalesByMonth, type XEntry } from "@/lib/expenses";
import { sar, mLabel, Card } from "./kit";
import type { AccData } from "./AccountsHub";

type Data = { today: string; books_start: string | null; entries: XEntry[]; sales: SalesByMonth; chosen: Record<number, CatKey>; spread: Record<number, number>; budget: Partial<Record<CatKey, number>> };
type Sort = "date" | "amount";

const n = (x: number) => Math.round(x).toLocaleString("en-US");
const TREAT: Record<string, string> = { opex: "مصروف تشغيلي", cogs: "تكلفة مبيعات", exclude: "ليس مصروفاً" };
const ALERT_CLS: Record<Alert["level"], [string, string]> = { danger: ["border-red-200 bg-red-50", "text-red-700"], warn: ["border-amber-200 bg-amber-50", "text-amber-800"], info: ["border-sky-200 bg-sky-50", "text-sky-800"] };
const ALERT_ICON: Record<Alert["kind"], string> = { spike: "warn", duplicate: "repeat", new: "sparkle", missing: "clock", review: "edit" };
const entryWord = (k: number) => k === 1 ? "قيد واحد" : k === 2 ? "قيدان" : k % 100 >= 3 && k % 100 <= 10 ? `${k} قيود` : `${k} قيداً`;

/** Where the company's money goes — Daftra expenses only, grouped into headings the owner can read. */
export function Expenses({ d: fin, range, pickMonth, reload, subdomain }: { d: AccData; range: [string, string]; pickMonth: (m: string) => void; reload: () => void; subdomain: string }) {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState<Filter>({});
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("date");
  const [openCat, setOpenCat] = useState<CatKey | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [allAlerts, setAllAlerts] = useState(false);
  const [allRows, setAllRows] = useState(false);
  const [editBudget, setEditBudget] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const j = await fetch("/api/admin/finance/expenses", { cache: "no-store" }).then(r => r.json()).catch(() => null);
    if (j?.entries) setD(j); else toast(j?.error || "تعذر تحميل المصروفات", "error");
  }, [toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setF({}); setOpenCat(null); setAllRows(false); }, [range]);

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

  if (!d || !a) return <div className="space-y-4"><div className="h-48 animate-pulse rounded-[28px] bg-[var(--card)]" /><div className="h-24 animate-pulse rounded-[22px] bg-[var(--card)]" /><div className="h-72 animate-pulse rounded-[22px] bg-[var(--card)]" /></div>;

  const fixedPct = a.recurring.avg ? Math.min(100, a.recurring.floor / a.recurring.avg * 100) : 0;
  const up = (a.delta ?? 0) > 0;
  const filterLabel = f.ids ? "القيود المشتبه في تكرارها" : f.cat ? CATS[f.cat].label : f.vendor !== undefined ? f.vendor : f.account !== undefined
    ? (d.entries.find(e => e.account_id === f.account)?.account || "بدون حساب") : "";
  const alerts = allAlerts ? a.alerts : a.alerts.slice(0, 4);
  const trendMax = Math.max(1, ...a.trend.map(t => Number(t.total)));
  const shown = allRows ? rows : rows.slice(0, 60);

  // per 100 riyals of sales: what the goods cost, what each heading takes, what is left
  const k = fin.kpi, per = (v: number) => k.sales > 0 ? v / k.sales * 100 : 0;
  const flow = k.sales > 0 ? [
    { label: "تكلفة البضاعة المبيعة", v: per(k.cogs), color: "#94a3b8" },
    ...a.byCat.filter(c => c.amount > 0).map(c => ({ label: CATS[c.cat].label, v: per(c.amount), color: CATS[c.cat].color, cat: c.cat })),
  ] : [];
  const left = k.sales > 0 ? per(k.net) : 0;

  return <div className="space-y-4">
    {/* ── the picture in one glance ── */}
    <section className="relative overflow-hidden rounded-[28px] p-5 text-white shadow-xl sm:p-6" style={{ background: "linear-gradient(135deg, #3b1d0c 0%, #6b2d0a 45%, #a3440c 100%)" }}>
      <div aria-hidden className="pointer-events-none absolute -left-16 -top-24 h-64 w-64 rounded-full opacity-30" style={{ background: "radial-gradient(circle, #fb923c 0%, transparent 70%)" }} />
      <div className="relative grid gap-5 lg:grid-cols-[1fr_auto] lg:items-center">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-white/70">المصروفات التشغيلية في الفترة · من دفترة</div>
          <div className="mt-1 text-[34px] font-extrabold leading-none tabular-nums sm:text-[42px]">{n(a.total)} <span className="text-[16px] font-bold text-white/70">ر.س</span></div>
          <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-white/10">{a.byCat.filter(c => c.amount > 0).map(c =>
            <button key={c.cat} type="button" title={`${CATS[c.cat].label}: ${sar(c.amount)} (${c.share}%)`} onClick={() => { setOpenCat(c.cat); focus({ cat: c.cat }); }}
              className={`h-full transition-all duration-700 hover:brightness-125 ${f.cat && f.cat !== c.cat ? "opacity-30" : ""}`} style={{ width: `${c.share}%`, background: CATS[c.cat].color }} />)}</div>
          <div className="mt-3 flex flex-wrap gap-2 text-[12px] font-bold">
            {a.delta !== null && <span className={`rounded-full px-3 py-1.5 ${up ? "bg-red-500/90" : "bg-emerald-500/90"}`}>{up ? "▲" : "▼"} {sar(Math.abs(a.delta))}{a.delta_pct !== null ? ` (${Math.abs(a.delta_pct).toFixed(0)}%)` : ""} عن الفترة السابقة</span>}
            {a.of_sales !== null && <span className="rounded-full bg-white/15 px-3 py-1.5">{a.of_sales.toFixed(1)}% من المبيعات</span>}
            {a.months > 1 && <span className="rounded-full bg-white/15 px-3 py-1.5">متوسط الشهر {sar(a.monthly_avg)}</span>}
            <span className="rounded-full bg-white/10 px-3 py-1.5 font-semibold text-white/80">{entryWord(a.n)}</span>
          </div>
        </div>
        {a.recurring.list.length > 0 && <FixedRing pct={fixedPct} floor={a.recurring.floor} avg={a.recurring.avg} />}
      </div>
    </section>

    {/* ── what deserves a look ── */}
    {a.alerts.length > 0 && <section>
      <div className="mb-2 flex items-center justify-between"><h3 className="flex items-center gap-1.5 font-extrabold text-[var(--navy)]"><Icon name="bell" size={16} />تستحق نظرة</h3>
        {a.alerts.length > 4 && <button type="button" onClick={() => setAllAlerts(!allAlerts)} className="text-xs font-bold text-[var(--sky-deep)]">{allAlerts ? "عرض أقل" : `عرض الكل (${a.alerts.length})`}</button>}</div>
      <div className="grid gap-2 sm:grid-cols-2">{alerts.map((x, i) => { const [box, ink] = ALERT_CLS[x.level];
        return <button key={i} type="button" onClick={() => x.filter && focus(x.filter)} className={`group flex items-start gap-2.5 rounded-2xl border p-3 text-right transition hover:-translate-y-0.5 hover:shadow-md ${box}`}>
          <span className={`mt-0.5 shrink-0 ${ink}`}><Icon name={ALERT_ICON[x.kind]} size={17} /></span>
          <span className="min-w-0"><b className={`block text-[13px] ${ink}`}>{x.title}</b><span className="mt-0.5 block text-[11.5px] leading-5 text-[var(--ink)]/80">{x.text}</span>
            {x.filter && <span className="mt-1 block text-[10.5px] font-bold text-[var(--sky-deep)] opacity-0 transition group-hover:opacity-100">عرض القيود ‹</span>}</span>
        </button>; })}</div>
    </section>}

    <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
      {/* ── where the money goes ── */}
      <Card title="أين تذهب الأموال" hint="كل حساب مصروفات في دفترة يُعرض تحت بند. يقترح البرنامج البند من اسم الحساب، ويمكنك نقله من القائمة؛ التغيير في البرنامج فقط ولا يمسّ دفترة.">
        {!a.byCat.length ? <div className="py-8 text-center text-sm text-[var(--muted)]">لا توجد مصروفات في الفترة.</div>
          : <div className="space-y-1.5">{a.byCat.map(c => { const on = openCat === c.cat, max = a.byCat[0].amount || 1;
            return <div key={c.cat} className={`rounded-2xl border transition ${on ? "border-[var(--sky-border)] bg-[var(--sky-light)]/40" : "border-transparent hover:bg-[var(--bg)]"}`}>
              <button type="button" onClick={() => setOpenCat(on ? null : c.cat)} className="flex w-full items-center gap-3 p-2.5 text-right">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ color: CATS[c.cat].color, background: `${CATS[c.cat].color}18` }}><Icon name={CATS[c.cat].icon} size={17} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2"><b className="truncate text-sm">{CATS[c.cat].label}</b><b className="shrink-0 tabular-nums">{sar(c.amount)}</b></span>
                  <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[var(--bg)]"><span className="block h-full rounded-full transition-[width] duration-700" style={{ width: `${c.amount / max * 100}%`, background: CATS[c.cat].color }} /></span>
                  <span className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-[var(--muted)]"><span>{c.share}% من المصروفات</span>{c.of_sales !== null && <span>{c.of_sales}% من المبيعات</span>}
                    {c.delta !== null && Math.abs(c.delta) >= 1 && <span className={c.delta > 0 ? "font-bold text-red-700" : "font-bold text-emerald-700"}>{c.delta > 0 ? "▲" : "▼"} {sar(Math.abs(c.delta))}</span>}
                    {d.budget[c.cat] ? (() => { const b = d.budget[c.cat]! * Math.max(a.months, 1), pct = c.amount / b * 100;
                      return <span className={`font-bold ${pct > 100 ? "text-red-700" : pct > 85 ? "text-amber-700" : "text-emerald-700"}`}>الموازنة {sar(b)} · منفَّذ {pct.toFixed(0)}%</span>; })() : null}</span>
                </span>
              </button>
              {on && <div className="space-y-1.5 px-2.5 pb-2.5">
                {c.accounts.map(x => <div key={String(x.account_id)} className="flex flex-wrap items-center gap-2 rounded-xl bg-white p-2 text-xs ring-1 ring-[var(--border)]">
                  <button type="button" onClick={() => focus({ account: x.account_id })} className="min-w-0 flex-1 text-right"><b className="text-[13px]">{x.account}</b> <span className="text-[var(--muted)]" dir="ltr">{x.code}</span>
                    <span className="block text-[11px] text-[var(--muted)]">{entryWord(x.n)} · <b className="text-[var(--ink)]">{sar(x.amount)}</b></span></button>
                  <select value={c.cat} onChange={e => setCat(x.account_id, e.target.value as CatKey)} aria-label={`بند ${x.account}`} className="rounded-lg border border-[var(--border)] px-1.5 py-1 text-[11px]">
                    {CAT_KEYS.map(ck => <option key={ck} value={ck}>{CATS[ck].label}</option>)}</select>
                  <select value="opex" onChange={e => setTreat(x.account_id, e.target.value)} aria-label={`معاملة ${x.account}`} className="rounded-lg border border-[var(--border)] px-1.5 py-1 text-[11px]">
                    {Object.entries(TREAT).map(([t, l]) => <option key={t} value={t}>{l}</option>)}</select>
                </div>)}
                <button type="button" onClick={() => focus({ cat: c.cat })} className="w-full rounded-xl py-1.5 text-[11.5px] font-bold text-[var(--sky-deep)] hover:bg-white">عرض قيود البند ‹</button>
              </div>}
            </div>; })}</div>}
        {(a.cogs > 0 || a.excluded > 0) && <div className="mt-3 flex flex-wrap gap-2 border-t border-[var(--border)] pt-3 text-[11.5px] text-[var(--muted)]">
          {a.cogs > 0 && <span className="rounded-full bg-[var(--bg)] px-2.5 py-1">تكلفة مبيعات من المصروفات: <b className="text-[var(--ink)]">{sar(a.cogs)}</b></span>}
          {a.excluded > 0 && <span className="rounded-full bg-[var(--bg)] px-2.5 py-1">مستبعد (ليس مصروفاً): <b className="text-[var(--ink)]">{sar(a.excluded)}</b></span>}
        </div>}
        <div className="mt-3 border-t border-[var(--border)] pt-3">
          <button type="button" onClick={() => setEditBudget(!editBudget)} className="text-[12px] font-bold text-[var(--sky-deep)]">{editBudget ? "إغلاق الموازنة" : Object.keys(d.budget).length ? "تعديل الموازنة الشهرية للبنود" : "ضع موازنة شهرية لكل بند وقارنها بالفعلي"}</button>
          {editBudget && <BudgetForm budget={d.budget} save={b => void put("/api/admin/finance/expenses", { budget: b }, "حُفظت الموازنة")} />}
        </div>
      </Card>

      {/* ── per 100 riyals of sales ── */}
      <Card title="من كل 100 ريال مبيعات" hint="كيف توزّعت كل 100 ريال من صافي المبيعات في الفترة: تكلفة البضاعة، ثم كل بند من المصروفات، وما تبقّى ربحاً. هذا أساس قائمة الأرباح والخسائر.">
        {!flow.length ? <div className="py-8 text-center text-sm text-[var(--muted)]">لا توجد مبيعات في الفترة لنقيس عليها.</div> : <>
          <div className="flex h-9 overflow-hidden rounded-xl ring-1 ring-[var(--border)]">{flow.map(x => x.v > 0 && <div key={x.label} title={`${x.label}: ${x.v.toFixed(1)} ر.س`} className="h-full" style={{ width: `${Math.min(100, x.v)}%`, background: x.color }} />)}
            {left > 0 && <div title={`الربح: ${left.toFixed(1)} ر.س`} className="h-full flex-1 bg-emerald-500" />}</div>
          <div className="mt-3 space-y-1">{flow.map(x => <button key={x.label} type="button" disabled={!("cat" in x)} onClick={() => "cat" in x && focus({ cat: x.cat as CatKey })} className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-right text-[12.5px] enabled:hover:bg-[var(--bg)]">
            <i className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: x.color }} /><span className="min-w-0 flex-1 truncate">{x.label}</span><b className="tabular-nums">{x.v.toFixed(1)}</b></button>)}
            {k.other_income > 0 && <div className="flex items-center gap-2 px-1.5 py-1 text-[12.5px] text-emerald-700"><i className="h-2.5 w-2.5 rounded-sm bg-emerald-300" /><span className="flex-1">+ إيرادات أخرى</span><b className="tabular-nums">{per(k.other_income).toFixed(1)}</b></div>}
          </div>
          <div className={`mt-2 flex items-center justify-between rounded-xl px-3 py-2.5 font-extrabold ${left >= 0 ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
            <span>{left >= 0 ? "يتبقّى ربحاً" : "خسارة"}</span><span className="tabular-nums">{Math.abs(left).toFixed(1)} ر.س من كل 100</span></div>
          <p className="mt-2 text-[11px] leading-5 text-[var(--muted)]">المبيعات {sar(k.sales)} · صافي الربح {sar(k.net)}. التفصيل الكامل في «الأرباح والخسائر».</p>
        </>}
      </Card>
    </div>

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
      </>}
    </Card>

    <div className="grid gap-4 lg:grid-cols-2">
      {/* ── fixed and variable ── */}
      <Card title="الثابت والمتغير" hint="الثابت: حسابات تكررت في معظم الأشهر الستة المقفلة الأخيرة (الرواتب والإيجار عادةً). مبلغه هو الوسيط الشهري لكل حساب، وهو الحد الأدنى الذي تدفعه الشركة كل شهر أياً كانت مبيعاتها.">
        {!a.recurring.list.length ? <div className="py-6 text-center text-sm text-[var(--muted)]">{a.recurring.months.length < 3 ? "يلزم ثلاثة أشهر مقفلة على الأقل لاكتشاف المصروفات المتكررة." : "لا توجد حسابات تتكرر شهرياً."}</div> : <>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-[var(--sky-light)] p-3"><div className="text-[11px] font-bold text-[var(--muted)]">ثابت شهرياً</div><div className="mt-0.5 text-lg font-extrabold text-[var(--navy)] tabular-nums">{sar(a.recurring.floor)}</div></div>
            <div className="rounded-2xl bg-amber-50 p-3"><div className="text-[11px] font-bold text-[var(--muted)]">متغير (متوسط)</div><div className="mt-0.5 text-lg font-extrabold text-amber-800 tabular-nums">{sar(Math.max(0, a.recurring.avg - a.recurring.floor))}</div></div>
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
          {filterLabel && <button type="button" onClick={() => setF({})} className="flex items-center gap-1.5 rounded-full bg-[var(--navy)] px-3 py-1.5 text-xs font-bold text-white">{filterLabel}<Icon name="x" size={13} /></button>}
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
      <circle cx="50" cy="50" r={R} fill="none" stroke="rgba(255,255,255,.14)" strokeWidth="9" />
      <circle cx="50" cy="50" r={R} fill="none" stroke="#fdba74" strokeWidth="9" strokeLinecap="round" strokeDasharray={L} strokeDashoffset={L * (1 - pct / 100)} style={{ transition: "stroke-dashoffset .9s cubic-bezier(.2,.8,.2,1)" }} />
      <text x="50" y="50" textAnchor="middle" dominantBaseline="central" transform="rotate(90 50 50)" fill="#fff" fontSize="21" fontWeight="800">{Math.round(pct)}%</text>
    </svg>
    <div className="min-w-0"><div className="text-[13px] font-bold">مصروفات ثابتة</div><div className="mt-0.5 text-[11.5px] leading-5 text-white/70">{sar(floor)} شهرياً من متوسط {sar(avg)}<br />تُدفع أياً كانت المبيعات</div></div>
  </div>;
}

/** Monthly budget per heading; an empty field means no budget. */
function BudgetForm({ budget, save }: { budget: Partial<Record<CatKey, number>>; save: (b: Partial<Record<CatKey, number>>) => void }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(CAT_KEYS.map(k => [k, budget[k] ? String(budget[k]) : ""])));
  return <div className="mt-2 space-y-1.5">
    <div className="grid gap-1.5 sm:grid-cols-2">{CAT_KEYS.map(k => <label key={k} className="flex items-center justify-between gap-2 text-[12px]"><span>{CATS[k].label}</span>
      <input value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} inputMode="decimal" dir="ltr" placeholder="شهرياً" className="w-28 rounded-lg border border-[var(--border)] px-2 py-1 text-[12px]" /></label>)}</div>
    <button type="button" onClick={() => save(Object.fromEntries(CAT_KEYS.filter(k => Number(v[k].replace(/,/g, "")) > 0).map(k => [k, Number(v[k].replace(/,/g, ""))])))} className="rounded-xl bg-[var(--navy)] px-3 py-1.5 text-xs font-bold text-white">احفظ الموازنة</button>
    <p className="text-[11px] text-[var(--muted)]">تُضرب الموازنة الشهرية في عدد أشهر الفترة المختارة، وتُقارن بالمصروف الفعلي لكل بند.</p>
  </div>;
}
