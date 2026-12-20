"use client";
import React, { useCallback, useEffect, useState } from "react";
import { sendJson } from "@/lib/send-json";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { Card, Kpi, MonthChart, sar, num, pct, mLabel, C, Pill } from "./kit";

/* Types mirror loadInsights() in src/lib/samples-data.ts */
type Cell = { units: number; cost: number; sold: number; pct: number | null };
type Status = "pending" | "new" | "up" | "flat" | "down" | "none";
type Summary = { by_status: Record<Status, { count: number; cost: number }>; measured: { count: number; cost: number; before: number; after: number; gain: number; roi: number | null } };
type Line = { key: string; label: string; sales: number; promo: number; samples_cost: number; total: number; total_pct: number | null };
import type { SourceStatus } from "@/lib/target-sync";
export type Insights = {
  today: string; month: string; months: string[];
  sync: { ok: boolean; at: string | null; rows?: number; error?: string };
  sources: { samples: SourceStatus | null; custody: SourceStatus | null; targets: SourceStatus | null };
  targets: { sample_pct: number; promo_pct: number };
  by_product: { rows: Array<{ product_id: number; name: string; cells: Record<string, Cell>; units: number; cost: number; sold: number; pct: number | null }>; unmapped: Array<{ name: string; units: number }> };
  ratios: Array<{ month: string; sales: number; promo: number; samples_cost: number; total: number; promo_pct: number | null; samples_pct: number | null; total_pct: number | null }>;
  breakdown: { byProduct: Line[]; byRep: Line[] };
  sample_roi: Summary & { rows: Array<{ key: string; clinic: string; product: string; reps: string[]; doctors: string[]; start: string; end: string; units: number; cost: number; before: number; after: number; gain: number | null; roi: number | null; status: Status }>; unlinked: { rows: number; units: number; cost: number } };
  promo_roi: Summary & { rows: Array<{ id: number; date: string; label: string; place: string; rep: string; amount: number; attendees: number; customers: number; end: string; before: number; after: number; gain: number | null; roi: number | null; status: Status | null }>; unlinked: { rows: number; cost: number } };
  stock: Array<{ rep: string; product_id: number; product: string; since: string; issued: number; visits: number; outside: number; balance: number }>;
  alerts: Array<{ level: "danger" | "warn" | "info"; title: string; text: string }>;
  reconcile: { rows: Array<{ month: string; books_samples: number; app_samples: number; diff_samples: number; books_promo: number; app_promo: number; diff_promo: number }>; accounts: Array<{ code: string; name: string; kind: "samples" | "promo" }> };
};

export const STATUS: Record<Status, [string, string]> = {
  pending: ["لم تكتمل مدة القياس", "bg-slate-100 text-slate-600 ring-slate-200"],
  new: ["مبيعات جديدة", "bg-emerald-50 text-emerald-700 ring-emerald-200"],
  up: ["ارتفاع في المبيعات", "bg-emerald-50 text-emerald-700 ring-emerald-200"],
  flat: ["دون تغيير يُذكر", "bg-amber-50 text-amber-800 ring-amber-200"],
  down: ["انخفاض في المبيعات", "bg-red-50 text-red-700 ring-red-200"],
  none: ["دون مبيعات", "bg-red-50 text-red-700 ring-red-200"],
};
const th = "pb-2 text-right font-bold whitespace-nowrap px-1.5";
const td = "py-2 px-1.5 whitespace-nowrap";
const Empty = ({ text }: { text: string }) => <p className="py-6 text-center text-sm text-[var(--muted)]">{text}</p>;
const Loading = () => <div className="h-40 animate-pulse rounded-2xl bg-[var(--bg)]" />;
const roiText = (r: number | null) => r == null ? "—" : `${r > 0 ? "+" : ""}${r.toFixed(0)}%`;

/** Loads the analysis for the 12 months ending `month`. */
export function useInsights(month: string) {
  const toast = useToast();
  const [data, setData] = useState<Insights | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    const j = await fetch(`/api/admin/samples/insights?month=${month}`).then(r => r.ok ? r.json() : null).catch(() => null);
    setData(j); setLoading(false);
  }, [month]);
  useEffect(() => { void load(); }, [load]);
  const sync = useCallback(async () => {
    setSyncing(true);
    const j = await fetch("/api/admin/samples/sync", { method: "POST" }).then(r => r.json()).catch(() => null);
    setSyncing(false);
    if (j?.ok) { toast(`تم تحديث عينات الزيارات من «الميدان» (${num(j.rows ?? 0)} سجل).`, "success"); await load(); }
    else toast(j?.error || "تعذر التحديث من «الميدان».", "error");
  }, [load, toast]);
  return { data, loading, reload: load, sync, syncing };
}

