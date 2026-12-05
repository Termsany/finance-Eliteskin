"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { analyze, CATS, type XEntry, type SalesByMonth, type CatKey } from "@/lib/expenses";
import { moneyNow, productProfit, profitChange, waterfall, type CatAmt, type ProdLine } from "@/lib/profit";
import type { AccData, Tab } from "./AccountsHub";
import { sar, pct, short, C, Card, Hint } from "./kit";
import { Tile } from "./summary";
import { Pnl } from "./books";
import { CashSection, type CashNow } from "./forecast";

type ExpData = { today: string; entries: XEntry[]; sales: SalesByMonth };
const sign = (n: number) => `${n < 0 ? "−" : "+"}${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
const LEVEL: Record<ProdLine["level"], [string, string]> = {
  loss: ["يُباع بخسارة", "bg-red-50 text-red-700 ring-red-200"], weak: ["لا يغطي مصروفاته", "bg-amber-50 text-amber-800 ring-amber-200"],
  unknown: ["تكلفة غير معروفة", "bg-slate-50 text-slate-600 ring-slate-200"], ok: ["مربح", "bg-emerald-50 text-emerald-700 ring-emerald-200"],
};

/* ═══════════════ الأرباح والسيولة ═══════════════ */
export function ProfitCash({ d, pickMonth, go, focusCash }: { d: AccData; pickMonth: (m: string) => void; go: (t: Tab) => void; focusCash?: boolean }) {
  const [ex, setEx] = useState<ExpData | null>(null);
  const [cash, setCash] = useState<CashNow | null>(null);
  const cashRef = useRef<HTMLDivElement>(null);
  useEffect(() => { void fetch("/api/admin/finance/expenses", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j?.entries && setEx(j)).catch(() => null); }, []);
  useEffect(() => { if (focusCash) setTimeout(() => cashRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 300); }, [focusCash]);
  const onCash = useCallback((c: CashNow) => setCash(c), []);

  const k = d.kpi, from = d.period.from, to = d.period.to;
  const a = useMemo(() => ex ? analyze(ex.entries, from, to, ex.today, ex.sales) : null, [ex, from, to]);
  const cats: CatAmt[] = useMemo(() => (a?.byCat || []).map(c => ({ cat: c.cat, label: CATS[c.cat as CatKey].label, color: CATS[c.cat as CatKey].color, amount: c.amount, prev: c.prev })), [a]);
  const pl = { sales: k.sales, cogs: k.cogs, gross: k.gross, opex: k.opex, other_income: k.other_income, net: k.net };
  const steps = useMemo(() => waterfall(pl, cats), [pl.sales, pl.cogs, pl.opex, pl.other_income, cats]); // eslint-disable-line react-hooks/exhaustive-deps
  const why = useMemo(() => d.prev ? profitChange(pl, d.prev, a?.delta === null ? [] : cats) : null, [d.prev, pl.net, cats, a]); // eslint-disable-line react-hooks/exhaustive-deps
  const prods = useMemo(() => productProfit(d.salesByProduct, d.pricing, k.opex, k.sales), [d.salesByProduct, d.pricing, k.opex, k.sales]);
  const stock = useMemo(() => d.pricing.reduce((s, p) => s + Math.max(0, p.stock_value || 0), 0), [d.pricing]);
  const cashNow = cash ? cash.balance.total : null;
  const money = moneyNow({ cash: cashNow, ar: k.ar, ar_overdue: k.ar_overdue, stock, ap: k.ap, offsets: d.offsets?.open || 0, vat: cash?.vat_due ?? Math.max(0, k.vat_payable) });
  const dNet = why ? why.delta : null;

  return <div className="space-y-4">
    {/* ── the headline: profit for the period, cash today ── */}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile label="صافي المبيعات" value={sar(k.sales)} sub={`${k.invoices} فاتورة`} />
      <Tile label="مجمل الربح" value={sar(k.gross)} sub={`هامش ${pct(k.gross_margin)}`} />
      {d.books ? <Tile label="صافي الربح (الدفاتر)" value={sar(d.books.pl.net)} tone={d.books.pl.net < 0 ? "bad" : undefined}
        sub={`من قيود دفترة · التحليلي من الفواتير ${sar(k.net)}`} />
      : <Tile label="صافي الربح" value={sar(k.net)} tone={k.net < 0 ? "bad" : dNet !== null && dNet < 0 ? "warn" : dNet !== null && dNet > 0 ? "good" : undefined}
        sub={dNet !== null ? `${sign(dNet)} ر.س عن الفترة السابقة` : `هامش ${pct(k.net_margin)}`} />}
      <Tile label="البنك والخزينة اليوم" value={cashNow === null ? cash ? "لم يُسجَّل" : "…" : sar(cashNow)} tone={cashNow !== null && cashNow < 0 ? "bad" : undefined} onClick={() => cashRef.current?.scrollIntoView({ behavior: "smooth" })}
        sub={cash?.balance.source === "daftra" ? `بنك ${short(cash.balance.bank ?? 0)} · خزينة ${short(cash.balance.treasury ?? 0)}` : cash?.balance.source === "manual" ? `أدخلته يدوياً${cash.balance.as_of ? ` في ${cash.balance.as_of}` : ""}` : cash ? "أدخل الرصيد في قسم السيولة" : undefined} />
    </div>
    {k.cost_coverage < 95 && <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200">تكلفة {Math.round(k.cost_coverage)}% فقط من المبيعات معروفة من فواتير الشراء؛ إذ تُحسب الأصناف التي ليست لها تكلفة كأن تكلفتها صفر، لذا يظهر الربح هنا أعلى من الحقيقي.</div>}

    {d.books && <Bridge b={d.books} />}

    {/* ── why profit changed (analytical, from invoices) ── */}
    {why && <WhyChanged why={why} />}

    <div className="grid gap-4 lg:grid-cols-2">
      <Waterfall steps={steps} byCat={a?.byCat || []} go={go} />
      <MoneyNow money={money} go={go} />
    </div>

    <Products p={prods} go={go} />
    <Clients d={d} />

    <details className="group rounded-2xl border border-[var(--border)] bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-4 font-extrabold text-[var(--navy)]">قائمة الدخل شهراً بشهر<span className="text-xs font-bold text-[var(--muted)] group-open:hidden">عرض</span></summary>
      <div className="px-4 pb-4"><Pnl d={d} pickMonth={pickMonth} /></div>
    </details>

    {/* ── cash: from today on ── */}
    <div ref={cashRef} className="scroll-mt-4 pt-2">
      <div className="mb-3 flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--sky-light)] text-[var(--navy)]"><Icon name="time" size={17} /></span>
        <div><h2 className="text-lg font-extrabold text-[var(--navy)]">السيولة من اليوم فصاعداً</h2>
          <p className="text-[12px] text-[var(--muted)]">لا تتأثر بالفترة المختارة أعلاه — تبدأ من رصيد البنك والخزينة اليوم: اكتب المبيعات والمصروفات المتوقعة لترى الرصيد شهراً بشهر، وأضف ضخاً إن لزم</p></div></div>
      <CashSection go={go} onNow={onCash} />
    </div>
  </div>;
}

/* ─── books vs invoices ─── */
function Bridge({ b }: { b: NonNullable<AccData["books"]> }) {
  const br = b.bridge, off = br.rows.filter(r => Math.abs(r.effect) >= 1);
  const ok = Math.abs(br.diff) < 1;
  const cell = (n: number) => <td className="p-2 text-center">{sar(n)}</td>;
  return <Card title="مطابقة الربح" hint="صافي الربح الرسمي هو ما في قيود دفترة (الدفاتر). التحليل في هذه الصفحة (الأصناف والعملاء والشلال) مبنيّ على الفواتير بتكلفة الشراء الفعلية. هذا الجدول يشرح كل فرق بينهما.">
    <p className={`mb-3 rounded-xl p-3 text-[13px] font-bold leading-6 ${ok ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
      {ok ? "صافي الربح في الدفاتر يطابق التحليل من الفواتير." : `صافي الربح في الدفاتر ${sar(br.books_net)} والتحليلي من الفواتير ${sar(br.invoices_net)} — الفرق ${sar(br.diff)}${off.length ? `، أغلبه من ${off.slice().sort((x, y) => Math.abs(y.effect) - Math.abs(x.effect))[0].label}` : ""}.`}</p>
    <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[620px] text-[12.5px] tabular-nums">
      <thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]"><th className="p-2 text-right">البند</th><th className="p-2">الفواتير</th><th className="p-2">الدفاتر</th><th className="p-2">أثره على الربح</th><th className="p-2 text-right">السبب المرجّح</th></tr></thead>
      <tbody>{br.rows.filter(r => r.key !== "zakat" || r.books).map(r => <tr key={r.key} className="border-b border-[var(--border)]">
        <td className="p-2 text-right font-semibold">{r.label}</td>{cell(r.invoices)}{cell(r.books)}
        <td className={`p-2 text-center font-bold ${Math.abs(r.effect) < 1 ? "text-[var(--muted)]" : r.effect < 0 ? "text-red-700" : "text-emerald-700"}`}>{Math.abs(r.effect) < 1 ? "—" : sign(r.effect)}</td>
        <td className="max-w-[22rem] p-2 text-right text-[11.5px] leading-5 text-[var(--muted)]">{r.why}</td></tr>)}
        <tr className="font-extrabold"><td className="p-2 text-right">صافي الربح</td>{cell(br.invoices_net)}{cell(br.books_net)}<td className="p-2 text-center">{Math.abs(br.diff) < 1 ? "—" : sign(br.diff)}</td><td /></tr>
      </tbody></table></div>
    {b.inventory && b.inventory.level !== "ok" && <p className={`mt-3 rounded-xl p-2.5 text-[12px] leading-5 ring-1 ${b.inventory.level === "danger" ? "bg-red-50 text-red-900 ring-red-200" : "bg-amber-50 text-amber-900 ring-amber-200"}`}>
      رصيد حساب المخزون في الدفاتر {sar(b.inventory.books)} وقيمة المخزون بالكميات الحالية × متوسط التكلفة {sar(b.inventory.stock)} — فرق {sar(b.inventory.diff)}{b.inventory.pct !== null ? ` (${pct(b.inventory.pct)})` : ""}.
      الفرق يعني جردًا أو تالفًا أو عينات لم تُقيَّد، أو تكلفة مبيعات في دفترة بمتوسط مختلف. سوِّه بقيد تسوية جرد بعد العدّ الفعلي.</p>}
    {b.provisions.checks.length > 0 && <div className="mt-3 space-y-1.5">{b.provisions.checks.map(c => <p key={c.text} className={`rounded-xl p-2.5 text-[12px] leading-5 ring-1 ${c.level === "info" ? "bg-sky-50 text-sky-900 ring-sky-200" : "bg-amber-50 text-amber-900 ring-amber-200"}`}>{c.text}</p>)}</div>}
    {b.provisions.total > 0 && <div className="mt-3 text-[12px] leading-6"><b>مخصص الديون المشكوك فيها المقترح: {sar(b.provisions.total)}</b>
      <span className="text-[var(--muted)]"> — {b.provisions.bands.filter(x => x.amount > 0).map(x => `${x.label}: ${sar(x.amount)} × ${Math.round(x.rate * 100)}%`).join(" · ")}</span></div>}
  </Card>;
}

