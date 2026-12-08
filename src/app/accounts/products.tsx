"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sendJson } from "@/lib/send-json";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import type { AccData, Tab } from "./AccountsHub";
import { sar, num, pct, C, Card, ExcelBtn, Hint, Kpi, MonthChart, Pill, Table } from "./kit";
import { ladder, maxDiscount, neededMargin, unitProfit, type ProductPrefs } from "@/lib/pricing";
import { ordersAr, summarizeOrder, type Cls, type Move, type OrderLine } from "@/lib/supply";
import type { SupplyData } from "@/lib/supply-data";
import { DiscountsCard } from "./discounts";

type X = (s: string) => string;
type P = AccData["pricing"][number];
const PSTAT: Record<string, [string, string]> = {
  loss: ["يُباع بخسارة", "bg-red-50 text-red-700 ring-red-200"], below_breakeven: ["لا يغطي المصروفات", "bg-orange-50 text-orange-700 ring-orange-200"],
  thin: ["أقل من السعر المستهدف", "bg-amber-50 text-amber-800 ring-amber-200"], healthy: ["سعر جيد", "bg-emerald-50 text-emerald-700 ring-emerald-200"],
  no_cost: ["بدون تكلفة", "bg-slate-100 text-slate-600 ring-slate-200"], dead_stock: ["مخزون راكد", "bg-violet-50 text-violet-700 ring-violet-200"],
  no_sales: ["بدون مبيعات", "bg-slate-50 text-slate-500 ring-slate-200"], legacy: ["صنف قديم", "bg-stone-100 text-stone-700 ring-stone-300"],
};
const MOVE: Record<Move, [string, string]> = {
  active: ["متحرك", "text-emerald-700"], new: ["جديد", "text-sky-700"], slow: ["بطيء", "text-amber-700"], dead: ["راكد", "text-violet-700"],
  legacy: ["قديم — حتى نفاد الرصيد", "text-stone-600"], idle: ["بلا حركة", "text-slate-500"],
};
const CLS: Record<Cls, string> = { A: "bg-emerald-600 text-white", B: "bg-sky-600 text-white", C: "bg-slate-300 text-slate-700" };
const ClsBadge = ({ c }: { c: Cls | null | undefined }) => c ? <span title={c === "A" ? "من الأصناف التي تصنع 80% من ربحك" : c === "B" ? "تصنع 15% من الربح" : "مساهمة صغيرة في الربح"} className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10.5px] font-bold ${CLS[c]}`}>{c}</span> : null;
const needsPrice = (p: P) => !p.legacy && ["loss", "below_breakeven", "thin"].includes(p.status);
const listLow = (p: P) => !p.legacy && p.list_price > 0 && p.list_suggested !== null && p.list_price < p.list_suggested * 0.99;
const put = (body: unknown) => sendJson("/api/admin/finance/supply", body)
  .then(async r => r.ok ? null : ((await r.json().catch(() => null))?.error || "تعذر الحفظ"));

/** «المنتجات والأسعار»: what to order this month, how to price a product, and every product's price, movement and stock. */
export function Products({ d, x, reload, go, subdomain }: { d: AccData; x: X; reload: () => void; go: (t: Tab) => void; subdomain: string }) {
  const [sup, setSup] = useState<SupplyData | null>(null);
  const [f, setF] = useState<string | null>(null);
  const [gm, setGm] = useState(d.settings.target_gross_margin), [nm, setNm] = useState(d.settings.target_net_margin);
  const [pick, setPick] = useState("");
  const orderRef = useRef<HTMLDivElement>(null), calcRef = useRef<HTMLDivElement>(null), tableRef = useRef<HTMLDivElement>(null);
  const loadSup = useCallback(() => fetch("/api/admin/finance/supply", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setSup(j)).catch(() => {}), []);
  useEffect(() => { void loadSup(); }, [loadSup]);
  const refresh = () => { reload(); void loadSup(); };

  const share = (d.pricing_basis?.expense_share ?? 0) / 100;
  // the saved shipping, discount and pack, with the commission the product's rep earns by his tiers (src/lib/commission-data.ts)
  const prefs = useMemo<Record<string, ProductPrefs>>(() => {
    const own = sup?.cfg.prefs || d.settings.prefs || {}, live = d.settings.prefs || {};
    return Object.fromEntries([...new Set([...Object.keys(own), ...Object.keys(live)])].map(k => [k, { ...own[k], comm: live[k]?.comm || 0 }]));
  }, [sup, d.settings.prefs]);
  const byKey = useMemo(() => new Map((sup?.order.lines || []).map(l => [l.key, l])), [sup]);
  const rows = useMemo(() => d.pricing.map(p => {
    const L = p.avg_cost === null ? null : ladder(p.avg_cost, share, { gross: gm, net: nm }, prefs[p.key]);
    const o = byKey.get(p.key);
    return { ...p, live: L?.target ?? null, live_list: L?.list ?? null, cls: o?.cls ?? null, move: o?.move ?? (p.legacy ? "legacy" : null) as Move | null };
  }), [d.pricing, share, gm, nm, prefs, byKey]);

  const stockValue = rows.reduce((s, p) => s + Math.max(0, p.stock_value || 0), 0);
  const monthlyCost = rows.reduce((s, p) => s + (p.legacy ? 0 : p.monthly_pace * (p.avg_cost || 0)), 0);
  const stuck = rows.filter(p => (p.legacy || p.status === "dead_stock" || p.move === "dead") && (p.stock_value || 0) > 0);
  const stuckV = stuck.reduce((s, p) => s + (p.stock_value || 0), 0);
  const FILTERS: Record<string, [string, (p: (typeof rows)[number]) => boolean]> = {
    price: ["سعرها يحتاج مراجعة", needsPrice], list: ["سعر القائمة في دفترة أقل من المقترح", listLow],
    stock: ["قديمة أو راكدة", p => stuck.includes(p)], order: ["في طلب الشهر", p => (byKey.get(p.key)?.qty || 0) > 0],
    nocost: ["بدون تكلفة", p => p.status === "no_cost"],
  };
  const shown = f ? rows.filter(FILTERS[f][1]) : rows;
  const showF = (k: string) => { setF(k); tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const price = (k: string) => { setPick(k); calcRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  return <div className="space-y-4">
    <StartBar d={d} onSaved={refresh} />
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Kpi label={`طلب ${sup?.label || "الشهر"}`} icon="send" color={C.teal} value={sup ? sar(sup.order.total) : "…"}
        sub={sup ? sup.approved ? `معتمد · ${sup.approved.lines.length} صنف` : `${sup.order.count} صنف · ${sup.order.suppliers.length} مورد` : "جارٍ الحساب"} onClick={() => orderRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} />
      <Kpi label="أصناف سعرها يحتاج مراجعة" icon="products" color={C.orange} value={String(rows.filter(needsPrice).length)} tone={rows.some(p => p.status === "loss") ? "bad" : undefined}
        sub={`${rows.filter(p => p.status === "loss").length} بخسارة · ${rows.filter(listLow).length} سعر قائمتها أقل من المقترح`} onClick={() => showF("price")} />
      <Kpi label="أموال في مخزون قديم أو راكد" icon="wallet" color={C.violet} value={sar(stuckV)} sub={`${stuck.length} صنف — يُباع ولا يُطلب`} onClick={() => showF("stock")} />
      <Kpi label="قيمة المخزون بالتكلفة" icon="reports" color={C.blue} value={sar(stockValue)}
        sub={monthlyCost > 0 ? `يكفي نحو ${num(stockValue / monthlyCost, 1)} شهر بمعدل البيع الحالي` : "لا يوجد معدل بيع بعد"} />
    </div>

    <div ref={orderRef} className="scroll-mt-4"><Order sup={sup} onChange={refresh} /></div>
    <Plan sup={sup} />
    <div ref={calcRef} className="scroll-mt-4"><PriceOne d={d} rows={rows} share={share} gm={gm} nm={nm} setGm={setGm} setNm={setNm} pick={pick} setPick={setPick} prefs={prefs} onSaved={refresh} /></div>
    <DiscountsCard from={d.period.from} to={d.period.to} sub={subdomain} />
    <Guard d={d} sub={subdomain} />

    <div ref={tableRef} className="flex scroll-mt-4 flex-wrap items-center gap-1.5">
      <button type="button" onClick={() => setF(null)} className={`rounded-full px-3 py-1.5 text-xs font-bold ${!f ? "bg-[var(--navy)] text-white" : "bg-white ring-1 ring-[var(--border)]"}`}>كل الأصناف ({rows.length})</button>
      {Object.entries(FILTERS).map(([k, [l, fn]]) => { const n = rows.filter(fn).length; return n ? <button key={k} type="button" onClick={() => setF(f === k ? null : k)} className={`rounded-full px-3 py-1.5 text-xs font-bold ${f === k ? "bg-[var(--navy)] text-white" : "bg-white ring-1 ring-[var(--border)]"}`}>{l} ({n})</button> : null; })}
      <span className="mr-auto" /><ExcelBtn href={x("pricing")} label="الأسعار وطلب الشهر Excel" />
    </div>
    <Card>
      <Table rows={shown} rowKey={r => r.key} search={r => `${r.name} ${r.code} ${r.last_supplier}`} initialSort={["revenue", -1]} max={80} cols={[
        { key: "name", label: "الصنف", className: "max-w-60 text-right", render: r => <span className="flex items-center gap-1.5"><ClsBadge c={r.cls} /><b className="truncate" dir="auto">{r.name}</b></span> },
        { key: "move", label: "الحركة", hint: "متحرك، جديد (أول حركة خلال 45 يوماً)، بطيء (رصيده يكفي أكثر من 4 أشهر)، راكد (لم يُبَع منذ 60 يوماً)، قديم (لا حركة منذ بداية بيانات الأصناف: يُباع حتى نفاد رصيده).",
          value: r => r.move || "", render: r => r.move ? <span className={`text-xs font-bold ${MOVE[r.move][1]}`}>{MOVE[r.move][0]}</span> : "—" },
        { key: "avg_cost", label: "التكلفة", hint: "متوسط سعر الشراء المرجّح (قبل الضريبة). السهم = آخر سعر شراء أعلى من المتوسط.",
          render: r => <span>{sar(r.avg_cost, 2)}{r.cost_rise !== null && r.cost_rise > 3 && <span className="block text-[10px] font-bold text-red-700">▲ آخر شراء +{num(r.cost_rise, 1)}%</span>}</span> },
        { key: "realized_price", label: "البيع الفعلي", hint: "متوسط سعر البيع بعد الخصومات في الفترة المختارة.", render: r => r.realized_price === null ? "—" : <b className={r.avg_cost !== null && r.realized_price < r.avg_cost ? "text-red-700" : ""}>{sar(r.realized_price, 2)}</b> },
        { key: "margin", label: "الهامش", render: r => r.margin === null ? "—" : <b className={r.margin < 0 ? "text-red-700" : r.margin < gm ? "text-amber-700" : "text-emerald-700"}>{pct(r.margin)}</b> },
        { key: "breakeven_price", label: "التعادل", hint: "أقل سعر يغطي التكلفة ونصيب الصنف من المصروفات المتوقعة.", render: r => sar(r.breakeven_price, 2) },
        { key: "live", label: "المستهدف", hint: "السعر الذي يحقق هامشك المستهدف (قبل خصم العميل).", render: r => r.live === null ? "—" : <b className="text-[var(--sky-deep)]">{sar(r.live, 0)}</b> },
        { key: "list_price", label: "القائمة", hint: "سعر القائمة في دفترة. البرتقالي = أقل من سعر القائمة المقترح (المستهدف بعد احتساب أقصى خصم).",
          render: r => r.list_price ? <span className={listLow(r) ? "font-bold text-orange-700" : ""}>{sar(r.list_price)}{listLow(r) && <span className="block text-[10px]">المقترح {sar(r.list_suggested)}</span>}</span> : "—" },
        { key: "maxdisc", label: "أقصى خصم", hint: "أكبر خصم من سعر القائمة مع بقاء السعر عند المستهدف. الرقم الصغير: الخصم الذي يبدأ عنده البيع بخسارة.",
          value: r => maxDiscount(r.list_price, r.live), render: r => { const t = maxDiscount(r.list_price, r.live), l = maxDiscount(r.list_price, r.landed_cost); return t === null ? "—" : <span><b className={t <= 0 ? "text-red-700" : t < 10 ? "text-amber-700" : "text-emerald-700"}>{pct(t)}</b>{l !== null && <span className="block text-[10px] text-[var(--muted)]">خسارة بعد {pct(l)}</span>}</span>; } },
        { key: "monthly_pace", label: "يُباع شهرياً", hint: `متوسط آخر ${d.pricing_basis?.pace_days ?? 90} يوماً (منذ ${d.pricing_basis?.pace_from ?? ""}).`, render: r => r.monthly_pace > 0 ? num(r.monthly_pace, 1) : "—" },
        { key: "stock", label: "المخزون", render: r => r.stock ? <span className={r.stock < 0 ? "font-bold text-red-700" : ""}>{num(r.stock)}{r.months_cover !== null && !r.legacy && <span className="block text-[10px] text-[var(--muted)]">يكفي {num(r.months_cover, 1)} شهر</span>}</span> : <span className="text-red-700">0</span> },
        { key: "status", label: "الحالة", render: r => <Pill text={PSTAT[r.status]?.[0] || r.status} cls={PSTAT[r.status]?.[1] || ""} /> },
      ]} expand={r => <Detail r={r} o={byKey.get(r.key)} go={go} onPrice={() => price(r.key)} />} />
    </Card>
  </div>;
}

/** The date product data counts from. */
function StartBar({ d, onSaved }: { d: AccData; onSaved: () => void }) {
  const toast = useToast(); const b = d.pricing_basis;
  const [edit, setEdit] = useState<string | null>(null);
  async function save(v: string) { const e = await put({ products_start: v }); if (e) toast(e, "error"); else { toast(v ? `بيانات الأصناف من ${v}` : "بيانات الأصناف من أول فاتورة", "success"); setEdit(null); onSaved(); } }
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-[var(--sky-light)] px-4 py-2.5 text-[12.5px]">
    {edit === null ? <button type="button" onClick={() => setEdit(b?.products_start || "")} className="font-bold text-[var(--navy)] hover:underline">
      بيانات الأصناف من {b?.products_start || "أول فاتورة"}<Hint text="الأصناف التي لم تُبَع أو تُشترَ منذ هذا التاريخ تُعدّ قديمة: تظهر ما دام لها رصيد، ولا تُقترح في طلب الشهر، وتختفي عند نفاد رصيدها. ومعدل البيع يُحسب منذ هذا التاريخ." /></button>
      : <span className="flex items-center gap-2"><input type="date" value={edit} onChange={e => setEdit(e.target.value)} className="rounded-lg border border-[var(--border)] bg-white px-2 py-1" dir="ltr" />
        <button type="button" onClick={() => void save(edit)} className="rounded-lg bg-[var(--navy)] px-3 py-1 text-xs font-bold text-white">حفظ</button>
        <button type="button" onClick={() => setEdit(null)} className="text-xs text-[var(--muted)]">إلغاء</button></span>}
    <span className="text-[var(--muted)]">نصيب كل بيع من المصروفات المتوقعة <b className="text-[var(--ink)]">{pct(b?.expense_share)}</b> · الهامش المطلوب <b className="text-[var(--ink)]">{pct(b?.needed)}</b>
      <Hint text="نصيب المصروفات = المصروفات الشهرية المتوقعة (من صفحة «الأرباح والسيولة») ÷ متوسط المبيعات الشهرية. الهامش المطلوب = الأعلى بين هامش مجمل الربح المستهدف، ونصيب المصروفات + صافي الربح المستهدف." /></span>
  </div>;
}

/* ═══════════ طلب الشهر ═══════════ */
function Order({ sup, onChange }: { sup: SupplyData | null; onChange: () => void }) {
  const toast = useToast();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { setQty({}); }, [sup]);
  const lines = useMemo(() => sup ? sup.order.lines.map(l => l.key in qty ? { ...l, qty: qty[l.key], total: l.unit === null ? 0 : Math.round(qty[l.key] * l.unit * 100) / 100 } : l) : [], [sup, qty]);
  const sum = useMemo(() => sup ? summarizeOrder(lines as OrderLine[], { ...sup.cfg }) : null, [sup, lines]);
  if (!sup || !sum) return <div className="h-48 animate-pulse rounded-2xl bg-white" />;
  const edited = Object.keys(qty).length > 0;
  const save = async (body: unknown, ok: string) => { setBusy(true); const e = await put(body); setBusy(false); if (e) toast(e, "error"); else { toast(ok, "success"); onChange(); } };
  const cfg = sup.cfg, se = sup.seasons, cash = sup.cash;
  const peak = se.factors.reduce((a, f) => f.factor > a.factor ? f : a, se.factors[0]);
  const approve = () => save({ approve: { month: sup.month, lines: lines.map(l => ({ key: l.key, qty: l.qty })) } }, "اعتُمد طلب الشهر");

  return <Card title={`طلب ${sup.label}`} hint="طلب الشهر هو ما تطلبه «خطة الشراء» هذا الشهر: يُطلب الصنف قبل نفاد رصيده بمدة توريد مورده، بكمية تغطي أشهر التغطية بعد وصوله، مقرّبة لحجم العبوة. طلب كل شهر = معدل البيع منذ بداية بيانات الأصناف × وزن موسم الشهر (أو ما كتبته لذلك الشهر في توقع السيولة)، أو التزام العيادات إن كان أكبر، + العينات المخططة. الأصناف القديمة والراكدة لا تُطلب."
    right={sup.approved ? <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">✓ معتمد {sup.approved.at}</span> : null}>
    <div className="mb-3 flex flex-wrap items-end gap-3 rounded-2xl bg-[var(--bg)] p-3 text-xs">
      <label className="block"><span className="font-bold">أشهر التغطية بعد الوصول</span>
        <select value={cfg.cover} onChange={e => void save({ cfg: { cover: Number(e.target.value) } }, "حُفظت مدة التغطية")} className="mt-1 block rounded-lg border border-[var(--border)] bg-white px-2 py-1.5 text-sm">
          {[1, 1.5, 2, 3, 4].map(v => <option key={v} value={v}>{v} شهر</option>)}</select></label>
      <label className="block"><span className="font-bold">مدة التوريد المعتادة</span>
        <span className="mt-1 flex items-center gap-1"><input type="number" min={0} max={120} defaultValue={cfg.lead} key={cfg.lead} onBlur={e => Number(e.target.value) !== cfg.lead && void save({ cfg: { lead: Number(e.target.value) } }, "حُفظت مدة التوريد")} className="w-16 rounded-lg border border-[var(--border)] bg-white px-2 py-1.5 text-sm" dir="ltr" />يوماً</span></label>
      <label className="flex items-center gap-2 pb-1.5"><input type="checkbox" checked={cfg.samples} onChange={e => void save({ cfg: { samples: e.target.checked } }, "حُفظ")} className="accent-[var(--sky)]" />العينات تُصرف من نفس المخزون</label>
      <div className="mr-auto max-w-md leading-5 text-[var(--muted)]">
        المواسم: أعلى شهر <b className="text-[var(--ink)]">{peak.label} ×{peak.factor}</b> من معدل البيع{se.typed ? ` · ${se.typed} أشهر من توقعك في توقع السيولة` : ""} <Link href="/?tab=summary#goal" className="font-bold text-[var(--navy)] hover:underline">أوزان المواسم في هدف السنة ‹</Link>
        <span className="block">{sup.sources.deals ? `يشمل التزامات ${sup.sources.deals} اتفاقية عيادة` : "لا توجد اتفاقيات عيادات جارية"}{cfg.samples && sup.sources.samples ? ` · وعينات ${sup.sources.samples} صنف` : ""}</span>
      </div>
    </div>

    {cash && sum.total > 0 && <div className={`mb-3 rounded-2xl px-4 py-2.5 text-[12.5px] leading-6 ${cash.ok ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
      يُدفع الطلب في <b>{cash.month}</b> حسب مدة سداد الموردين، والرصيد المتوقع آخر ذلك الشهر مع مشتريات الخطة كلها <b>{sar(cash.balance)}</b>
      {cash.ok ? " — فوق الحد الآمن." : ` — أقل من الحد الآمن ${sar(cash.floor)}: انظر «خطة الشراء» أسفله لما يمكن تأجيله.`}
    </div>}

    {sup.approved && <Received a={sup.approved} />}

    {!sum.suppliers.length ? <div className="rounded-2xl bg-emerald-50 p-6 text-center text-sm font-bold text-emerald-800">✓ المخزون يكفي لكل الأصناف المتحركة — لا يلزم طلب هذا الشهر</div>
      : <div className="space-y-3">{sum.suppliers.map(s => <div key={s.supplier} className="rounded-2xl border border-[var(--border)]">
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
          <b className="text-[13px] text-[var(--navy)]" dir="auto">{s.supplier}</b>
          <span className="flex items-center gap-1 text-[var(--muted)]">توريد خلال<input type="number" min={0} max={120} defaultValue={s.lead} key={`${s.supplier}-${s.lead}`} onBlur={e => Number(e.target.value) !== s.lead && void save({ supplier_lead: { [s.supplier]: e.target.value } }, "حُفظت مدة توريد المورد")} className="w-14 rounded-md border border-[var(--border)] bg-white px-1.5 py-0.5 text-center" dir="ltr" />يوماً</span>
          <span className="mr-auto font-bold">{num(s.units)} وحدة · {sar(s.total)}</span>
          <a href={`/api/admin/finance/supply/export?supplier=${encodeURIComponent(s.supplier)}`} className="rounded-lg bg-emerald-50 px-2 py-1 font-bold text-emerald-700 ring-1 ring-emerald-200">Excel</a>
        </div>
        <table className="w-full text-xs"><thead className="text-[var(--muted)]"><tr>
          <th className="p-2 text-right">الصنف</th><th className="p-2">الرصيد</th><th className="p-2">يُباع شهرياً</th><th className="p-2">المتوقع الشهر القادم</th><th className="p-2">الكمية</th><th className="p-2">سعر الوحدة</th><th className="p-2">القيمة</th><th className="p-2">ينفد الرصيد</th><th className="p-2">يكفي بعد الوصول</th>
        </tr></thead><tbody className="divide-y divide-[var(--border)]">{s.lines.map(l => <tr key={l.key}>
          <td className="max-w-72 p-2 text-right"><span className="flex items-center gap-1.5"><ClsBadge c={l.cls} /><b className="truncate" dir="auto">{l.name}</b></span><span className="block text-[10.5px] text-[var(--muted)]">{l.why}</span></td>
          <td className="p-2 text-center">{num(l.stock)}</td><td className="p-2 text-center">{num(l.pace, 1)}</td>
          <td className="p-2 text-center font-bold">{num(l.demand, 1)}{(l.deal_qty > l.growth_qty || l.sample_qty > 0) && <span className="block text-[10px] font-normal text-[var(--muted)]">{l.deal_qty > l.growth_qty ? `عيادات ${l.deal_qty}` : ""}{l.sample_qty ? ` عينات ${l.sample_qty}` : ""}</span>}</td>
          <td className="p-2 text-center"><input type="number" min={0} step={l.pack} value={l.qty} onChange={e => setQty(q => ({ ...q, [l.key]: Math.max(0, Math.round(Number(e.target.value) || 0)) }))} className={`w-20 rounded-lg border px-2 py-1 text-center font-bold ${l.key in qty ? "border-amber-400 bg-amber-50" : "border-[var(--border)]"}`} dir="ltr" /></td>
          <td className="p-2 text-center">{l.unit === null ? <span className="text-red-700">بدون سعر</span> : sar(l.unit, 2)}</td>
          <td className="p-2 text-center font-bold">{sar(l.total)}</td>
          <td className="p-2 text-center">{l.run_out ?? "—"}{l.plan[0]?.short_days > 0 && l.plan[0].m === sup.month && <span className="block text-[10px] font-bold text-red-700">ينقص {l.plan[0].short_days} يوماً قبل الوصول</span>}</td>
          <td className="p-2 text-center">{l.demand > 0 ? `${num((Math.max(0, l.stock) + l.qty) / l.demand, 1)} شهر` : "—"}</td>
        </tr>)}</tbody></table>
      </div>)}</div>}

    {sum.suppliers.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-3">
      <span className="text-sm">الإجمالي <b className="text-[var(--navy)]">{sar(sum.total)}</b> · {sum.count} صنف{sum.no_cost ? <span className="text-red-700"> · {sum.no_cost} بدون سعر شراء</span> : ""}</span>
      {edited && <button type="button" onClick={() => setQty({})} className="text-xs font-bold text-[var(--muted)] hover:underline">ارجع للكميات المقترحة</button>}
      <span className="mr-auto" />
      {sup.approved && <button type="button" disabled={busy} onClick={() => void save({ unapprove: sup.month }, "أُلغي الاعتماد")} className="rounded-xl px-3 py-2 text-xs font-bold text-[var(--muted)] ring-1 ring-[var(--border)]">إلغاء الاعتماد</button>}
      <button type="button" disabled={busy} onClick={() => void approve()} className="rounded-xl bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{sup.approved ? "حدّث الطلب المعتمد" : "اعتمد طلب الشهر"}</button>
    </div>}
  </Card>;
}