export function MonthBar({ month, months, onMonth, data, sync, syncing }: { month: string; months: string[]; onMonth: (m: string) => void; data: Insights | null; sync: () => void; syncing: boolean }) {
  const at = data?.sync.at ? new Date(data.sync.at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "short" }) : null;
  return <div className="flex flex-wrap items-center gap-3">
    <select value={month} onChange={e => onMonth(e.target.value)} className="rounded-xl border border-[var(--border)] px-3 py-2 text-sm font-bold">
      {months.map(m => <option key={m} value={m}>{mLabel(m, true)}</option>)}
    </select>
    <button type="button" disabled={syncing} onClick={sync} className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-bold text-[var(--navy)] disabled:opacity-50">
      <Icon name="repeat" size={14} />{syncing ? "جارٍ التحديث…" : "تحديث من «الميدان»"}</button>
    <span className="text-[11px] text-[var(--muted)]">{at ? `آخر تحديث لعينات الزيارات: ${at}` : "لم تُحدَّث عينات الزيارات بعد."}</span>
    {data && !data.sync.ok && data.sync.error && <span className="text-[11px] font-bold text-red-700">{data.sync.error}</span>}
    {data?.sources && <SourceStrip s={data.sources} />}
  </div>;
}

const when = (t: string | null | undefined) => t ? new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "short" }) : "لم ينجح بعد";
/** Each source copied from «الميدان» on its own: worked or failed, its last good copy, and the span that copy covers. */
export function SourceStrip({ s }: { s: Insights["sources"] }) {
  const rows: Array<[string, Insights["sources"]["samples"]]> = [["عينات الزيارات", s.samples], ["العهدة", s.custody], ["الأهداف", s.targets]];
  return <div className="flex w-full flex-wrap gap-2 text-[11px]">
    {rows.map(([label, x]) => <span key={label} title={x?.error || ""}
      className={`rounded-full px-2.5 py-1 ring-1 ${!x ? "bg-[var(--bg)] text-[var(--muted)] ring-[var(--border)]" : x.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 font-bold text-red-800 ring-red-200"}`}>
      {label}: {!x ? "لا حالة مسجلة" : x.ok ? `محدّث ${when(x.at)}` : `فشل آخر نسخ ${when(x.at)} · المعتمد نسخة ${when(x.last_ok)}`}
      {x?.from ? ` · ${x.from.slice(0, 7)}${x.to ? `…${x.to.slice(0, 7)}` : ""}` : ""}
    </span>)}
  </div>;
}