/* ─── why profit changed ─── */
function WhyChanged({ why }: { why: NonNullable<ReturnType<typeof profitChange>> }) {
  const max = Math.max(1, ...why.drivers.map(x => Math.abs(x.amount)));
  const bad = why.delta < 0;
  return <Card title="لماذا تغيّر الربح؟" hint="مقارنة بالفترة السابقة المساوية لها في الطول. أثر المبيعات = تغيّر المبيعات × هامش الفترة السابقة؛ أثر الهامش = المبيعات × تغيّر الهامش؛ وكل بند مصروف بمقدار تغيّره. مجموع الأسباب يساوي تغيّر صافي الربح بالضبط.">
    <p className={`mb-3 rounded-xl p-3 text-[13px] font-bold leading-6 ${bad ? "bg-red-50 text-red-900" : "bg-emerald-50 text-emerald-900"}`}>{why.summary}</p>
    <div className="space-y-1.5">{why.drivers.slice(0, 7).map(x => <div key={x.key} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 text-[12.5px]">
      <span className="truncate font-semibold" title={x.text}>{x.label}</span>
      <div className="relative h-5"><div className="absolute top-0 h-5 rounded" style={{ width: `${Math.abs(x.amount) / max * 50}%`, [x.amount < 0 ? "left" : "right"]: "50%", background: x.amount < 0 ? C.red : C.green, opacity: 0.85 }} />
        <div className="absolute inset-y-0 left-1/2 w-px bg-[var(--border)]" /></div>
      <b className={`tabular-nums ${x.amount < 0 ? "text-red-700" : "text-emerald-700"}`}>{sign(x.amount)}</b>
    </div>)}</div>
    <div className="mt-2 text-[11px] text-[var(--muted)]">الأخضر زاد الربح، والأحمر أنقصه. صافي الربح في الفترة السابقة {sar(why.prev_net)}.</div>
  </Card>;
}

