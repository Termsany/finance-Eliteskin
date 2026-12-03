"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { STATUS_LABEL, lineAmount, orderAmount, priceFor, offsetMessage,
  type OffsetItem, type OffsetOrder, type OffsetPrice, type OffsetRow, type OffsetStatus, type SupplierLine } from "@/lib/offsets";
import { sar } from "./kit";
import { Tile } from "./summary";

type Data = { today: string; rows: OffsetRow[]; suppliers: SupplierLine[]; prices: OffsetPrice[];
  suppliers_list: string[]; clients_list: string[]; products: Array<{ id: number; name: string }>;
  totals: { open: number; printed: number; collected: number; short: number; late: number; late_amount: number; settled_month: number } };

const ST: Record<OffsetStatus, string> = { printed: "bg-slate-100 text-slate-700", collected: "bg-amber-50 text-amber-800", settled: "bg-emerald-50 text-emerald-700" };
const k = (n: number) => Math.round(n).toLocaleString("en-US");

/** «مقاصة الموردين»: every order from printed → collected → settled, and what each supplier still owes us in price differences. */
export function Offsets({ open }: { open: (kind: "supplier", name: string) => void }) {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"orders" | "prices">("orders");
  const [form, setForm] = useState<OffsetOrder | "new" | null>(null);
  const [drill, setDrill] = useState<{ supplier: string; client: string | null } | null>(null);   // supplier → customer → invoices

  const load = useCallback(async () => {
    setBusy(true);
    const j = await fetch("/api/admin/finance/offsets", { cache: "no-store" }).then(r => r.json()).catch(() => null);
    setBusy(false);
    if (j?.totals) setD(j); else toast(j?.error || "تعذر تحميل المقاصة", "error");
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  async function move(id: number, body: Record<string, unknown>, ok: string) {
    const r = await fetch("/api/admin/finance/offsets/orders", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, ...body }) });
    const j = await r.json().catch(() => null);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); return false; }
    toast(ok, "success"); await load(); return true;
  }
  async function del(id: number) {
    if (!confirm("هل تريد حذف هذا الطلب؟")) return;
    const r = await fetch(`/api/admin/finance/offsets/orders?id=${id}`, { method: "DELETE" });
    if (r.ok) { toast("تم الحذف", "success"); await load(); } else toast("تعذر الحذف", "error");
  }

  if (!d) return <div className="h-64 animate-pulse rounded-[22px] bg-[var(--card)]" />;

  return <div className={`space-y-4 transition-opacity ${busy ? "opacity-60" : ""}`}>
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex gap-1 rounded-xl bg-[var(--sky-light)] p-1">
        <button type="button" onClick={() => setTab("orders")} className={seg(tab === "orders")}>الطلبات والمتابعة</button>
        <button type="button" onClick={() => setTab("prices")} className={seg(tab === "prices")}>الأسعار المتفق عليها</button>
      </div>
      <span className="mr-auto flex items-center gap-2">
        {tab === "orders" && <a href="/report/offsets" target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-xs font-bold text-[var(--navy)]"><Icon name="file" size={14} />تقرير PDF</a>}
        <button type="button" onClick={() => setForm("new")} className="flex items-center gap-1.5 rounded-full bg-[var(--navy)] px-3.5 py-2 text-xs font-bold text-white"><Icon name="pen" size={14} />طلب جديد</button>
      </span>
    </div>

    {tab === "prices" ? <Prices d={d} reload={load} toast={toast} />
      : <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="مستحق لنا لدى الموردين" value={sar(d.totals.open)} sub="فروق أسعار لم تُخصم بعد" tone={d.totals.open > 0 ? undefined : undefined} />
          <Tile label="لم تُحصَّل من العميل بعد" value={sar(d.totals.printed)} sub="طلبات طُبعت فقط" />
          <Tile label="حُصِّلت — في انتظار المقاصة" value={sar(d.totals.collected)} tone={d.totals.collected > 0 ? "warn" : undefined} sub="قبض المورد ويمكن مطالبته" />
          <Tile label="خُصم هذا الشهر" value={sar(d.totals.settled_month)} tone="good" sub={d.totals.short > 0 ? <span className="text-red-700">خصم ناقص بقيمة {sar(d.totals.short)}</span> : "مقاصات تمت"} />
        </div>

        {d.totals.late > 0 && <div className="rounded-2xl bg-amber-50 px-4 py-3 text-[13px] font-bold text-amber-900 ring-1 ring-amber-200">
          ⏰ {d.totals.late} طلب مضى عليه أكثر من 30 يوماً دون مقاصة بإجمالي {sar(d.totals.late_amount)} — طالِب الموردين بها.</div>}

        {/* a card per supplier with its full amount — tap it to see the amount per customer */}
        {!d.suppliers.length ? <div className="rounded-[22px] border border-[var(--border)] bg-[var(--card)] p-8 text-center text-sm text-[var(--muted)]">لا توجد مبالغ مفتوحة على الموردين حالياً. اضغط «طلب جديد» للتسجيل.</div>
          : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{d.suppliers.map(s => <button key={s.supplier} type="button" onClick={() => setDrill({ supplier: s.supplier, client: null })}
            className="rounded-[22px] border border-[var(--border)] bg-[var(--card)] p-4 text-right transition hover:-translate-y-0.5 hover:border-[var(--sky-border)] hover:shadow-lg">
            <div className="flex items-start justify-between gap-2"><b className="min-w-0 truncate text-[15px] text-[var(--ink)]">{s.supplier}</b>
              {s.late > 0 && <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-bold text-amber-800">⏰ {s.late} متأخر</span>}</div>
            <div className="mt-1.5 text-[24px] font-extrabold tabular-nums text-[var(--navy)]">{sar(s.open)}</div>
            <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">مطلوب مقاصته · {s.orders} طلب{s.collected > 0 ? ` · ${sar(s.collected)} حصّلها المورد بانتظار المقاصة` : ""}</div>
            <div className="mt-2 text-[11.5px] font-bold text-[var(--navy)]">المبلغ على كل عميل ‹</div>
          </button>)}</div>}
        <div className="text-[11px] text-[var(--muted)]">تُسجَّل المقاصة في دفترة، فيُخصم الفرق تلقائياً من رصيد المورد في «الموردين». ويقتصر دور البرنامج هنا على متابعة الطلبات حتى إتمام المقاصة.</div>
      </>}

    {form && <OrderForm order={form} d={d} onClose={() => setForm(null)} reload={load} toast={toast} />}
    {drill && <Drill d={d} supplier={drill.supplier} client={drill.client}
      onPick={c => setDrill({ supplier: drill.supplier, client: c })}
      onBack={() => drill.client ? setDrill({ supplier: drill.supplier, client: null }) : setDrill(null)}
      onClose={() => setDrill(null)} move={move} del={del} edit={o => setForm(o)} openSup={() => open("supplier", drill.supplier)} toast={toast} />}
  </div>;
}

/* ───────── supplier → customer → invoices drill-down ───────── */
function Drill({ d, supplier, client, onPick, onBack, onClose, move, del, edit, openSup, toast }: {
  d: Data; supplier: string; client: string | null; onPick: (c: string) => void; onBack: () => void; onClose: () => void;
  move: (id: number, body: Record<string, unknown>, ok: string) => Promise<boolean>; del: (id: number) => void; edit: (o: OffsetOrder) => void; openSup: () => void; toast: (m: string, t?: "success" | "error") => void }) {
  const [openRow, setOpenRow] = useState<number | null>(null);
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === "Escape") onBack(); }; document.addEventListener("keydown", h); return () => document.removeEventListener("keydown", h); }, [onBack]);
  const supRows = d.rows.filter(r => r.supplier === supplier);
  // level 1: the amount per customer
  const clients = useMemo(() => {
    const by = new Map<string, { client: string; open: number; amount: number; orders: number; late: number }>();
    for (const r of supRows) { const g = by.get(r.client) || { client: r.client, open: 0, amount: 0, orders: 0, late: 0 };
      g.open += r.open; g.amount += r.amount; g.orders++; if (r.late) g.late++; by.set(r.client, g); }
    return [...by.values()].sort((a, b) => b.open - a.open || b.amount - a.amount);
  }, [supRows]);
  const orders = client ? supRows.filter(r => r.client === client).sort((a, b) => b.open - a.open || b.order_date.localeCompare(a.order_date)) : [];
  const title = client ? `${supplier} ← ${client}` : supplier;
  const openTotal = client ? orders.reduce((s, r) => s + r.open, 0) : clients.reduce((s, c) => s + c.open, 0);

  return <div dir="rtl" className="fixed inset-0 z-[90] flex items-end justify-center bg-[#0b1d20]/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
    <div onClick={e => e.stopPropagation()} className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-[var(--card)] sm:rounded-3xl">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
        <button type="button" onClick={onBack} aria-label="رجوع" className="flex items-center gap-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--navy)] hover:bg-[var(--sky-light)]"><span className="text-[14px]">›</span>رجوع</button>
        <div className="min-w-0"><div className="truncate text-[15px] font-extrabold text-[var(--ink)]">{title}</div>
          <div className="text-[11.5px] text-[var(--muted)]">{client ? `${orders.length} فاتورة` : `${clients.length} عميل`} · مطلوب مقاصته {sar(openTotal)}</div></div>
        <button type="button" onClick={onClose} aria-label="إغلاق" className="mr-auto grid h-8 w-8 place-items-center rounded-full text-lg hover:bg-[var(--sky-light)]">✕</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
        {!client ? <>
          {/* the amount per customer — tap a customer to see its invoices */}
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[12px] text-[var(--muted)]">المبلغ على كل عميل — اضغط على العميل لعرض فواتيره</span>
            <button type="button" onClick={() => { navigator.clipboard?.writeText(offsetMessage(supplier, d.rows)).then(() => toast("تم نسخ رسالة واتساب", "success")).catch(() => toast("تعذر النسخ", "error")); }} className="rounded-full border border-[var(--border)] px-3 py-1.5 text-[11px] font-bold text-[var(--navy)]">رسالة واتساب للمورد</button>
          </div>
          <div className="space-y-2">{clients.map(c => <button key={c.client} type="button" onClick={() => onPick(c.client)}
            className="flex w-full items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--card)] px-4 py-3 text-right transition hover:bg-[var(--sky-light)]">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${c.late > 0 ? "bg-amber-500" : c.open > 0 ? "bg-[var(--sky)]" : "bg-emerald-500"}`} />
            <span className="min-w-0 flex-1"><b className="block truncate text-[14px] text-[var(--ink)]">{c.client}</b>
              <span className="text-[11.5px] text-[var(--muted)]">{c.orders} طلب{c.late > 0 ? ` · ⏰ ${c.late} متأخر` : ""}</span></span>
            <b className="shrink-0 tabular-nums text-[16px] text-[var(--navy)]">{c.open ? sar(c.open) : <span className="text-emerald-700 text-[13px]">تمت المقاصة</span>}</b>
            <span className="shrink-0 text-[var(--muted)]">‹</span>
          </button>)}</div>
        </> : <>
          {/* the invoices for this supplier + customer */}
          <div className="divide-y divide-[var(--border)] overflow-hidden rounded-2xl border border-[var(--border)]">{orders.map(r => <OrderRow key={r.id} r={r} today={d.today}
            on={openRow === r.id} toggle={() => setOpenRow(openRow === r.id ? null : r.id)}
            move={move} del={del} edit={() => edit(r as unknown as OffsetOrder)} openSup={openSup}
            msg={() => { navigator.clipboard?.writeText(offsetMessage(supplier, d.rows)).then(() => toast("تم نسخ رسالة واتساب", "success")).catch(() => toast("تعذر النسخ", "error")); }} />)}</div>
        </>}
      </div>
    </div>
  </div>;
}

const seg = (on: boolean) => `rounded-lg px-3 py-1.5 text-xs font-bold transition ${on ? "bg-[var(--card)] text-[var(--navy)] shadow-sm" : "text-[var(--muted)] hover:text-[var(--navy)]"}`;

function OrderRow({ r, today, on, toggle, move, del, edit, openSup, msg }: {
  r: OffsetRow; today: string; on: boolean; toggle: () => void;
  move: (id: number, body: Record<string, unknown>, ok: string) => Promise<boolean>; del: (id: number) => void; edit: () => void; openSup: () => void; msg: () => void }) {
  return <div className={r.late ? "bg-amber-50/40" : ""}>
    <button type="button" onClick={toggle} aria-expanded={on} className="grid w-full grid-cols-2 items-center gap-x-3 gap-y-1 px-4 py-3 text-right transition hover:bg-[var(--sky-light)] sm:px-5 md:grid-cols-[minmax(0,1fr)_130px_120px_110px]">
      <span className="col-span-2 flex min-w-0 items-center gap-2 md:col-span-1">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${r.status === "settled" ? "bg-emerald-500" : r.status === "collected" ? "bg-amber-500" : "bg-slate-400"}`} />
        <span className="min-w-0"><b className="block truncate text-[14px] text-[var(--ink)]">{r.supplier} <span className="font-normal text-[var(--muted)]">← {r.client}</span></b>
          <span className="text-[11px] text-[var(--muted)]">{r.order_date}{r.ref ? ` · فاتورة ${r.ref}` : ""} · {r.items.length} صنف{r.late ? ` · ⏰ ${r.age} يوم` : ""}</span></span></span>
      <span className="text-left"><span className="text-[10px] text-[var(--muted)] md:hidden">المطلوب </span><b className="text-[15px] tabular-nums text-[var(--navy)]">{r.open ? sar(r.open) : "—"}</b>
        {r.short > 0 && <span className="block text-[10px] font-bold text-red-700">خصم ناقص</span>}</span>
      <span className="text-left"><span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold ${ST[r.status]}`}>{STATUS_LABEL[r.status]}</span></span>
      <span className="text-left tabular-nums text-[var(--muted)]"><span className="text-[10px] md:hidden">الإجمالي </span>{sar(r.amount)}</span>
    </button>
    {on && <div className="bg-[var(--bg)] px-4 pb-3 pt-1 sm:px-5">
      <div className="divide-y divide-[var(--border)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)]">
        <div className="grid grid-cols-[minmax(0,1fr)_60px_90px_90px_90px] gap-2 bg-[var(--sky-light)] px-3 py-1.5 text-[10.5px] font-bold text-[var(--muted)]">
          <span>الصنف</span><span className="text-left">كمية</span><span className="text-left">سعر العميل</span><span className="text-left">سعري</span><span className="text-left">الفرق</span></div>
        {r.items.map((it, i) => <div key={i} className="grid grid-cols-[minmax(0,1fr)_60px_90px_90px_90px] gap-2 px-3 py-1.5 text-[12.5px]">
          <span className="truncate">{it.item}</span><span className="text-left tabular-nums">{it.qty}</span>
          <span className="text-left tabular-nums text-[var(--muted)]">{k(it.client_price)}</span><span className="text-left tabular-nums text-[var(--muted)]">{k(it.my_price)}</span>
          <b className="text-left tabular-nums">{k(lineAmount(it))}</b></div>)}
      </div>
      {r.status === "settled" && <div className="mt-2 text-[12px] text-[var(--muted)]">خُصم {sar(r.settled_amount)} بتاريخ {r.settled_at}{r.short > 0 ? <span className="font-bold text-red-700"> · متبقٍّ {sar(r.short)} لم يُخصم</span> : ""}</div>}
      {r.note && <div className="mt-1 text-[12px] text-[var(--muted)]">📝 {r.note}</div>}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {r.status === "printed" && <Act onClick={() => { const date = prompt("تاريخ تحصيل المورد من العميل (YYYY-MM-DD):", today); if (date) void move(r.id, { action: "collect", date }, "تم تسجيل تحصيل المورد"); }}>المورد حصّل</Act>}
        {r.status === "collected" && <Act onClick={() => void move(r.id, { action: "uncollect" }, "أُعيد إلى حالة «طُبع»")}>تراجع</Act>}
        {r.status !== "settled" && <Act primary onClick={() => { const date = prompt("تاريخ المقاصة (YYYY-MM-DD):", today); if (!date) return; const amount = prompt(`المبلغ المخصوم فعلياً (المحسوب ${k(r.amount)}):`, String(Math.round(r.amount))); if (amount !== null) void move(r.id, { action: "settle", date, amount }, "تم تسجيل المقاصة"); }}>سجّل المقاصة</Act>}
        {r.status === "settled" && <Act onClick={() => void move(r.id, { action: "unsettle" }, "أُعيد فتح المقاصة")}>إعادة فتح المقاصة</Act>}
        {r.short > 0 && <Act onClick={() => void move(r.id, { action: "close_short" }, "تم إقفال الفرق")}>إقفال الفرق الناقص</Act>}
        <Act onClick={msg}>رسالة واتساب</Act>
        <Act onClick={openSup}>كشف حساب المورد</Act>
        {r.status !== "settled" && <Act onClick={edit}>تعديل</Act>}
        <Act danger onClick={() => del(r.id)}>حذف</Act>
      </div>
    </div>}
  </div>;
}

function Act({ children, onClick, primary, danger }: { children: React.ReactNode; onClick: () => void; primary?: boolean; danger?: boolean }) {
  return <button type="button" onClick={onClick} className={`rounded-full px-3 py-1.5 text-xs font-bold ${primary ? "bg-[var(--navy)] text-white" : danger ? "border border-red-200 bg-white text-red-700" : "border border-[var(--border)] bg-[var(--card)] text-[var(--navy)]"}`}>{children}</button>;
}

/* ───────── order form ───────── */
function OrderForm({ order, d, onClose, reload, toast }: { order: OffsetOrder | "new"; d: Data; onClose: () => void; reload: () => Promise<void>; toast: (m: string, t?: "success" | "error") => void }) {
  const isNew = order === "new";
  const o = isNew ? null : order;
  const [supplier, setSupplier] = useState(o?.supplier || "");
  const [client, setClient] = useState(o?.client || "");
  const [date, setDate] = useState(o?.order_date || d.today);
  const [ref, setRef] = useState(o?.ref || "");
  const [note, setNote] = useState(o?.note || "");
  const [items, setItems] = useState<OffsetItem[]>(o?.items.length ? o.items : [{ item: "", product_id: null, qty: 1, client_price: 0, my_price: 0 }]);
  const [saving, setSaving] = useState(false);
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; document.addEventListener("keydown", h); return () => document.removeEventListener("keydown", h); }, [onClose]);

  const setIt = (i: number, patch: Partial<OffsetItem>) => setItems(xs => xs.map((it, j) => j === i ? { ...it, ...patch } : it));
  // when the item name matches an agreed price for this supplier+client, prefill the two prices
  const fill = (i: number, name: string) => {
    const p = priceFor(d.prices, supplier, client, name);
    setIt(i, p ? { item: name, product_id: p.product_id, client_price: p.client_price, my_price: p.my_price } : { item: name });
  };
  const total = orderAmount({ items });

  async function save() {
    setSaving(true);
    const body = { supplier, client, order_date: date, ref, note, items };
    const r = await fetch("/api/admin/finance/offsets/orders", { method: isNew ? "POST" : "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(isNew ? body : { id: o!.id, ...body }) });
    const j = await r.json().catch(() => null); setSaving(false);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast(isNew ? "تم تسجيل الطلب" : "تم التعديل", "success"); await reload(); onClose();
  }

  return <div className="fixed inset-0 z-[90] flex items-end justify-center bg-[#0b1d20]/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
    <div dir="rtl" onClick={e => e.stopPropagation()} className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-[var(--card)] sm:rounded-3xl">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-3">
        <b className="text-[15px]">{isNew ? "طلب مقاصة جديد" : "تعديل الطلب"}</b>
        <button type="button" onClick={onClose} aria-label="إغلاق" className="grid h-8 w-8 place-items-center rounded-full text-lg hover:bg-[var(--sky-light)]">✕</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="المورد"><input list="off-sup" value={supplier} onChange={e => setSupplier(e.target.value)} className={inp} placeholder="اسم المورد" /></Field>
          <Field label="العميل"><input list="off-cli" value={client} onChange={e => setClient(e.target.value)} className={inp} placeholder="أي اسم — لا يُشترط وجوده في دفترة" /></Field>
          <Field label="تاريخ الطباعة"><input type="date" value={date} onChange={e => setDate(e.target.value)} className={inp} /></Field>
          <Field label="رقم فاتورة المورد (اختياري)"><input value={ref} onChange={e => setRef(e.target.value)} className={inp} placeholder="للرجوع إليها" /></Field>
        </div>
        <datalist id="off-sup">{d.suppliers_list.map(s => <option key={s} value={s} />)}</datalist>
        <datalist id="off-cli">{d.clients_list.map(c => <option key={c} value={c} />)}</datalist>
        <datalist id="off-prod">{d.products.map(p => <option key={p.id} value={p.name} />)}</datalist>

        <div className="mt-4 mb-1 flex items-center justify-between"><b className="text-[13px]">الأصناف والكميات</b>
          <span className="text-[11px] text-[var(--muted)]">الفرق = (سعر العميل − سعري) × الكمية</span></div>
        <div className="space-y-2">
          <div className="hidden grid-cols-[minmax(0,1fr)_64px_92px_92px_84px_28px] gap-1.5 px-1 text-[10.5px] font-bold text-[var(--muted)] sm:grid">
            <span>الصنف</span><span>كمية</span><span>سعر العميل</span><span>سعري</span><span>الفرق</span><span /></div>
          {items.map((it, i) => <div key={i} className="grid grid-cols-[minmax(0,1fr)_64px_92px_92px_84px_28px] items-center gap-1.5">
            <input list="off-prod" value={it.item} onChange={e => fill(i, e.target.value)} className={inp} placeholder="اسم الصنف" />
            <input type="number" step="any" min="0" value={it.qty || ""} onChange={e => setIt(i, { qty: Number(e.target.value) })} className={inp} />
            <input type="number" step="any" min="0" value={it.client_price || ""} onChange={e => setIt(i, { client_price: Number(e.target.value) })} className={inp} />
            <input type="number" step="any" min="0" value={it.my_price || ""} onChange={e => setIt(i, { my_price: Number(e.target.value) })} className={inp} />
            <b className="tabular-nums text-[13px] text-[var(--navy)]">{k(lineAmount(it))}</b>
            <button type="button" onClick={() => setItems(xs => xs.length > 1 ? xs.filter((_, j) => j !== i) : xs)} aria-label="إزالة" className="text-[var(--muted)] hover:text-red-600">✕</button>
          </div>)}
        </div>
        <button type="button" onClick={() => setItems(xs => [...xs, { item: "", product_id: null, qty: 1, client_price: 0, my_price: 0 }])} className="mt-2 rounded-full border border-dashed border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--navy)]">+ صنف</button>

        <Field label="ملاحظة (اختياري)" className="mt-3"><input value={note} onChange={e => setNote(e.target.value)} className={inp} /></Field>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3">
        <span className="text-sm">المطلوب للمقاصة: <b className="text-[17px] tabular-nums text-[var(--navy)]">{sar(total)}</b></span>
        <span className="flex gap-2"><button type="button" onClick={onClose} className="rounded-full px-4 py-2 text-sm font-bold text-[var(--muted)]">إلغاء</button>
          <button type="button" disabled={saving} onClick={() => void save()} className="rounded-full bg-[var(--navy)] px-5 py-2 text-sm font-bold text-white disabled:opacity-60">{saving ? "جارٍ الحفظ…" : "حفظ"}</button></span>
      </div>
    </div>
  </div>;
}

/* ───────── agreed prices ───────── */
function Prices({ d, reload, toast }: { d: Data; reload: () => Promise<void>; toast: (m: string, t?: "success" | "error") => void }) {
  const [supplier, setSupplier] = useState(""); const [client, setClient] = useState(""); const [item, setItem] = useState("");
  const [cp, setCp] = useState(""); const [mp, setMp] = useState(""); const [saving, setSaving] = useState(false);
  async function add() {
    setSaving(true);
    const r = await fetch("/api/admin/finance/offsets/prices", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ supplier, client, item, client_price: cp, my_price: mp }) });
    const j = await r.json().catch(() => null); setSaving(false);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast("تم تسجيل السعر", "success"); setItem(""); setCp(""); setMp(""); await reload();
  }
  async function del(id: number) { const r = await fetch(`/api/admin/finance/offsets/prices?id=${id}`, { method: "DELETE" }); if (r.ok) { toast("تم الحذف", "success"); await reload(); } }
  const diff = (Number(cp) || 0) - (Number(mp) || 0);
  return <div className="space-y-4">
    <div className="rounded-[22px] border border-[var(--border)] bg-[var(--card)] p-4 sm:p-5">
      <b className="text-[14px]">تسجيل سعر متفق عليه</b>
      <p className="mb-3 mt-0.5 text-[12px] text-[var(--muted)]">اترك حقل العميل فارغاً إذا كان السعر موحّداً لجميع العملاء لدى هذا المورد. يظهر السعر تلقائياً عند كتابة الصنف في الطلب.</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
        <input list="off-sup" value={supplier} onChange={e => setSupplier(e.target.value)} className={inp} placeholder="المورد" />
        <input list="off-cli" value={client} onChange={e => setClient(e.target.value)} className={inp} placeholder="العميل (أو الكل)" />
        <input list="off-prod" value={item} onChange={e => setItem(e.target.value)} className={inp} placeholder="الصنف" />
        <input type="number" step="any" min="0" value={cp} onChange={e => setCp(e.target.value)} className={inp} placeholder="سعر العميل" />
        <input type="number" step="any" min="0" value={mp} onChange={e => setMp(e.target.value)} className={inp} placeholder="سعري من المورد" />
      </div>
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[12px] text-[var(--muted)]">الفرق لكل قطعة: <b className="tabular-nums text-[var(--navy)]">{k(diff)} ر.س</b></span>
        <button type="button" disabled={saving || !supplier || !item} onClick={() => void add()} className="rounded-full bg-[var(--navy)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{saving ? "…" : "حفظ السعر"}</button>
      </div>
      <datalist id="off-sup">{d.suppliers_list.map(s => <option key={s} value={s} />)}</datalist>
      <datalist id="off-cli">{d.clients_list.map(c => <option key={c} value={c} />)}</datalist>
      <datalist id="off-prod">{d.products.map(p => <option key={p.id} value={p.name} />)}</datalist>
    </div>
    <div className="overflow-hidden rounded-[22px] border border-[var(--border)] bg-[var(--card)]">
      {!d.prices.length ? <div className="p-8 text-center text-sm text-[var(--muted)]">لا توجد أسعار متفق عليها بعد</div>
        : <div className="-mx-0 overflow-x-auto"><table className="w-full min-w-[560px] text-sm">
          <thead className="bg-[var(--sky-light)] text-[11px] text-[var(--muted)]"><tr><th className="p-2.5 text-right">المورد</th><th className="p-2.5 text-right">العميل</th><th className="p-2.5 text-right">الصنف</th><th className="p-2.5 text-left">سعر العميل</th><th className="p-2.5 text-left">سعري</th><th className="p-2.5 text-left">الفرق</th><th /></tr></thead>
          <tbody className="divide-y divide-[var(--border)]">{d.prices.map(p => <tr key={p.id}>
            <td className="p-2.5 font-bold">{p.supplier}</td><td className="p-2.5 text-[var(--muted)]">{p.client || "الكل"}</td><td className="p-2.5">{p.item}</td>
            <td className="p-2.5 text-left tabular-nums text-[var(--muted)]">{k(p.client_price)}</td><td className="p-2.5 text-left tabular-nums text-[var(--muted)]">{k(p.my_price)}</td>
            <td className="p-2.5 text-left font-bold tabular-nums text-[var(--navy)]">{k(p.client_price - p.my_price)}</td>
            <td className="p-2.5 text-left"><button type="button" onClick={() => void del(p.id)} aria-label="حذف" className="text-[var(--muted)] hover:text-red-600">✕</button></td></tr>)}</tbody>
        </table></div>}
    </div>
  </div>;
}

const inp = "w-full rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm";
function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return <label className={`block ${className}`}><span className="mb-1 block text-[12px] font-semibold text-[var(--muted)]">{label}</span>{children}</label>;
}