/* ═══════════════ Overview: spend ratio, trend, alerts ═══════════════ */
export function OverviewPanel({ data }: { data: Insights }) {
  const cur = data.ratios[data.ratios.length - 1];
  const unitsPct = (() => { const u = data.by_product.rows.reduce((s, r) => s + r.cells[data.month].units, 0), sold = data.by_product.rows.reduce((s, r) => s + r.cells[data.month].sold, 0); return sold > 0 ? u / sold * 100 : null; })();
  const over = (v: number | null, t: number) => v != null && v > t;
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi label={`صافي المبيعات — ${mLabel(data.month, true)}`} value={sar(cur.sales)} icon="reports" color={C.teal} />
      <Kpi label="تكلفة العينات" value={sar(cur.samples_cost)} sub={`${pct(cur.samples_pct)} من المبيعات`} icon="samples" color={C.violet} />
      <Kpi label="مصروفات الدعاية" value={sar(cur.promo)} sub={<span className={over(cur.promo_pct, data.targets.promo_pct) ? "font-bold text-red-700" : ""}>{pct(cur.promo_pct)} من المبيعات · المستهدف {data.targets.promo_pct}%</span>} icon="gift" color={over(cur.promo_pct, data.targets.promo_pct) ? C.red : C.amber} />
      <Kpi label="إجمالي الإنفاق الترويجي" value={pct(cur.total_pct)} sub={`${sar(cur.total)} (عينات + دعاية)`} icon="wallet" color={C.orange} />
    </div>
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="مقارنة بالمستهدف" className="lg:col-span-1">
        <TargetRow label="الدعاية ÷ المبيعات" value={cur.promo_pct} target={data.targets.promo_pct} />
        <TargetRow label="وحدات العينات ÷ الوحدات المبيعة" value={unitsPct} target={data.targets.sample_pct} />
        <p className="mt-3 text-[11px] leading-5 text-[var(--muted)]">تُحسب تكلفة العينات بمتوسط تكلفة الصنف في دفترة، وتشمل عينات الزيارات المسجلة في «الميدان» والعينات المصروفة خارج الزيارات.</p>
      </Card>
      <Card title="الاتجاه خلال 12 شهراً" className="lg:col-span-2">
        <MonthChart data={data.ratios.map(r => ({ m: r.month, promo: r.promo, samples: r.samples_cost }))} series={[{ key: "samples", label: "العينات", color: C.violet }, { key: "promo", label: "الدعاية", color: C.amber }]} />
        <div className="mt-2 flex gap-1 sm:gap-2">{data.ratios.map(r => <span key={r.month} className={`min-w-0 flex-1 truncate text-center text-[9.5px] font-bold ${r.total_pct != null && r.total_pct > data.targets.promo_pct + data.targets.sample_pct ? "text-red-700" : "text-[var(--muted)]"}`} title="نسبة الإنفاق الترويجي إلى المبيعات">{r.total_pct == null ? "—" : `${r.total_pct.toFixed(1)}%`}</span>)}</div>
      </Card>
    </div>
    <Card title="التنبيهات">
      {data.alerts.length === 0 ? <Empty text="لا توجد تنبيهات لهذا الشهر." /> :
        <div className="space-y-2">{data.alerts.map((a, i) => <div key={i} className={`rounded-xl p-3 text-sm ring-1 ${a.level === "danger" ? "bg-red-50 ring-red-200" : a.level === "warn" ? "bg-amber-50 ring-amber-200" : "bg-[var(--sky-light)] ring-[var(--border)]"}`}>
          <div className="flex items-center gap-2 font-bold"><Icon name={a.level === "info" ? "bell" : "warn"} size={15} />{a.title}</div>
          <p className="mt-1 text-xs leading-5">{a.text}</p>
        </div>)}</div>}
    </Card>
    <div className="grid gap-4 lg:grid-cols-2">
      <BreakdownCard title="حسب الصنف" rows={data.breakdown.byProduct} target={data.targets.promo_pct + data.targets.sample_pct} />
      <BreakdownCard title="حسب المندوب" rows={data.breakdown.byRep} target={data.targets.promo_pct + data.targets.sample_pct} note="مبيعات المندوب هي مبيعات الصنف المسند إليه على مستوى الشركة." />
    </div>
  </div>;
}
function TargetRow({ label, value, target }: { label: string; value: number | null; target: number }) {
  const ratio = value == null || target <= 0 ? 0 : Math.min(value / target * 100, 150), bad = value != null && value > target;
  return <div className="mb-3">
    <div className="mb-1 flex justify-between text-xs"><span className="font-bold">{label}</span><span><b className={bad ? "text-red-700" : ""}>{pct(value)}</b> / {target}%</span></div>
    <div className="h-2 overflow-hidden rounded-full bg-[var(--bg)]"><div className="h-full rounded-full" style={{ width: `${ratio / 1.5}%`, background: bad ? C.red : ratio > 80 ? C.amber : C.green }} /></div>
  </div>;
}
function BreakdownCard({ title, rows, target, note }: { title: string; rows: Line[]; target: number; note?: string }) {
  return <Card title={title}>
    {rows.length === 0 ? <Empty text="لا يوجد إنفاق ترويجي في هذا الشهر." /> :
      <div className="overflow-x-auto"><table className="w-full text-xs">
        <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]"><th className={th}>البند</th><th className={th}>المبيعات</th><th className={th}>العينات</th><th className={th}>الدعاية</th><th className={th}>النسبة</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.key} className="border-b border-[var(--border)] last:border-0">
          <td className={`${td} font-bold`}>{r.label}</td><td className={td}>{sar(r.sales)}</td><td className={td}>{sar(r.samples_cost)}</td><td className={td}>{sar(r.promo)}</td>
          <td className={`${td} font-bold ${r.total_pct != null && r.total_pct > target ? "text-red-700" : ""}`}>{pct(r.total_pct)}</td>
        </tr>)}</tbody>
      </table></div>}
    {note && <p className="mt-2 text-[11px] text-[var(--muted)]">{note}</p>}
  </Card>;
}