/* ─── the waterfall ─── */
type ByCat = ReturnType<typeof analyze>["byCat"];
function Waterfall({ steps, byCat, go }: { steps: ReturnType<typeof waterfall>; byCat: ByCat; go: (t: Tab) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const lo = Math.min(0, ...steps.map(s => Math.min(s.from, s.to))), hi = Math.max(1, ...steps.map(s => Math.max(s.from, s.to)));
  const x = (v: number) => (v - lo) / (hi - lo) * 100;
  const sales = steps[0]?.amount || 0;
  return <Card title="من المبيعات إلى صافي الربح" hint="كل سطر يبيّن أين ذهب جزء من المبيعات. اضغط على بند مصروف لترى حساباته.">
    <div className="space-y-1">{steps.map(s => {
      const cat = s.key.startsWith("cat:") ? byCat.find(c => `cat:${c.cat}` === s.key) : null;
      const left = Math.min(x(s.from), x(s.to)), w = Math.max(0.6, Math.abs(x(s.to) - x(s.from)));
      return <div key={s.key}>
        <button type="button" disabled={!cat && s.key !== "cogs"} onClick={() => s.key === "cogs" ? go("products") : setOpen(open === s.key ? null : s.key)}
          className={`grid w-full grid-cols-[minmax(0,8.5rem)_1fr_auto] items-center gap-2 rounded-lg px-1 py-1 text-right text-[12.5px] ${cat || s.key === "cogs" ? "hover:bg-[var(--bg)]" : ""} ${s.kind === "total" ? "font-extrabold" : ""}`}>
          <span className="truncate">{s.label}</span>
          <div className="relative h-5" dir="ltr"><div className="absolute top-0 h-5 rounded" style={{ left: `${left}%`, width: `${w}%`, background: s.color, opacity: s.kind === "total" ? 1 : 0.75 }} /></div>
          <span className="whitespace-nowrap tabular-nums">{s.kind === "minus" ? "(" : ""}{short(s.amount)}{s.kind === "minus" ? ")" : ""}
            {sales > 0 && s.key !== "sales" && <span className="mr-1 text-[10.5px] font-normal text-[var(--muted)]">{Math.round(s.amount / sales * 100)}%</span>}</span>
        </button>
        {open === s.key && cat && <div className="mb-1 mr-3 space-y-0.5 rounded-lg bg-[var(--bg)] p-2 text-[11.5px]">
          {cat.accounts.slice(0, 8).map(ac => <div key={`${ac.account_id}:${ac.account}`} className="flex justify-between gap-2"><span className="truncate">{ac.account}</span><b className="tabular-nums">{sar(ac.amount)}</b></div>)}
          {cat.delta !== null && <div className="pt-1 text-[var(--muted)]">الفترة السابقة {sar(cat.prev)} ({sign(cat.delta)})</div>}
          <button type="button" onClick={() => go("expenses")} className="pt-1 font-bold text-[var(--navy)] hover:underline">كل المصروفات ‹</button>
        </div>}
      </div>;
    })}</div>
    <div className="mt-2 text-[11px] text-[var(--muted)]">الأرقام بين القوسين تُطرح، والنسبة من المبيعات. اضغط «تكلفة البضاعة» لمراجعة تكلفة الأصناف.</div>
  </Card>;
}

/* ─── where the money is now ─── */
function MoneyNow({ money, go }: { money: ReturnType<typeof moneyNow>; go: (t: Tab) => void }) {
  const to: Partial<Record<string, Tab>> = { ar: "clients", ap: "suppliers", stock: "products", vat: "vat" };
  return <Card title="أين أموالك الآن" hint="لقطة لليوم، لا تتأثر بالفترة المختارة: ما تملكه نقداً ولدى العملاء وفي المخزون بالتكلفة، ناقص ما عليك للموردين بعد المقاصة والضريبة المستحقة.">
    <div className="space-y-1">{money.items.map(i => <button key={i.key} type="button" disabled={!to[i.key]} onClick={() => to[i.key] && go(to[i.key]!)}
      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-right text-[13px] enabled:hover:bg-[var(--bg)]">
      <span className="min-w-0"><span className="font-semibold">{i.label}</span><span className="block text-[11px] text-[var(--muted)]">{i.note}</span></span>
      <b className={`whitespace-nowrap tabular-nums ${i.sign < 0 && i.amount > 0 ? "text-red-700" : "text-[var(--ink)]"}`}>{i.sign < 0 && i.amount > 0 ? "−" : ""}{sar(i.amount)}</b>
    </button>)}</div>
    <div className="mt-2 flex items-center justify-between border-t border-[var(--border)] px-2 pt-2 text-[14px] font-extrabold"><span>صافي ما تملكه</span><span className={money.net < 0 ? "text-red-700" : "text-emerald-700"}>{sar(money.net)}</span></div>
    {money.quick !== null && money.quick < 0 && <p className="mt-2 rounded-xl bg-amber-50 p-2.5 text-[12px] leading-5 text-amber-900 ring-1 ring-amber-200">
      النقد المتاح اليوم أقل مما عليك للموردين والضريبة بـ{sar(-money.quick)} — يعتمد سدادها على تحصيل العملاء في موعده.</p>}
  </Card>;
}

/* ─── which product earns money ─── */
function Products({ p, go }: { p: ReturnType<typeof productProfit>; go: (t: Tab) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const rows = all ? p.lines : p.lines.slice(0, 12);
  const max = Math.max(1, ...p.lines.map(l => Math.abs(l.gross)));
  if (!p.lines.length) return null;
  return <Card title="أي صنف يكسب؟" hint={`مجمل ربح كل صنف = مبيعاته − تكلفته. «بعد المصروفات» يخصم نصيبه من المصروفات التشغيلية بنسبة مبيعاته (${p.opex_ratio}% من المبيعات في هذه الفترة).`}
    right={<button type="button" onClick={() => go("products")} className="text-xs font-bold text-[var(--navy)] hover:underline">الأسعار والتكلفة ‹</button>}>
    <div className="mb-3 flex flex-wrap gap-2 text-[12px]">
      {p.top.length > 0 && <span className="rounded-full bg-emerald-50 px-3 py-1 font-bold text-emerald-800 ring-1 ring-emerald-200">{p.top.length === 1 ? p.top[0] : `أعلى ${p.top.length} أصناف`} = {Math.round(p.top_share)}% من مجمل الربح</span>}
      {p.losing > 0 && <span className="rounded-full bg-red-50 px-3 py-1 font-bold text-red-700 ring-1 ring-red-200">{p.losing} {p.losing === 1 ? "صنف يُباع" : "أصناف تُباع"} بخسارة: {sar(-p.loss)}</span>}
      {p.weak > 0 && <span className="rounded-full bg-amber-50 px-3 py-1 font-bold text-amber-800 ring-1 ring-amber-200">{p.weak} لا {p.weak === 1 ? "يغطي" : "تغطي"} نصيبها من المصروفات</span>}
      {p.unknown > 0 && <span className="rounded-full bg-slate-50 px-3 py-1 font-bold text-slate-600 ring-1 ring-slate-200">{p.unknown} بلا تكلفة معروفة</span>}
    </div>
    <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[620px] text-[12.5px] tabular-nums">
      <thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]"><th className="p-2 text-right">الصنف</th><th className="p-2">المبيعات</th><th className="p-2">مجمل الربح</th><th className="p-2">الهامش</th><th className="p-2">بعد المصروفات<Hint text="مجمل الربح ناقص نصيب الصنف من المصروفات التشغيلية بنسبة مبيعاته." /></th><th className="p-2">الحالة</th></tr></thead>
      <tbody>{rows.map(l => <FragmentRow key={l.name} l={l} max={max} open={open === l.name} toggle={() => setOpen(open === l.name ? null : l.name)} />)}</tbody>
    </table></div>
    {p.lines.length > 12 && <button type="button" onClick={() => setAll(!all)} className="mt-2 text-xs font-bold text-[var(--navy)] hover:underline">{all ? "عرض أقل" : `عرض كل الأصناف (${p.lines.length})`}</button>}
  </Card>;
}
function FragmentRow({ l, max, open, toggle }: { l: ProdLine; max: number; open: boolean; toggle: () => void }) {
  const [label, cls] = LEVEL[l.level];
  return <>
    <tr onClick={toggle} className={`cursor-pointer border-b border-[var(--border)] hover:bg-[var(--bg)] ${l.level === "loss" ? "bg-red-50/40" : ""}`}>
      <td className="max-w-[14rem] p-2 text-right"><div className="truncate font-semibold">{l.name}</div>
        <div className="mt-1 h-1.5 rounded-full bg-[var(--bg)]"><div className="h-1.5 rounded-full" style={{ width: `${Math.abs(l.gross) / max * 100}%`, background: l.gross < 0 ? C.red : C.teal }} /></div></td>
      <td className="p-2 text-center">{short(l.net)}</td>
      <td className={`p-2 text-center font-bold ${l.gross < 0 ? "text-red-700" : ""}`}>{short(l.gross)}</td>
      <td className="p-2 text-center">{l.margin === null ? "—" : pct(l.margin)}</td>
      <td className={`p-2 text-center ${l.after_opex < 0 ? "text-red-700" : "text-emerald-700"}`}>{short(l.after_opex)}</td>
      <td className="p-2 text-center"><span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${cls}`}>{label}</span></td>
    </tr>
    {open && <tr className="border-b border-[var(--border)] bg-[var(--bg)]"><td colSpan={6} className="p-3 text-[12px] leading-6">
      <div className="flex flex-wrap gap-x-5 gap-y-1"><span>الكمية <b>{Math.round(l.qty).toLocaleString("en-US")}</b></span>
        <span>متوسط سعر البيع <b>{l.price === null ? "—" : sar(l.price, 2)}</b></span><span>متوسط التكلفة <b>{l.cost === null ? "—" : sar(l.cost, 2)}</b></span>
        <span>نصيبه من المصروفات <b>{sar(l.opex_share)}</b></span><span>من مجمل ربح الشركة <b>{pct(l.profit_share)}</b></span></div>
      {l.why && <div className={`mt-1 font-bold ${l.level === "loss" ? "text-red-700" : l.level === "weak" ? "text-amber-800" : "text-[var(--muted)]"}`}>{l.why}</div>}
    </td></tr>}
  </>;
}

/* ─── which client earns money (collapsed) ─── */
function Clients({ d }: { d: AccData }) {
  const rows = d.salesByClient.filter(c => c.net > 0).slice().sort((a, b) => b.gross - a.gross);
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.map(r => Math.abs(r.gross)));
  return <details className="group rounded-2xl border border-[var(--border)] bg-white">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-4 font-extrabold text-[var(--navy)]">ربح كل عميل<span className="text-xs font-bold text-[var(--muted)] group-open:hidden">{rows.length} عميل · عرض</span></summary>
    <div className="space-y-1 px-4 pb-4">{rows.slice(0, 25).map(c => <div key={c.name} className="grid grid-cols-[minmax(0,10rem)_1fr_auto_auto] items-center gap-2 text-[12.5px]">
      <span className="truncate font-semibold" title={c.name}>{c.name}</span>
      <div className="h-2 rounded-full bg-[var(--bg)]"><div className="h-2 rounded-full" style={{ width: `${Math.abs(c.gross) / max * 100}%`, background: c.gross < 0 ? C.red : C.mint }} /></div>
      <b className={`tabular-nums ${c.gross < 0 ? "text-red-700" : ""}`}>{short(c.gross)}</b>
      <span className="w-12 text-left text-[11px] text-[var(--muted)]">{c.margin === null ? "—" : pct(c.margin)}</span>
    </div>)}</div>
  </details>;
}