/* ═══════════ خطة الشراء ═══════════ */
function Plan({ sup }: { sup: SupplyData | null }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!sup) return null;
  const { plan, cash_plan: cp, season } = sup, total = plan.reduce((t, p) => t + p.total, 0);
  const chart = cp.rows.map(r => ({ m: r.m, label: r.label, purchases: Math.round(r.purchases), base: Math.round(r.base), balance: Math.round(r.balance) }));
  const sel = plan.find(p => p.m === open) || null;
  return <Card title="خطة الشراء — ١٢ شهراً" hint="ما يُطلب كل شهر بحسب سرعة بيع كل صنف ومواسمه ومدة توريد مورده. القيم بسعر الشراء الأخير دون الضريبة. الرصيد «مع الخطة» يحسبه توقع السيولة نفسه بعد أن يُضاف إليه ما تزيد به مشتريات الخطة (مع الضريبة، في شهر سدادها) على البضاعة التي يفترضها من المبيعات؛ والشهر الذي تشتري فيه الخطة أقل لا يُحتسب توفيرًا. ولا يتغير توقعك المحفوظ.">
    {season && season.total > 0 && <div className="mb-3 rounded-2xl bg-sky-50 px-4 py-2.5 text-[12.5px] leading-6 text-sky-950">
      <b>{season.label}</b> يبدأ {season.start} (بعد {season.days_away} يوماً). الخطة تطلب قبله {ordersAr(season.count)} بقيمة <b>{sar(season.total)}</b>، {season.count === 1 ? "في" : season.count === 2 ? "أولهما في" : "أولها في"} <b>{season.first}</b>.
    </div>}
    <div className="mb-3 grid gap-3 sm:grid-cols-3">
      <Kpi icon="products" label="مشتريات الـ١٢ شهراً" value={sar(total)} />
      <Kpi icon="wallet" label="أدنى رصيد مع الخطة" value={sar(cp.lowest.balance)} sub={cp.lowest.label} />
      <Kpi icon="check" tone={cp.below ? "bad" : "good"} label="السيولة" value={cp.below ? `تنقص ${sar(cp.below.short)}` : "تكفي"} sub={cp.below ? `في ${cp.below.label}، تحت الحد الآمن ${sar(cp.floor)}` : `فوق الحد الآمن ${sar(cp.floor)} كل الأشهر`} />
    </div>
    {cp.below && <div className="mb-3 rounded-2xl bg-amber-50 px-4 py-2.5 text-[12.5px] leading-6 text-amber-900">
      ينزل الرصيد مع الخطة عن الحد الآمن في <b>{cp.below.label}</b>. {cp.deferrable.count ? <>يمكن تأجيل {ordersAr(cp.deferrable.count)} من أصناف الفئة C بقيمة {sar(cp.deferrable.total)} تُدفع قبله، </> : null}أو تقسيم أكبر طلب قبله على شهرين، أو جرّب ضخًّا في «ماذا لو» من صفحة الربح والنقدية.
    </div>}
    <MonthChart data={chart} series={[{ key: "purchases", label: "مشتريات الخطة", color: C.amber }, { key: "base", label: "الرصيد بافتراض التوقع", color: C.mint }, { key: "balance", label: "الرصيد مع الخطة", color: C.teal }]} onPick={m => setOpen(open === m ? null : m)} height={170} />
    <div className="mt-3 overflow-x-auto"><table className="w-full text-xs"><thead className="text-[var(--muted)]"><tr>
      <th className="p-2 text-right">الشهر</th><th className="p-2">الطلبات</th><th className="p-2">المشتريات</th><th className="p-2">تُدفع (مع الضريبة)</th><th className="p-2">بضاعة يفترضها التوقع</th><th className="p-2">الرصيد مع الخطة</th><th className="p-2 text-right">الموردون</th>
    </tr></thead><tbody className="divide-y divide-[var(--border)]">{plan.map((p, t) => { const r = cp.rows[t]; return <tr key={p.m} onClick={() => setOpen(open === p.m ? null : p.m)} className={`cursor-pointer hover:bg-[var(--bg)] ${open === p.m ? "bg-[var(--bg)]" : ""}`}>
      <td className="p-2 text-right font-bold">{r.label}</td>
      <td className="p-2 text-center">{p.items.length || "—"}{p.short > 0 && <span className="block text-[10px] font-bold text-red-700">{p.short} ينقص قبل وصوله</span>}</td>
      <td className="p-2 text-center font-bold">{p.total ? sar(p.total) : "—"}</td>
      <td className="p-2 text-center">{r.paid ? sar(r.paid) : "—"}</td><td className="p-2 text-center text-[var(--muted)]">{sar(r.assumed)}</td>
      <td className={`p-2 text-center font-bold ${r.balance < cp.floor ? "text-red-700" : ""}`}>{sar(r.balance)}</td>
      <td className="p-2 text-right text-[var(--muted)]">{p.suppliers.slice(0, 3).map(x => x.supplier).join("، ")}{p.suppliers.length > 3 ? ` و${p.suppliers.length - 3} آخرون` : ""}</td>
    </tr>; })}</tbody></table></div>
    {sel && sel.items.length > 0 && <div className="mt-3 rounded-2xl border border-[var(--border)] p-3">
      <b className="text-[13px] text-[var(--navy)]">طلبات {cp.rows.find(r => r.m === sel.m)?.label}</b>
      <table className="mt-2 w-full text-xs"><thead className="text-[var(--muted)]"><tr><th className="p-1.5 text-right">الصنف</th><th className="p-1.5">المورد</th><th className="p-1.5">يُطلب في</th><th className="p-1.5">يصل</th><th className="p-1.5">الكمية</th><th className="p-1.5">القيمة</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{sel.items.map((i, k) => <tr key={`${i.key}${k}`}>
          <td className="p-1.5 text-right"><span className="flex items-center gap-1.5"><ClsBadge c={i.cls} /><b dir="auto">{i.name}</b></span></td><td className="p-1.5 text-center" dir="auto">{i.supplier}</td>
          <td className="p-1.5 text-center">{i.day}</td><td className="p-1.5 text-center">{i.arrive}{i.short_days > 0 && <span className="block text-[10px] font-bold text-red-700">بعد نفاده بـ{i.short_days} يوماً</span>}</td>
          <td className="p-1.5 text-center font-bold">{num(i.qty)}</td><td className="p-1.5 text-center">{sar(i.total)}</td>
        </tr>)}</tbody></table>
    </div>}
  </Card>;
}