/* ═══════════════ Samples by product × month, with drill-down ═══════════════ */
export function ByProductPanel({ data }: { data: Insights }) {
  const [view, setView] = useState<"units" | "cost" | "pct">("units");
  const [pick, setPick] = useState<{ id: number; name: string; m: string } | null>(null);
  const rows = data.by_product.rows;
  const show = (c: Cell) => view === "units" ? (c.units ? num(c.units) : "—") : view === "cost" ? (c.cost ? sar(c.cost) : "—") : pct(c.pct);
  return <div className="space-y-4">
    <Card title="العينات حسب الصنف" right={<div className="flex gap-1 rounded-lg bg-[var(--sky-light)] p-0.5 text-[11px] font-bold">
      {([["units", "الوحدات"], ["cost", "التكلفة"], ["pct", "% من المبيع"]] as const).map(([k, l]) => <button key={k} type="button" onClick={() => setView(k)} className={`rounded-md px-2 py-1 ${view === k ? "bg-[var(--card)] text-[var(--navy)] shadow-sm" : "text-[var(--muted)]"}`}>{l}</button>)}
    </div>}>
      {rows.length === 0 ? <Empty text="لا توجد عينات مسجلة خلال الفترة." /> :
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]">
            <th className={`${th} sticky right-0 bg-[var(--card)]`}>الصنف</th>
            {data.months.map(m => <th key={m} className={th}>{mLabel(m)}</th>)}
            <th className={th}>الإجمالي</th>
          </tr></thead>
          <tbody>{rows.map(r => <tr key={r.product_id} className="border-b border-[var(--border)] last:border-0">
            <td className={`${td} sticky right-0 bg-[var(--card)] font-bold`}>{r.name}</td>
            {data.months.map(m => { const c = r.cells[m]; return <td key={m} className={td}>
              {c.units > 0 ? <button type="button" onClick={() => setPick({ id: r.product_id, name: r.name, m })} className="font-bold text-[var(--navy)] hover:underline">{show(c)}</button> : <span className="text-[var(--muted)]">{view === "pct" && c.sold > 0 ? "0%" : "—"}</span>}
            </td>; })}
            <td className={`${td} font-bold`}>{view === "units" ? num(r.units) : view === "cost" ? sar(r.cost) : pct(r.pct)}</td>
          </tr>)}</tbody>
        </table></div>}
      <p className="mt-2 text-[11px] text-[var(--muted)]">اضغط على أي خانة لعرض توزيع العينات على المناديب والعيادات والأطباء. «% من المبيع» = وحدات العينات ÷ الوحدات المبيعة من الصنف في الشهر نفسه.</p>
    </Card>
    {data.by_product.unmapped.length > 0 && <Card title="أصناف غير مربوطة بدفترة">
      <p className="mb-2 text-xs text-[var(--muted)]">العينات التالية لا تدخل في التكلفة والعائد إلى أن يُربط صنفها بصنف في دفترة من تبويب «ربط الأصناف».</p>
      <div className="flex flex-wrap gap-2">{data.by_product.unmapped.map(u => <Pill key={u.name} text={`${u.name}: ${num(u.units)} وحدة`} cls="bg-amber-50 text-amber-800 ring-amber-200" />)}</div>
    </Card>}
    {pick && <DrillModal pick={pick} onClose={() => setPick(null)} />}
  </div>;
}
type DrillRow = { date: string; source: "visit" | "outside"; rep: string; clinic: string; doctor: string; purpose: string; units: number; cost: number };
function DrillModal({ pick, onClose }: { pick: { id: number; name: string; m: string }; onClose: () => void }) {
  const [rows, setRows] = useState<DrillRow[] | null>(null);
  useEffect(() => { void fetch(`/api/admin/samples/insights?month=${pick.m}&product=${pick.id}`).then(r => r.json()).then(j => setRows(j.rows || [])).catch(() => setRows([])); }, [pick]);
  const groups = new Map<string, DrillRow[]>();
  for (const r of rows || []) { const k = r.rep || "غير محدد"; (groups.get(k) || groups.set(k, []).get(k)!).push(r); }
  return <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4" onClick={onClose}>
    <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-[var(--card)] p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
      <div className="mb-3 flex items-center justify-between gap-2"><h3 className="font-bold text-[var(--navy)]">{pick.name} — {mLabel(pick.m, true)}</h3>
        <button type="button" onClick={onClose} className="text-[var(--muted)]"><Icon name="x" size={18} /></button></div>
      {!rows ? <Loading /> : rows.length === 0 ? <Empty text="لا توجد سجلات." /> : [...groups].map(([rep, list]) => <div key={rep} className="mb-4">
        <div className="mb-1 flex justify-between text-sm font-bold"><span>{rep}</span><span>{num(list.reduce((s, r) => s + r.units, 0))} وحدة · {sar(list.reduce((s, r) => s + r.cost, 0))}</span></div>
        <table className="w-full text-xs"><tbody>{list.map((r, i) => <tr key={i} className="border-b border-[var(--border)] last:border-0">
          <td className={td}>{r.date}</td>
          <td className={`${td} font-bold`}>{r.clinic || "—"}</td>
          <td className={td}>{r.source === "visit" ? (r.doctor || "—") : <Pill text={`خارج الزيارات: ${r.purpose}`} cls="bg-violet-50 text-violet-700 ring-violet-200" />}</td>
          <td className={td}>{num(r.units)}</td><td className={td}>{sar(r.cost)}</td>
        </tr>)}</tbody></table>
      </div>)}
    </div>
  </div>;
}

