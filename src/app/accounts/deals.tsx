"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { Card, Kpi, sar, num, C, Pill, MONTHS } from "./kit";
import { evenPlan, STATE_LABEL, type Deal, type DealAssessment, type DealItem, type DealState } from "@/lib/deals";

type Row = { deal: Deal; items: DealItem[] } & DealAssessment;
type Opt = { id: string; name: string };
type ClientOpt = Opt & { names: string; invoices: number; last: string };
type Choices = { clients: ClientOpt[]; products: Opt[]; incentive_kinds: Record<string, string>; reward_kinds: Record<string, string> };

const dLabel = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const dLabelY = (d: string) => `${dLabel(d)} ${d.slice(0, 4)}`;
const STATE_CLS: Record<DealState, string> = {
  upcoming: "bg-slate-100 text-slate-600 ring-slate-200", on_track: "bg-emerald-50 text-emerald-700 ring-emerald-200", behind: "bg-amber-50 text-amber-800 ring-amber-200",
  achieved: "bg-sky-50 text-sky-700 ring-sky-200", missed: "bg-red-50 text-red-700 ring-red-200", cancelled: "bg-slate-100 text-slate-500 ring-slate-200", closed: "bg-slate-100 text-slate-600 ring-slate-200",
};
const th = "pb-2 px-1.5 text-right font-bold whitespace-nowrap", td = "py-2 px-1.5 whitespace-nowrap";

function Progress({ done, total, expected }: { done: number; total: number; expected: number }) {
  const pct = total > 0 ? Math.min(100, done / total * 100) : 0, exp = total > 0 ? Math.min(100, expected / total * 100) : 0;
  const color = done >= total ? C.blue : done >= expected * 0.95 ? C.green : C.amber;
  return <div className="relative h-2 w-full overflow-hidden rounded-full bg-[var(--bg)]">
    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
    {exp > 0 && exp < 100 && <div className="absolute top-0 h-full w-0.5 bg-[var(--ink)] opacity-50" style={{ right: `${exp}%` }} title="المفترض حتى اليوم" />}
  </div>;
}