function Received({ a }: { a: NonNullable<SupplyData["approved"]> }) {
  const done = a.lines.filter(l => l.done).length;
  return <details className="mb-3 rounded-2xl bg-emerald-50/60 px-4 py-2.5 text-xs ring-1 ring-emerald-100">
    <summary className="cursor-pointer font-bold text-emerald-900">الطلب المعتمد ({sar(a.total)}): وصل {done} من {a.lines.length} صنف حسب فواتير الشراء في دفترة منذ {a.at}</summary>
    <div className="mt-2 space-y-1">{a.lines.map(l => <div key={l.key} className="flex items-center gap-3"><b className="min-w-0 flex-1 truncate" dir="auto">{l.name}</b><span className="text-[var(--muted)]">{l.supplier}</span>
      <span>طُلب {num(l.qty)}</span><span className={l.done ? "font-bold text-emerald-700" : l.got > 0 ? "text-amber-700" : "text-[var(--muted)]"}>{l.done ? "✓ وصل" : l.got > 0 ? `وصل ${num(l.got)}، باقٍ ${num(l.left)}` : "لم يصل"}</span></div>)}</div>
  </details>;
}

/* ═══════════ تسعير صنف ═══════════ */
function F({ l, v, set, s, h }: { l: string; v: number; set: (n: number) => void; s: string; h?: string }) {
  return <label className="block"><span className="text-[11.5px] font-bold">{l}{h && <Hint text={h} />}</span>
    <span className="mt-1 flex items-center rounded-xl border border-[var(--border)] bg-white"><input type="number" min={0} value={Number.isFinite(v) ? v : ""} onChange={e => set(Math.max(0, Number(e.target.value)))} dir="ltr" className="min-w-0 flex-1 rounded-xl bg-transparent px-3 py-2 text-sm font-bold" /><span className="px-2 text-[11px] text-[var(--muted)]">{s}</span></span></label>;
}
function PriceOne({ d, rows, share, gm, nm, setGm, setNm, pick, setPick, prefs, onSaved }: { d: AccData; rows: Array<P & { live: number | null }>; share: number; gm: number; nm: number;
  setGm: (n: number) => void; setNm: (n: number) => void; pick: string; setPick: (k: string) => void; prefs: Record<string, ProductPrefs>; onSaved: () => void }) {
  const toast = useToast();
  const opts = useMemo(() => rows.filter(p => p.avg_cost !== null && !p.legacy).sort((a, b) => a.name.localeCompare(b.name, "ar")), [rows]);
  const p = rows.find(r => r.key === pick) || null;
  const [cost, setCost] = useState(0), [extra, setExtra] = useState(0), [comm, setComm] = useState(0), [disc, setDisc] = useState(10), [pack, setPack] = useState(1);
  const [try_, setTry] = useState(0), [qty, setQty] = useState(0);
  useEffect(() => {
    if (!p) return; const q = prefs[p.key] || {};
    setCost(p.avg_cost || 0); setExtra(q.extra || 0); setComm(q.comm || 0); setDisc(q.disc ?? 10); setPack(q.pack || 1);
    setTry(p.list_price || ladder(p.avg_cost || 0, share, { gross: gm, net: nm }, q).list || 0); setQty(Math.round(p.monthly_pace) || 0);
  }, [pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = { gross: gm, net: nm }, { capped } = neededMargin(share, t);
  const L = cost > 0 ? ladder(cost, share, t, { extra, comm, disc }) : null;
  const saved = p ? prefs[p.key] || {} : {};
  const changedPrefs = !!p && (extra !== (saved.extra || 0) || disc !== (saved.disc ?? 10) || pack !== (saved.pack || 1));
  const changedT = gm !== d.settings.target_gross_margin || nm !== d.settings.target_net_margin;
  async function saveT() { const r = await sendJson("/api/admin/finance/settings", { target_gross_margin: gm, target_net_margin: nm }); if (!r.ok) toast("تعذر الحفظ", "error"); else { toast("حُفظ الهامشان المستهدفان", "success"); onSaved(); } }
  async function saveP() { const e = await put({ prefs: { [p!.key]: { extra, disc, pack } } }); if (e) toast(e, "error"); else { toast("حُفظت إعدادات الصنف", "success"); onSaved(); } }
  const steps = L ? [
    { k: "التكلفة الواصلة", v: L.landed, c: "bg-slate-100 text-slate-700", h: "سعر الشراء + الشحن والجمارك." },
    { k: "التعادل", v: L.breakeven, c: "bg-red-50 text-red-700", h: "أقل سعر يغطي التكلفة والعمولة ونصيب الصنف من المصروفات. ما دونه خسارة." },
    { k: "السعر المستهدف", v: L.target, c: "bg-amber-50 text-amber-800", h: `يحقق هامش ${Math.round(neededMargin(share, t).needed * 100)}% بعد العمولة. هذا أقل سعر يجب أن يصل إليه البيع بعد الخصم.` },
    { k: "سعر القائمة المقترح", v: L.list, c: "bg-emerald-50 text-emerald-700", h: `المستهدف ÷ (1 − ${disc}% أقصى خصم)، مقرّباً لأعلى 5.` },
  ] : [];
  const profit = L && try_ > 0 ? unitProfit(try_ * (1 - disc / 100), L.landed, share, comm) : null;

  return <Card title="تسعير صنف" hint="اختر صنفاً أو أدخل تكلفة صنف جديد. المعادلة نفسها تحسب الأسعار في الجدول وحالة كل صنف وحماية السعر وملف Excel. الأسعار قبل الضريبة.">
    <div className="mb-4 grid grid-cols-1 gap-4 rounded-2xl bg-[var(--bg)] p-3 lg:grid-cols-3">
      <label className="block"><span className="flex justify-between text-xs font-bold"><span>هامش مجمل الربح المستهدف</span><b className="text-[var(--navy)]">{gm}%</b></span><input type="range" min={10} max={80} value={gm} onChange={e => setGm(Number(e.target.value))} className="mt-2 w-full accent-[var(--sky)]" /></label>
      <label className="block"><span className="flex justify-between text-xs font-bold"><span>صافي الربح المستهدف</span><b className="text-[var(--navy)]">{nm}%</b></span><input type="range" min={0} max={40} value={nm} onChange={e => setNm(Number(e.target.value))} className="mt-2 w-full accent-[var(--sky)]" /></label>
      <div className="text-[12px] leading-5">كل صنف يجب أن يُباع بـ<b> التكلفة × {(1 / Math.max(0.1, 1 - neededMargin(share, t).needed)).toFixed(2)}</b> على الأقل.
        {capped && <span className="block text-amber-800">نصيب المصروفات كبير؛ لذلك سُقف الهامش المطلوب عند 70%. الحل: زيادة حجم المبيعات أو خفض المصروفات.</span>}
        {changedT && <button type="button" onClick={() => void saveT()} className="mt-1 rounded-lg bg-[var(--navy)] px-3 py-1 text-xs font-bold text-white">احفظ كأهداف ثابتة</button>}</div>
    </div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
      <label className="col-span-2 block"><span className="text-[11.5px] font-bold">الصنف</span><select value={pick} onChange={e => { setPick(e.target.value); if (!e.target.value) { setCost(0); setExtra(0); setComm(0); setDisc(10); setPack(1); setTry(0); setQty(0); } }} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"><option value="">صنف جديد (أدخل التكلفة)</option>{opts.map(o => <option key={o.key} value={o.key}>{o.name}</option>)}</select></label>
      <F l="تكلفة الشراء للوحدة" v={cost} set={setCost} s="ر.س" h="قبل الضريبة. عند اختيار صنف تُعبّأ بمتوسط سعر الشراء من دفترة." />
      <F l="شحن وجمارك" v={extra} set={setExtra} s="%" />
      <F l="عمولة المندوب" v={comm} set={setComm} s="%" h="ما يكسبه مندوب الصنف بشرائح العمولة في آخر 3 أشهر، كنسبة من مبيعاته. للتجربة هنا فقط؛ تُضبط الشرائح من تبويب «العمولات»." />
      <F l="أقصى خصم للعميل" v={disc} set={setDisc} s="%" />
    </div>
    {p && p.last_cost !== null && p.cost_rise !== null && p.cost_rise > 3 && <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-800">آخر سعر شراء {sar(p.last_cost, 2)} أعلى من المتوسط بـ {num(p.cost_rise, 1)}%. إذا استمر، سعّر على آخر سعر: <button type="button" onClick={() => setCost(p.last_cost!)} className="font-bold underline">استخدم آخر سعر</button></div>}
    {L && <>
      <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">{steps.map((s, i) => <div key={s.k} className={`relative rounded-2xl p-3 ${s.c}`}>
        <span className="text-[11px] font-bold">{i + 1}. {s.k}<Hint text={s.h} /></span><b className="block text-lg">{sar(s.v, 2)}</b>
        {i === 3 && <span className="text-[10.5px]">شامل الضريبة {sar(s.v === null ? null : s.v * 1.15, 2)}</span>}
      </div>)}</div>
      {p && <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[11.5px] text-[var(--muted)]">
        <span>سعر القائمة في دفترة: <b className={L.list !== null && p.list_price > 0 && p.list_price < L.list * 0.99 ? "text-orange-700" : "text-[var(--ink)]"}>{p.list_price ? sar(p.list_price) : "غير محدد"}</b></span>
        <span>البيع الفعلي: <b className="text-[var(--ink)]">{sar(p.realized_price, 2)}</b></span>
        <span>أقل سعر بيع في دفترة: <b className={p.min_price !== null && L.target !== null && p.min_price > 0 && p.min_price < L.target ? "text-orange-700" : "text-[var(--ink)]"}>{p.min_price ? sar(p.min_price) : "غير محدد"}</b>{p.min_price !== null && L.target !== null && p.min_price > 0 && p.min_price < L.target && " — أقل من المستهدف: ارفعه في دفترة"}</span>
      </div>}
      <div className="mt-3 flex flex-wrap items-end gap-3 rounded-2xl bg-[var(--sky-light)] p-3 text-[12.5px] leading-6">
        <div className="w-36"><F l="جرّب سعر قائمة" v={try_} set={setTry} s="ر.س" /></div>
        <div className="w-32"><F l="الكمية شهرياً" v={qty} set={setQty} s="وحدة" h="تُعبّأ بمعدل بيع الصنف الحالي." /></div>
        {try_ > 0 && profit !== null && <div className="min-w-0 flex-1">بعد خصم {disc}%: ربح الوحدة بعد العمولة ونصيبها من المصروفات <b className={profit < 0 ? "text-red-700" : "text-emerald-700"}>{sar(profit, 2)}</b>
          {qty > 0 && <> · <b className={profit < 0 ? "text-red-700" : "text-emerald-700"}>{sar(Math.round(profit * qty))}</b> شهرياً</>}.
          <span className="block">أقصى خصم مع بقاء الهدف <b className="text-emerald-700">{pct(maxDiscount(try_, L.target))}</b>، وقبل الخسارة <b className="text-red-700">{pct(maxDiscount(try_, L.breakeven))}</b>.</span></div>}
      </div>
      {p && <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="w-36"><F l="حجم العبوة للطلب" v={pack} set={n => setPack(Math.max(1, Math.round(n)))} s="وحدة" h="تُقرَّب كمية طلب الشهر لأعلى مضاعف لهذا الرقم." /></div>
        {changedPrefs && <button type="button" onClick={() => void saveP()} className="rounded-xl bg-[var(--navy)] px-3 py-2 text-xs font-bold text-white">احفظ إعدادات {p.name}</button>}
        <span className="text-[11px] text-[var(--muted)]">الشحن والخصم والعبوة تُحفظ للصنف (والعمولة من شرائح المندوب) فتنعكس على أسعاره في الجدول وعلى طلب الشهر.</span>
      </div>}
    </>}
  </Card>;
}

/* ═══════════ حماية السعر ═══════════ */
const daftraInv = (sub: string, id: number) => `https://${sub}/owner/invoices/view/${id}`;
function Guard({ d, sub }: { d: AccData; sub: string }) {
  const g = d.price_guard; const [onlyCost, setOnlyCost] = useState(false); const [all, setAll] = useState(false);
  if (!g.lines.length) return null;
  const lines = onlyCost ? g.lines.filter(l => l.below_cost) : g.lines;
  return <Card title="مبيعات بأقل من السعر المسموح" hint={`كل سطر بيع في الفترة (منذ بداية بيانات الأصناف) بسعر أقل من «أقل سعر مسموح» = التكلفة ÷ (1 − ${g.floor_margin}% هامش مجمل الربح المستهدف). الأحمر = أقل من التكلفة نفسها. للمراجعة فقط.`}
    right={<div className="flex gap-1.5"><button type="button" onClick={() => setOnlyCost(false)} className={`rounded-full px-3 py-1 text-xs font-bold ${!onlyCost ? "bg-[var(--navy)] text-white" : "bg-[var(--bg)]"}`}>الكل {g.lines.length}</button><button type="button" onClick={() => setOnlyCost(true)} className={`rounded-full px-3 py-1 text-xs font-bold ${onlyCost ? "bg-red-600 text-white" : "bg-red-50 text-red-700"}`}>أقل من التكلفة {g.below_cost}</button></div>}>
    <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-[12.5px]"><span>خسارة فعلية: <b className="text-red-700">{sar(g.real_loss)}</b></span><span>الربح الفائت مقارنةً بأقل سعر مسموح: <b className="text-[var(--navy)]">{sar(g.lost)}</b></span></div>
    <div className="grid gap-1.5 lg:grid-cols-2">{(all ? lines : lines.slice(0, 8)).map((l, i) => <a key={`${l.id}-${i}`} href={sub ? daftraInv(sub, l.id) : undefined} target="_blank" rel="noreferrer" className={`block rounded-xl border-r-4 px-3 py-2 text-xs ${l.below_cost ? "border-r-red-500 bg-red-50/60" : "border-r-amber-400 bg-amber-50/60"}`}>
      <div className="flex items-center justify-between gap-3"><b className="min-w-0 truncate" dir="auto">{l.item}</b><span className="shrink-0 font-bold text-red-700">−{sar(l.lost)}</span></div>
      <div className="mt-0.5 flex flex-wrap gap-x-3 text-[var(--muted)]"><span>بِيع بـ<b className="text-[var(--ink)]">{num(l.price, 2)}</b> × {num(l.qty)}</span><span>أقل سعر {num(l.breakeven, 2)}</span><span className={l.below_cost ? "font-bold text-red-700" : ""}>التكلفة {num(l.cost, 2)}</span><span className="truncate" dir="auto">{l.party}</span><span>{l.date}</span></div></a>)}</div>
    {lines.length > 8 && <button type="button" onClick={() => setAll(!all)} className="mt-2 w-full rounded-xl bg-[var(--bg)] py-2 text-xs font-bold text-[var(--navy)]">{all ? "عرض أقل" : `عرض الكل (${lines.length})`}</button>}
  </Card>;
}

/* ═══════════ تفاصيل الصنف ═══════════ */
function Detail({ r, o, go, onPrice }: { r: P & { live: number | null }; o?: OrderLine; go: (t: Tab) => void; onPrice: () => void }) {
  return <div className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2 xl:grid-cols-4">
    <div>آخر سعر شراء: <b>{sar(r.last_cost, 2)}</b>{r.last_cost_date && ` (${r.last_cost_date})`}<span className="block">آخر مورد: <b>{r.last_supplier || "—"}</b></span></div>
    <div>منذ بداية بيانات الأصناف: بِيع <b>{num(r.qty_since)}</b> وحدة بربح <b className={r.gross_since < 0 ? "text-red-700" : ""}>{sar(r.gross_since)}</b><span className="block">آخر بيع: <b>{r.last_sale || "—"}</b></span></div>
    <div>{o && o.demand > 0 ? <>الطلب الشهري المتوقع <b>{num(o.demand, 1)}</b>{o.qty > 0 ? <> · في طلب الشهر <b>{num(o.qty)}</b></> : " · لا يلزم طلبه"}</> : o?.why || "—"}</div>
    <div className="flex flex-wrap gap-2">{!r.legacy && r.avg_cost !== null && <button type="button" onClick={onPrice} className="rounded-lg bg-[var(--navy)] px-2.5 py-1 font-bold text-white">سعّره</button>}
      <button type="button" onClick={() => go("pnl")} className="rounded-lg px-2.5 py-1 font-bold text-[var(--navy)] ring-1 ring-[var(--border)]">ربحه في صفحة الأرباح ‹</button></div>
    {r.legacy && <div className="rounded-xl bg-stone-100 p-2 text-stone-800 sm:col-span-2 xl:col-span-4">صنف قديم: لن يُطلب مرة أخرى، ويختفي عند نفاد رصيده ({num(r.stock)} وحدة بقيمة {sar(r.stock_value)}). لتصفيته بلا خسارة: لا تبِعه بأقل من {sar(r.landed_cost, 2)}، والأفضل ألا يقل عن {sar(r.breakeven_price, 2)} ليغطي نصيبه من المصروفات.</div>}
    {!r.legacy && r.live !== null && r.realized_price !== null && r.realized_price < r.live && r.qty_sold > 0 && <div className="rounded-xl bg-amber-50 p-2 text-amber-900 sm:col-span-2 xl:col-span-4">لو بِيع بالسعر المستهدف ({sar(r.live)}) بدلاً من {sar(r.realized_price, 2)}، لزاد الربح بنحو {sar((r.live - r.realized_price) * r.qty_sold)} في هذه الفترة.</div>}
  </div>;
}