/* ═══════════════ Return on samples and promotion (90 days) ═══════════════ */
export function RoiPanel({ data }: { data: Insights }) {
  const [filter, setFilter] = useState<Status | "">("");
  const s = data.sample_roi, p = data.promo_roi;
  const rows = filter ? s.rows.filter(r => r.status === filter) : s.rows;
  return <div className="space-y-4">
    <div className="rounded-xl bg-[var(--sky-light)] p-3 text-xs leading-6">
      يُقاس العائد على مستوى العميل (العيادة في دفترة) والصنف: تُقارن مبيعات الصنف للعميل خلال <b>90 يوماً</b> بعد أول عينة بالـ90 يوماً السابقة لها.
      الربح الإضافي = فرق المبيعات × هامش ربح الصنف، والعائد = (الربح الإضافي − تكلفة العينات) ÷ تكلفة العينات. الفترة: آخر 12 شهراً حتى {mLabel(data.month, true)}.
    </div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi label="تكلفة العينات المقاسة" value={sar(s.measured.cost)} sub={`${num(s.measured.count)} عميل × صنف اكتملت مدتهم`} icon="samples" color={C.violet} />
      <Kpi label="المبيعات قبل ← بعد" value={sar(s.measured.after)} sub={`مقابل ${sar(s.measured.before)} قبل العينات`} icon="reports" color={C.teal} />
      <Kpi label="الربح الإضافي" value={sar(s.measured.gain)} icon="wallet" color={s.measured.gain >= 0 ? C.green : C.red} />
      <Kpi label="العائد على العينات" value={roiText(s.measured.roi)} icon="trophy" color={s.measured.roi != null && s.measured.roi >= 0 ? C.green : C.red} />
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => setFilter("")} className={`rounded-full px-3 py-1 text-[11px] font-bold ring-1 ${filter === "" ? "bg-[var(--navy)] text-white ring-[var(--navy)]" : "ring-[var(--border)]"}`}>الكل ({s.rows.length})</button>
      {(Object.keys(STATUS) as Status[]).map(k => <button key={k} type="button" onClick={() => setFilter(k)} className={`rounded-full px-3 py-1 text-[11px] font-bold ring-1 ${filter === k ? "bg-[var(--navy)] text-white ring-[var(--navy)]" : STATUS[k][1]}`}>{STATUS[k][0]} ({s.by_status[k].count} · {sar(s.by_status[k].cost)})</button>)}
    </div>
    <Card title="عائد العينات حسب العميل والصنف">
      {rows.length === 0 ? <Empty text="لا توجد بيانات." /> : <div className="overflow-x-auto"><table className="w-full text-xs">
        <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]">
          <th className={th}>العميل</th><th className={th}>الصنف</th><th className={th}>أول عينة</th><th className={th}>الوحدات</th><th className={th}>التكلفة</th><th className={th}>قبل (90 يوماً)</th><th className={th}>بعد (90 يوماً)</th><th className={th}>الربح الإضافي</th><th className={th}>العائد</th><th className={th}>الحالة</th>
        </tr></thead>
        <tbody>{rows.slice(0, 300).map(r => <tr key={r.key} className="border-b border-[var(--border)] last:border-0" title={[r.reps.join("، "), r.doctors.join("، ")].filter(Boolean).join(" — ")}>
          <td className={`${td} font-bold`}>{r.clinic}</td><td className={td}>{r.product}</td><td className={td}>{r.start}</td><td className={td}>{num(r.units)}</td><td className={td}>{sar(r.cost)}</td>
          <td className={td}>{sar(r.before)}</td><td className={td}>{sar(r.after)}</td>
          <td className={`${td} ${r.gain != null && r.gain < 0 ? "text-red-700" : ""}`}>{sar(r.gain)}</td><td className={`${td} font-bold`}>{roiText(r.roi)}</td>
          <td className={td}><Pill text={STATUS[r.status][0]} cls={STATUS[r.status][1]} /></td>
        </tr>)}</tbody>
      </table></div>}
      {s.unlinked.rows > 0 && <p className="mt-2 text-[11px] text-amber-700">{num(s.unlinked.rows)} سجل عينات ({num(s.unlinked.units)} وحدة، {sar(s.unlinked.cost)}) لا يدخل في القياس لعدم ربط العيادة بعميل في دفترة أو عدم ربط الصنف.</p>}
    </Card>
    <Card title="عائد الأنشطة الدعائية">
      <div className="mb-3 grid gap-3 sm:grid-cols-3">
        <Kpi label="تكلفة الأنشطة المقاسة" value={sar(p.measured.cost)} sub={`${num(p.measured.count)} نشاط`} icon="gift" color={C.amber} />
        <Kpi label="الربح الإضافي" value={sar(p.measured.gain)} icon="wallet" color={p.measured.gain >= 0 ? C.green : C.red} />
        <Kpi label="العائد على الدعاية" value={roiText(p.measured.roi)} icon="trophy" color={p.measured.roi != null && p.measured.roi >= 0 ? C.green : C.red} />
      </div>
      {p.rows.length === 0 ? <Empty text="لا توجد أنشطة دعائية خلال الفترة." /> : <div className="overflow-x-auto"><table className="w-full text-xs">
        <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]">
          <th className={th}>التاريخ</th><th className={th}>النشاط</th><th className={th}>المندوب</th><th className={th}>المبلغ</th><th className={th}>الحضور / العملاء</th><th className={th}>قبل</th><th className={th}>بعد</th><th className={th}>العائد</th><th className={th}>الحالة</th>
        </tr></thead>
        <tbody>{p.rows.map(r => <tr key={r.id} className="border-b border-[var(--border)] last:border-0">
          <td className={td}>{r.date}</td><td className={`${td} font-bold`}>{r.label}{r.place ? ` — ${r.place}` : ""}</td><td className={td}>{r.rep}</td><td className={td}>{sar(r.amount)}</td>
          <td className={td}>{num(r.attendees)} / {num(r.customers)}</td><td className={td}>{r.status ? sar(r.before) : "—"}</td><td className={td}>{r.status ? sar(r.after) : "—"}</td><td className={`${td} font-bold`}>{roiText(r.roi)}</td>
          <td className={td}>{r.status ? <Pill text={STATUS[r.status][0]} cls={STATUS[r.status][1]} /> : <Pill text="لم يُحدَّد الحضور من «الميدان»" cls="bg-slate-100 text-slate-600 ring-slate-200" />}</td>
        </tr>)}</tbody>
      </table></div>}
      <p className="mt-2 text-[11px] text-[var(--muted)]">يُقاس عائد النشاط على عملاء الأطباء الحاضرين المختارين من «الميدان»، للصنف المحدد في النشاط (أو لجميع الأصناف إن لم يُحدَّد صنف).</p>
    </Card>
  </div>;
}