/** Clinic agreements: an incentive in return for a purchase commitment, followed month by month from the clinic's Daftra invoices. */
export function DealsTab() {
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [form, setForm] = useState<Row | "new" | null>(null);
  const [showAll, setShowAll] = useState(false);
  const load = useCallback(async () => {
    const j = await fetch("/api/admin/deals?choices=1", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
    setRows(j?.rows || []);
    if (j?.clients) setChoices({ clients: j.clients, products: j.products, incentive_kinds: j.incentive_kinds, reward_kinds: j.reward_kinds });
  }, []);
  useEffect(() => { void load(); }, [load]);

  const live = (rows || []).filter(r => ["upcoming", "on_track", "behind"].includes(r.state));
  const list = (rows || []).filter(r => showAll || ["upcoming", "on_track", "behind"].includes(r.state) || r.reward_due);
  const k = {
    active: live.length, behind: live.filter(r => r.state === "behind").length,
    sales: live.reduce((s, r) => s + r.sales, 0), uplift: live.reduce((s, r) => s + r.uplift, 0),
    cost: live.reduce((s, r) => s + r.cost_max, 0), due: (rows || []).filter(r => r.reward_due).reduce((s, r) => s + r.deal.reward_value, 0),
  };

  async function patch(id: number, body: Record<string, unknown>, msg: string) {
    const r = await fetch(`/api/admin/deals/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (r.ok) { toast(msg, "success"); await load(); } else toast("تعذر الحفظ.", "error");
  }
  async function remove(d: Deal) {
    if (!confirm(`حذف الاتفاقية «${d.title}» نهائياً؟`)) return;
    const r = await fetch(`/api/admin/deals/${d.id}`, { method: "DELETE" });
    if (r.ok) { toast("تم حذف الاتفاقية.", "success"); await load(); } else toast("تعذر الحذف.", "error");
  }

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={() => setForm("new")} disabled={!choices} className="flex items-center gap-1.5 rounded-xl bg-[var(--navy)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"><Icon name="new-visit" size={14} />اتفاقية جديدة</button>
      <label className="flex items-center gap-1.5 text-xs font-bold text-[var(--muted)]"><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} />عرض الاتفاقيات المنتهية والملغاة</label>
    </div>
    <div className="rounded-xl bg-[var(--sky-light)] p-3 text-xs leading-6">
      سجّل الحافز المقدَّم للعيادة (جهاز أو مبلغ مالي) والكميات التي تلتزم بشرائها خلال مدة الاتفاقية. تُحتسب مشتريات العيادة الفعلية تلقائياً من فواتيرها في دفترة بعد خصم المرتجعات،
      وتُقارن بالخطة شهراً بشهر. ويُقارَن صافي المبيعات خلال الاتفاقية بمتوسط المدة نفسها قبلها لقياس الزيادة الفعلية مقابل تكلفة الحافز.
    </div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi label="الاتفاقيات السارية" value={num(k.active)} sub={k.behind ? `${k.behind} متأخرة عن الخطة` : "جميعها على المسار"} icon="signature" color={k.behind ? C.amber : C.teal} tone={k.behind ? "bad" : undefined} />
      <Kpi label="مبيعات العيادات خلال الاتفاقيات" value={sar(k.sales)} sub="صافٍ قبل الضريبة" icon="sales" color={C.blue} />
      <Kpi label="الزيادة عن متوسط ما قبل الاتفاقية" value={sar(k.uplift)} icon="trophy" color={k.uplift >= 0 ? C.green : C.red} tone={k.uplift >= 0 ? "good" : "bad"} />
      <Kpi label="تكلفة الحوافز والمكافآت" value={sar(k.cost)} sub={k.due ? `مكافآت مستحقة لم تُصرف: ${sar(k.due)}` : "تشمل المكافأة عند تحقق الالتزام"} icon="gift" color={C.violet} />
    </div>
    {!rows ? <div className="h-40 animate-pulse rounded-2xl bg-[var(--bg)]" /> : list.length === 0
      ? <Card><p className="py-8 text-center text-sm text-[var(--muted)]">{rows.length ? "لا توجد اتفاقيات سارية. فعّل «عرض الاتفاقيات المنتهية والملغاة» لعرض السابقة." : "لا توجد اتفاقيات بعد. أضف أول اتفاقية من زر «اتفاقية جديدة»."}</p></Card>
      : list.map(r => <DealCard key={r.deal.id} r={r} choices={choices} onEdit={() => setForm(r)} onDelete={() => void remove(r.deal)} onPatch={(b, m) => void patch(r.deal.id, b, m)} />)}
    {form && choices && <DealForm row={form === "new" ? null : form} choices={choices} onClose={() => setForm(null)} onSaved={async () => { setForm(null); toast("تم حفظ الاتفاقية.", "success"); await load(); }} />}
  </div>;
}

function DealCard({ r, choices, onEdit, onDelete, onPatch }: { r: Row; choices: Choices | null; onEdit: () => void; onDelete: () => void; onPatch: (b: Record<string, unknown>, msg: string) => void }) {
  const [open, setOpen] = useState(r.state === "behind");
  const d = r.deal;
  const incentive = `${choices?.incentive_kinds[d.incentive_kind] || d.incentive_kind}${d.incentive_desc ? `: ${d.incentive_desc}` : ""}`;
  const reward = d.reward_kind !== "none" ? `${choices?.reward_kinds[d.reward_kind] || d.reward_kind}${d.reward_value ? ` بقيمة ${sar(d.reward_value)}` : ""}${d.reward_desc ? ` — ${d.reward_desc}` : ""}` : "";
  const btn = "rounded-lg px-2.5 py-1 text-[11px] font-bold text-[var(--navy)] hover:bg-[var(--sky-light)]";
  return <Card>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2"><h3 className="font-extrabold text-[var(--navy)]">{d.title}</h3><Pill text={STATE_LABEL[r.state]} cls={STATE_CLS[r.state]} />
          {r.reward_due && <Pill text="المكافأة مستحقة" cls="bg-violet-50 text-violet-700 ring-violet-200" />}
          {d.reward_paid && <Pill text="صُرفت المكافأة" cls="bg-slate-100 text-slate-600 ring-slate-200" />}</div>
        <p className="mt-0.5 text-xs text-[var(--muted)]">{d.client_name || "—"} · من {dLabelY(d.start_date)} إلى {dLabelY(r.end_date)} ({d.months} {d.months > 2 && d.months < 11 ? "أشهر" : "شهراً"}){r.current >= 0 ? ` · الشهر ${r.current + 1} حالياً` : ""}</p>
        <p className="mt-1 text-xs"><b>الحافز:</b> {incentive}{d.incentive_cost ? ` (التكلفة ${sar(d.incentive_cost)})` : ""}{reward && <> · <b>المكافأة عند تحقق الالتزام:</b> {reward}</>}</p>
      </div>
      <div className="flex flex-wrap gap-1">
        {r.reward_due && <button type="button" className={btn} onClick={() => onPatch({ reward_paid: true }, "سُجّل صرف المكافأة.")}>تسجيل صرف المكافأة</button>}
        {d.status === "active" && r.phase !== "upcoming" && <button type="button" className={btn} onClick={() => onPatch({ status: "closed" }, "أُغلقت الاتفاقية.")}>إغلاق</button>}
        {d.status === "active" && <button type="button" className={btn} onClick={() => { if (confirm("إلغاء هذه الاتفاقية؟")) onPatch({ status: "cancelled" }, "أُلغيت الاتفاقية."); }}>إلغاء</button>}
        {d.status !== "active" && <button type="button" className={btn} onClick={() => onPatch({ status: "active" }, "أُعيد تفعيل الاتفاقية.")}>إعادة التفعيل</button>}
        <button type="button" className={btn} onClick={onEdit} title="تعديل"><Icon name="edit" size={14} /></button>
        <button type="button" className={`${btn} text-red-700`} onClick={onDelete} title="حذف"><Icon name="trash" size={14} /></button>
      </div>
    </div>

    <div className="mt-3 grid gap-3 md:grid-cols-2">
      {r.products.map(p => <div key={p.product_id} className="rounded-xl border border-[var(--border)] p-3">
        <div className="mb-1.5 flex items-center justify-between text-xs"><b>{p.product_name}</b><span><b>{num(p.done)}</b> من {num(p.total_qty)} ({num(p.pct)}%)</span></div>
        <Progress done={p.done} total={p.total_qty} expected={p.expected} />
        <p className="mt-1.5 text-[11px] text-[var(--muted)]">
          المفترض حتى اليوم {num(p.expected)}{p.remaining > 0 && p.per_month_needed > 0 ? ` · المتبقي ${num(p.remaining)} — نحو ${num(p.per_month_needed)} شهرياً` : p.remaining > 0 ? ` · المتبقي ${num(p.remaining)}` : " · اكتمل الالتزام"}
          {` · المتوسط الشهري قبل الاتفاقية ${num(p.baseline_monthly)}`}
        </p>
      </div>)}
      {r.sales_target != null && <div className="rounded-xl border border-[var(--border)] p-3">
        <div className="mb-1.5 flex items-center justify-between text-xs"><b>الالتزام بقيمة المبيعات</b><span><b>{sar(r.sales)}</b> من {sar(r.sales_target)} ({num(r.sales_pct)}%)</span></div>
        <Progress done={r.sales} total={r.sales_target} expected={0} />
      </div>}
    </div>

    <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-5">
      {([["مبيعات العيادة خلال الاتفاقية", sar(r.sales)], ["المتوسط الشهري قبلها", sar(r.baseline_monthly)], ["الزيادة في المبيعات", sar(r.uplift)],
        ["ربح الزيادة (بهامش " + num(r.margin_pct) + "%)", sar(r.uplift_profit)], ["العائد بعد تكلفة الحافز والمكافأة", sar(r.net_return)]] as Array<[string, string]>).map(([l, v], i) =>
        <div key={l} className="rounded-xl bg-[var(--bg)] p-2.5"><div className="text-[10.5px] text-[var(--muted)]">{l}</div><div className={`font-extrabold ${i === 4 ? (r.net_return >= 0 ? "text-emerald-700" : "text-red-700") : ""}`}>{v}</div></div>)}
    </div>

    <button type="button" onClick={() => setOpen(o => !o)} className="mt-3 text-xs font-bold text-[var(--navy)] hover:underline">{open ? "إخفاء التفاصيل الشهرية" : "عرض التفاصيل شهراً بشهر"}</button>
    {open && <div className="mt-2 overflow-x-auto"><table className="w-full text-xs">
      <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]">
        <th className={th}>الشهر</th>{r.products.map(p => <th key={p.product_id} className={th}>{p.product_name}<div className="font-normal">الفعلي / الخطة</div></th>)}<th className={th}>صافي مبيعات العيادة</th>
      </tr></thead>
      <tbody>{r.windows.map(w => <tr key={w.i} className={`border-b border-[var(--border)] last:border-0 ${w.i === r.current ? "bg-[var(--sky-light)]" : ""}`}>
        <td className={td}><b>الشهر {w.i + 1}</b><div className="text-[10.5px] text-[var(--muted)]">{dLabel(w.from)} – {dLabel(w.last)}</div></td>
        {r.products.map(p => {
          const a = p.actual[w.i], pl = p.plan[w.i], future = r.current >= 0 ? w.i > r.current : r.phase === "upcoming";
          return <td key={p.product_id} className={td}><b className={future ? "text-[var(--muted)]" : a >= pl ? "text-emerald-700" : w.i === r.current ? "text-amber-700" : "text-red-700"}>{num(a)}</b> / {num(pl)}</td>;
        })}
        <td className={td}>{sar(r.sales_by_month[w.i])}</td>
      </tr>)}</tbody>
      <tfoot><tr className="border-t-2 border-[var(--border)] font-bold">
        <td className={td}>الإجمالي</td>{r.products.map(p => <td key={p.product_id} className={td}>{num(p.done)} / {num(p.total_qty)}</td>)}<td className={td}>{sar(r.sales)}</td>
      </tr></tfoot>
    </table>
      {d.notes && <p className="mt-2 text-[11px] text-[var(--muted)]">ملاحظات: {d.notes}</p>}
    </div>}
  </Card>;
}

type FormItem = { product_id: string; total_qty: string; plan: string[]; custom: boolean };

function DealForm({ row, choices, onClose, onSaved }: { row: Row | null; choices: Choices; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const d = row?.deal;
  const [title, setTitle] = useState(d?.title || "");
  const [clients, setClients] = useState<string[]>((d?.client_ids || []).map(String));
  const [q, setQ] = useState("");
  const [start, setStart] = useState(d?.start_date || "");
  const [months, setMonths] = useState(String(d?.months || 3));
  const [ik, setIk] = useState<string>(d?.incentive_kind || "device"), [idesc, setIdesc] = useState(d?.incentive_desc || ""), [icost, setIcost] = useState(d?.incentive_cost ? String(d.incentive_cost) : "");
  const [rk, setRk] = useState<string>(d?.reward_kind || "none"), [rdesc, setRdesc] = useState(d?.reward_desc || ""), [rval, setRval] = useState(d?.reward_value ? String(d.reward_value) : "");
  const [target, setTarget] = useState(d?.sales_target ? String(d.sales_target) : "");
  const [notes, setNotes] = useState(d?.notes || "");
  const m = Math.max(1, Math.min(36, Number(months) || 1));
  const [items, setItems] = useState<FormItem[]>(() => (row?.items || []).map(it => {
    const ev = evenPlan(it.total_qty, d!.months), custom = it.plan.length === d!.months && it.plan.some((p, i) => p !== ev[i]);
    return { product_id: String(it.product_id), total_qty: String(it.total_qty), plan: (custom ? it.plan : ev).map(String), custom };
  }));
  const [saving, setSaving] = useState(false);

  // Keep each plan the length of the agreement; an untouched plan follows the total.
  useEffect(() => { setItems(list => list.map(it => it.custom && it.plan.length === m ? it : { ...it, custom: false, plan: evenPlan(Number(it.total_qty) || 0, m).map(String) })); }, [m]);
  const setItem = (i: number, p: Partial<FormItem>) => setItems(list => list.map((it, j) => {
    if (j !== i) return it;
    const n = { ...it, ...p };
    if (p.total_qty !== undefined && !n.custom) n.plan = evenPlan(Number(n.total_qty) || 0, m).map(String);
    return n;
  }));
  const found = useMemo(() => q.trim().length < 2 ? [] : choices.clients.filter(c => c.names.includes(q.trim()) && !clients.includes(c.id)).slice(0, 8), [q, choices.clients, clients]);
  const nameOf = (id: string) => choices.clients.find(c => c.id === id)?.name || id;

  async function save() {
    setSaving(true);
    const body = {
      title, client_ids: clients.map(Number), start_date: start, months: m, incentive_kind: ik, incentive_desc: idesc, incentive_cost: Number(icost) || 0,
      reward_kind: rk, reward_desc: rdesc, reward_value: rk === "none" ? 0 : Number(rval) || 0, sales_target: Number(target) > 0 ? Number(target) : null, notes,
      status: d?.status || "active", reward_paid: d?.reward_paid || false,
      items: items.filter(it => it.product_id).map(it => ({ product_id: Number(it.product_id), total_qty: Number(it.total_qty), ...(it.custom ? { plan: it.plan.map(Number) } : {}) })),
    };
    const r = await fetch(d ? `/api/admin/deals/${d.id}` : "/api/admin/deals", { method: d ? "PUT" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    setSaving(false);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ.", "error"); return; }
    onSaved();
  }

  const inp = "w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm", lbl = "mb-1 block text-xs font-bold text-[var(--muted)]";
  return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={onClose}>
    <div className="my-6 w-full max-w-2xl rounded-2xl bg-[var(--card)] p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
      <h3 className="mb-4 font-extrabold text-[var(--navy)]">{d ? "تعديل الاتفاقية" : "اتفاقية جديدة مع عيادة"}</h3>
      <div className="space-y-3">
        <div><label className={lbl}>اسم الاتفاقية</label><input value={title} onChange={e => setTitle(e.target.value)} className={inp} placeholder="مثال: عيادات أهالينا — جهاز GROW" /></div>
        <div>
          <label className={lbl}>العيادة (عميل دفترة — يمكن اختيار أكثر من فرع)</label>
          <div className="mb-2 flex flex-wrap gap-1.5">{clients.map(id => <span key={id} className="flex items-center gap-1 rounded-full bg-[var(--sky-light)] px-2.5 py-1 text-xs font-bold">{nameOf(id)} <span className="font-normal text-[var(--muted)]">(رقم {id})</span>
            <button type="button" onClick={() => setClients(c => c.filter(x => x !== id))} aria-label="إزالة"><Icon name="x" size={12} /></button></span>)}</div>
          <input value={q} onChange={e => setQ(e.target.value)} className={inp} placeholder="ابحث باسم العميل…" />
          {found.length > 0 && <div className="mt-1 max-h-48 overflow-y-auto rounded-xl border border-[var(--border)]">{found.map(c =>
            <button key={c.id} type="button" onClick={() => { setClients(x => [...x, c.id]); setQ(""); if (!title) setTitle(c.name); }} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-right text-sm hover:bg-[var(--sky-light)]">
              <span>{c.name}{c.names !== c.name && <span className="block text-[11px] text-[var(--muted)]">سابقاً: {c.names.split(" | ").filter(x => x !== c.name).join("، ")}</span>}</span><span className="shrink-0 text-[11px] text-[var(--muted)]">رقم {c.id} · {num(c.invoices)} فاتورة · آخرها {dLabelY(c.last)}</span></button>)}</div>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={lbl}>تاريخ البداية (مثل تاريخ فاتورة الجهاز)</label><input type="date" value={start} onChange={e => setStart(e.target.value)} className={inp} /></div>
          <div><label className={lbl}>المدة بالأشهر</label><input type="number" min="1" max="36" value={months} onChange={e => setMonths(e.target.value)} className={inp} /></div>
        </div>

        <div className="rounded-xl bg-[var(--bg)] p-3">
          <p className="mb-2 text-xs font-bold">الحافز المقدَّم للعيادة</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className={lbl}>النوع</label><select value={ik} onChange={e => setIk(e.target.value)} className={inp}>{Object.entries(choices.incentive_kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label className={lbl}>الوصف</label><input value={idesc} onChange={e => setIdesc(e.target.value)} className={inp} placeholder="مثال: جهاز GROW" /></div>
            <div><label className={lbl}>التكلفة على الشركة (ر.س)</label><input type="number" min="0" value={icost} onChange={e => setIcost(e.target.value)} className={inp} /></div>
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between"><label className="text-xs font-bold text-[var(--muted)]">الالتزام الشرائي لكل صنف</label>
            <button type="button" onClick={() => setItems(x => [...x, { product_id: "", total_qty: "", plan: evenPlan(0, m).map(String), custom: false }])} className="text-xs font-bold text-[var(--navy)] hover:underline">+ إضافة صنف</button></div>
          {items.length === 0 && <p className="rounded-xl border border-dashed border-[var(--border)] p-3 text-center text-xs text-[var(--muted)]">أضف الأصناف التي تلتزم العيادة بشرائها، أو حدّد التزاماً بقيمة المبيعات أدناه.</p>}
          <div className="space-y-2">{items.map((it, i) => <div key={i} className="rounded-xl border border-[var(--border)] p-3">
            <div className="grid grid-cols-[1fr_7rem_auto] items-end gap-2">
              <div><label className={lbl}>الصنف</label><select value={it.product_id} onChange={e => setItem(i, { product_id: e.target.value })} className={inp}>
                <option value="">— اختر الصنف —</option>{choices.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
              <div><label className={lbl}>الإجمالي</label><input type="number" min="0" value={it.total_qty} onChange={e => setItem(i, { total_qty: e.target.value })} className={inp} /></div>
              <button type="button" onClick={() => setItems(x => x.filter((_, j) => j !== i))} className="mb-2 text-red-700" aria-label="حذف الصنف"><Icon name="trash" size={15} /></button>
            </div>
            <div className="mt-2">
              <p className="mb-1 text-[11px] text-[var(--muted)]">التوزيع الشهري {it.custom ? "(معدّل)" : "(موزّع بالتساوي — يمكن تعديله)"}</p>
              <div className="flex flex-wrap gap-1.5">{it.plan.map((p, k) => <label key={k} className="flex items-center gap-1 text-[11px]"><span className="text-[var(--muted)]">ش{k + 1}</span>
                <input type="number" min="0" value={p} onChange={e => setItem(i, { custom: true, plan: it.plan.map((x, j) => j === k ? e.target.value : x) })} className="w-16 rounded-lg border border-[var(--border)] px-2 py-1 text-xs" /></label>)}</div>
              {it.custom && Math.abs(it.plan.reduce((s, x) => s + (Number(x) || 0), 0) - (Number(it.total_qty) || 0)) > 0.001 &&
                <p className="mt-1 text-[11px] text-amber-700">مجموع التوزيع ({num(it.plan.reduce((s, x) => s + (Number(x) || 0), 0))}) لا يساوي الإجمالي.</p>}
            </div>
          </div>)}</div>
        </div>
        <div><label className={lbl}>التزام بقيمة المبيعات خلال المدة (ر.س قبل الضريبة — اختياري)</label><input type="number" min="0" value={target} onChange={e => setTarget(e.target.value)} className={inp} /></div>

        <div className="rounded-xl bg-[var(--bg)] p-3">
          <p className="mb-2 text-xs font-bold">المكافأة عند تحقق الالتزام (اختياري)</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className={lbl}>النوع</label><select value={rk} onChange={e => setRk(e.target.value)} className={inp}>{Object.entries(choices.reward_kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            {rk !== "none" && <>
              <div><label className={lbl}>القيمة (ر.س)</label><input type="number" min="0" value={rval} onChange={e => setRval(e.target.value)} className={inp} /></div>
              <div><label className={lbl}>الوصف</label><input value={rdesc} onChange={e => setRdesc(e.target.value)} className={inp} placeholder="مثال: إشعار دائن" /></div>
            </>}
          </div>
        </div>
        <div><label className={lbl}>ملاحظات (اختياري)</label><textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} className={inp} placeholder="مثال: السداد خلال 30 يوماً من تاريخ الفاتورة" /></div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-xl px-4 py-2 text-xs font-bold text-[var(--muted)]">إلغاء</button>
        <button type="button" disabled={saving} onClick={() => void save()} className="rounded-xl bg-[var(--navy)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{saving ? "جارٍ الحفظ…" : "حفظ"}</button>
      </div>
    </div>
  </div>;
}