/* ═══════════════ Rep stock ═══════════════ */
export function StockPanel({ data }: { data: Insights }) {
  return <Card title="أرصدة العينات لدى المناديب" hint="المستلَم من المستودع (التسليمات المسجلة هنا) مطروحاً منه المصروف في الزيارات وخارجها، اعتباراً من أول تسليم مسجل لكل مندوب.">
    {data.stock.length === 0 ? <Empty text="لا توجد تسليمات مسجلة بصنف محدد بعد." /> : <div className="overflow-x-auto"><table className="w-full text-xs">
      <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]"><th className={th}>المندوب</th><th className={th}>الصنف</th><th className={th}>منذ</th><th className={th}>المستلَم</th><th className={th}>في الزيارات</th><th className={th}>خارج الزيارات</th><th className={th}>الرصيد</th></tr></thead>
      <tbody>{data.stock.map(r => <tr key={`${r.rep}|${r.product_id}`} className="border-b border-[var(--border)] last:border-0">
        <td className={`${td} font-bold`}>{r.rep}</td><td className={td}>{r.product}</td><td className={td}>{r.since}</td><td className={td}>{num(r.issued)}</td><td className={td}>{num(r.visits)}</td><td className={td}>{num(r.outside)}</td>
        <td className={`${td} font-bold ${r.balance < 0 ? "text-red-700" : ""}`}>{num(r.balance)}{r.balance < 0 ? " (عجز)" : ""}</td>
      </tr>)}</tbody>
    </table></div>}
  </Card>;
}

/* ═══════════════ Samples given outside visits ═══════════════ */
type OutsideRow = { id: number; date: string; product_name: string | null; quantity: number; unit_cost: number; purpose: string; recipient: string; client_name: string | null; rep_name: string | null; notes: string };
export function OutsidePanel({ month, months, onMonth, onChange }: { month: string; months: string[]; onMonth: (m: string) => void; onChange: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<OutsideRow[] | null>(null);
  const [purposes, setPurposes] = useState<Record<string, string>>({});
  const [clients, setClients] = useState<Array<{ id: string; name: string }>>([]);
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => {
    const j = await fetch(`/api/admin/samples/outside?month=${month}`).then(r => r.json()).catch(() => null);
    setRows(j?.rows || []); setPurposes(j?.purposes || {}); setClients(j?.clients || []);
  }, [month]);
  useEffect(() => { void load(); }, [load]);
  async function del(id: number) {
    if (!confirm("هل تريد حذف هذا السجل؟")) return;
    await fetch(`/api/admin/samples/outside/${id}`, { method: "DELETE" }); await load(); onChange();
  }
  const total = (rows || []).reduce((s, r) => s + r.quantity * r.unit_cost, 0);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <select value={month} onChange={e => onMonth(e.target.value)} className="rounded-xl border border-[var(--border)] px-3 py-2 text-sm font-bold">{months.map(m => <option key={m} value={m}>{mLabel(m, true)}</option>)}</select>
      <button type="button" onClick={() => setAdding(true)} className="flex items-center gap-1.5 rounded-xl bg-[var(--navy)] px-3.5 py-2 text-xs font-bold text-white"><Icon name="samples" size={14} />تسجيل عينات خارج الزيارات</button>
      <span className="text-xs text-[var(--muted)]">إجمالي التكلفة: <b>{sar(total)}</b></span>
    </div>
    <Card title="العينات المصروفة خارج الزيارات" hint="المؤتمرات والمعارض والهدايا وطلبات الأطباء والمواد التسويقية. تُحتسب في تكلفة العينات وفي رصيد المندوب إن حُدِّد.">
      {!rows ? <Loading /> : rows.length === 0 ? <Empty text="لا توجد سجلات في هذا الشهر." /> : <div className="overflow-x-auto"><table className="w-full text-xs">
        <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]"><th className={th}>التاريخ</th><th className={th}>الصنف</th><th className={th}>الكمية</th><th className={th}>التكلفة</th><th className={th}>الغرض</th><th className={th}>الجهة المستلمة</th><th className={th}>المندوب</th><th className={th} /></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id} className="border-b border-[var(--border)] last:border-0" title={r.notes}>
          <td className={td}>{r.date}</td><td className={`${td} font-bold`}>{r.product_name || "—"}</td><td className={td}>{num(r.quantity)}</td><td className={td}>{sar(r.quantity * r.unit_cost)}</td>
          <td className={td}>{purposes[r.purpose] || r.purpose}</td><td className={td}>{r.recipient}{r.client_name ? ` (${r.client_name})` : ""}</td><td className={td}>{r.rep_name || "—"}</td>
          <td className={td}><button type="button" onClick={() => void del(r.id)} className="text-red-600"><Icon name="trash" size={14} /></button></td>
        </tr>)}</tbody>
      </table></div>}
    </Card>
    {adding && <OutsideForm purposes={purposes} clients={clients} onClose={() => setAdding(false)} onSave={async () => { setAdding(false); toast("تم تسجيل العينات.", "success"); await load(); onChange(); }} />}
  </div>;
}
function OutsideForm({ purposes, clients, onClose, onSave }: { purposes: Record<string, string>; clients: Array<{ id: string; name: string }>; onClose: () => void; onSave: () => void }) {
  const toast = useToast();
  const [products, setProducts] = useState<Array<{ id: string; name: string; cost: number }>>([]);
  const [reps, setReps] = useState<Array<{ id: number; name: string }>>([]);
  const [f, setF] = useState({ sample_date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date()), product_id: "", quantity: "", purpose: "conference", recipient: "", client_id: "", rep_id: "", notes: "" });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void fetch("/api/admin/samples/map").then(r => r.json()).then(j => setProducts(j.products || [])).catch(() => {});
    void fetch("/api/admin/reps").then(r => r.json()).then(j => setReps((j.reps || []).filter((r: { active: boolean }) => r.active))).catch(() => {});
  }, []);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const prod = products.find(p => p.id === f.product_id), qty = Number(f.quantity) || 0;
  async function save() {
    setSaving(true);
    const r = await fetch("/api/admin/samples/outside", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...f, product_id: Number(f.product_id) || null, quantity: qty, client_id: Number(f.client_id) || null, rep_id: Number(f.rep_id) || null }) });
    const j = await r.json().catch(() => null);
    setSaving(false);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ.", "error"); return; }
    onSave();
  }
  const inp = "w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm", lbl = "mb-1 block text-xs font-bold text-[var(--muted)]";
  return <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4" onClick={onClose}>
    <div className="w-full max-w-lg rounded-2xl bg-[var(--card)] p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
      <h3 className="mb-4 font-bold text-[var(--navy)]">تسجيل عينات خارج الزيارات</h3>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div><label className={lbl}>التاريخ</label><input type="date" value={f.sample_date} onChange={set("sample_date")} className={inp} /></div>
          <div><label className={lbl}>الغرض</label><select value={f.purpose} onChange={set("purpose")} className={inp}>{Object.entries(purposes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        </div>
        <div><label className={lbl}>الصنف</label><select value={f.product_id} onChange={set("product_id")} className={inp}><option value="">اختر الصنف</option>{products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={lbl}>الكمية (وحدات)</label><input type="number" min="1" value={f.quantity} onChange={set("quantity")} className={inp} /></div>
          <div className="self-end pb-2 text-xs text-[var(--muted)]">{prod && qty > 0 ? <>التكلفة: <b>{sar(qty * prod.cost)}</b></> : null}</div>
        </div>
        <div><label className={lbl}>الجهة المستلمة</label><input value={f.recipient} onChange={set("recipient")} className={inp} placeholder="مثال: مؤتمر الجلدية — الرياض، أو اسم الطبيب" /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={lbl}>العميل في دفترة (اختياري)</label><select value={f.client_id} onChange={set("client_id")} className={inp}><option value="">—</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div><label className={lbl}>من رصيد المندوب (اختياري)</label><select value={f.rep_id} onChange={set("rep_id")} className={inp}><option value="">من المستودع مباشرة</option>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
        </div>
        <textarea value={f.notes} onChange={set("notes")} placeholder="ملاحظات (اختياري)" className={inp} rows={2} />
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-xl px-4 py-2 text-xs font-bold text-[var(--muted)]">إلغاء</button>
        <button type="button" disabled={saving || !f.product_id || qty <= 0 || !f.recipient.trim()} onClick={() => void save()} className="rounded-xl bg-[var(--navy)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{saving ? "جارٍ الحفظ…" : "حفظ"}</button>
      </div>
    </div>
  </div>;
}

/* ═══════════════ Reconciliation with Daftra ═══════════════ */
export function ReconcilePanel({ data }: { data: Insights }) {
  const r = data.reconcile, diffCls = (d: number) => Math.abs(d) >= 1 ? "font-bold text-red-700" : "text-emerald-700";
  return <div className="space-y-4">
    <Card title="المطابقة مع حسابات دفترة" hint="مقارنة شهرية بين ما سُجِّل محاسبياً في دفترة (حسابات المصروفات) وما يحسبه التطبيق من تكلفة العينات ومصروفات الدعاية.">
      {r.accounts.length === 0 ? <Empty text="لم يُعثر في دليل حسابات دفترة على حسابات مصروفات للعينات أو الدعاية." /> : <>
        <div className="mb-3 flex flex-wrap gap-2">{r.accounts.map(a => <Pill key={a.code} text={`${a.code} — ${a.name} (${a.kind === "samples" ? "عينات" : "دعاية"})`} cls="bg-[var(--sky-light)] text-[var(--navy)] ring-[var(--border)]" />)}</div>
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]"><th className={th}>الشهر</th><th className={th}>العينات في دفترة</th><th className={th}>العينات في التطبيق</th><th className={th}>الفرق</th><th className={th}>الدعاية في دفترة</th><th className={th}>الدعاية في التطبيق</th><th className={th}>الفرق</th></tr></thead>
          <tbody>{r.rows.map(x => <tr key={x.month} className="border-b border-[var(--border)] last:border-0">
            <td className={`${td} font-bold`}>{mLabel(x.month, true)}</td>
            <td className={td}>{sar(x.books_samples)}</td><td className={td}>{sar(x.app_samples)}</td><td className={`${td} ${diffCls(x.diff_samples)}`}>{sar(x.diff_samples)}</td>
            <td className={td}>{sar(x.books_promo)}</td><td className={td}>{sar(x.app_promo)}</td><td className={`${td} ${diffCls(x.diff_promo)}`}>{sar(x.diff_promo)}</td>
          </tr>)}</tbody>
        </table></div>
      </>}
      <p className="mt-2 text-[11px] leading-5 text-[var(--muted)]">الفرق الموجب يعني أن المسجل في دفترة أعلى مما سُجِّل في التطبيق (عينات أو مصروفات لم تُسجَّل هنا)، والسالب يعني العكس. قد تنشأ فروق من اختلاف توقيت القيد أو من احتساب التكلفة بمتوسط التكلفة الحالي.</p>
    </Card>
  </div>;
}

/* ═══════════════ «الميدان» product ↔ Daftra product ═══════════════ */
type MapRow = { crm_product_id: string; crm_name: string; items: string[]; product_id: string | null; product_name: string | null; manual: boolean };
export function MapPanel({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<MapRow[] | null>(null);
  const [products, setProducts] = useState<Array<{ id: string; name: string }>>([]);
  const load = useCallback(async () => {
    const j = await fetch("/api/admin/samples/map").then(r => r.json()).catch(() => null);
    setRows(j?.map || []); setProducts(j?.products || []);
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function save(crm: string, pid: string) {
    const r = await sendJson("/api/admin/samples/map", { crm_product_id: crm, product_id: Number(pid) || null });
    if (!r.ok) { toast("تعذر الحفظ.", "error"); return; }
    toast(pid ? "تم ربط الصنف." : "أُعيد الصنف إلى الربط التلقائي، وسيُطبَّق عند التحديث القادم.", "success"); await load(); onChange();
  }
  return <Card title="ربط أصناف «الميدان» بأصناف دفترة" hint="يُربط كل صنف تلقائياً عبر أسماء أصناف دفترة المربوطة به في «الميدان». يمكن تعديل الربط يدوياً، ويظل الربط اليدوي ثابتاً عند التحديث.">
    {!rows ? <Loading /> : rows.length === 0 ? <Empty text="لا توجد أصناف بعد. اضغط «تحديث من «الميدان»» لجلبها." /> : <div className="overflow-x-auto"><table className="w-full text-xs">
      <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]"><th className={th}>صنف «الميدان»</th><th className={th}>صنف دفترة</th><th className={th}>طريقة الربط</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.crm_product_id} className="border-b border-[var(--border)] last:border-0">
        <td className={`${td} font-bold`}>{r.crm_name}</td>
        <td className={td}><select value={r.product_id || ""} onChange={e => void save(r.crm_product_id, e.target.value)} className={`w-64 rounded-lg border px-2 py-1 text-xs ${r.product_id ? "border-[var(--border)]" : "border-amber-400 bg-amber-50"}`}>
          <option value="">{r.manual ? "—" : "غير مربوط (تلقائي)"}</option>{products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td>
        <td className={td}>{r.manual ? <Pill text="يدوي" cls="bg-violet-50 text-violet-700 ring-violet-200" /> : r.product_id ? <Pill text="تلقائي" cls="bg-emerald-50 text-emerald-700 ring-emerald-200" /> : <Pill text="يحتاج إلى ربط" cls="bg-amber-50 text-amber-800 ring-amber-200" />}</td>
      </tr>)}</tbody>
    </table></div>}
  </Card>;
}
