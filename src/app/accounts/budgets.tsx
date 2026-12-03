"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { Card, Kpi, sar, num, mLabel, C, Pill } from "./kit";

export type Budget = {
  month: string; product_id: number; product_name: string; prev_units: number; prev_sales: number; unit_cost: number;
  sample_pct: number; promo_pct: number; sample_units: number; promo_amount: number; sample_override: number | null; promo_override: number | null;
  note: string; frozen: boolean; reps: string[]; sample_budget: number; promo_budget: number; sample_used: number; sample_used_cost: number; promo_used: number; pct_is_custom: boolean;
};

export function useBudgets(month: string) {
  const [rows, setRows] = useState<Budget[] | null>(null);
  const [freezeDay, setFreezeDay] = useState(7);
  const load = useCallback(async () => {
    const j = await fetch(`/api/admin/budgets?month=${month}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
    setRows(j?.rows || []); if (j?.freeze_day) setFreezeDay(j.freeze_day);
  }, [month]);
  useEffect(() => { void load(); }, [load]);
  return { rows, freezeDay, reload: load };
}

const th = "pb-2 px-1.5 text-right font-bold whitespace-nowrap", td = "py-2 px-1.5 whitespace-nowrap";
const Bar = ({ used, budget }: { used: number; budget: number }) => {
  const pct = budget > 0 ? used / budget * 100 : used > 0 ? 101 : 0, color = pct > 100 ? C.red : pct > 80 ? C.amber : C.green;
  return <div className="flex items-center gap-1.5"><div className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--bg)]"><div className="h-full rounded-full" style={{ width: `${Math.min(pct, 100)}%`, background: color }} /></div><span className="text-[10px] font-bold" style={{ color }}>{budget > 0 ? `${pct.toFixed(0)}%` : "—"}</span></div>;
};

/** Monthly sample and promotion budgets per product, computed from last month's sales and editable. */
export function BudgetsPanel({ month, months, onMonth }: { month: string; months: string[]; onMonth: (m: string) => void }) {
  const toast = useToast();
  const { rows, freezeDay, reload } = useBudgets(month);
  const [edit, setEdit] = useState<Budget | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = (rows || []).filter(r => all || r.reps.length > 0 || r.sample_used > 0 || r.promo_used > 0 || r.sample_override != null || r.promo_override != null);
  const tot = list.reduce((a, r) => ({ s: a.s + r.sample_budget * r.unit_cost, su: a.su + r.sample_used_cost, p: a.p + r.promo_budget, pu: a.pu + r.promo_used }), { s: 0, su: 0, p: 0, pu: 0 });
  async function recompute() {
    setBusy(true);
    const r = await fetch("/api/admin/budgets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ month }) });
    setBusy(false);
    if (r.ok) { toast("أُعيد حساب الميزانيات من مبيعات الشهر السابق، مع الإبقاء على الأرقام المعدّلة يدوياً.", "success"); await reload(); } else toast("تعذر إعادة الحساب.", "error");
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <select value={month} onChange={e => onMonth(e.target.value)} className="rounded-xl border border-[var(--border)] px-3 py-2 text-sm font-bold">{months.map(m => <option key={m} value={m}>{mLabel(m, true)}</option>)}</select>
      <button type="button" disabled={busy} onClick={() => void recompute()} className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-bold text-[var(--navy)] disabled:opacity-50"><Icon name="repeat" size={14} />{busy ? "جارٍ الحساب…" : "إعادة الحساب الآن"}</button>
      <label className="flex items-center gap-1.5 text-xs font-bold text-[var(--muted)]"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />عرض جميع الأصناف المبيعة</label>
    </div>
    <div className="rounded-xl bg-[var(--sky-light)] p-3 text-xs leading-6">
      تُحسب ميزانية كل صنف تلقائياً بداية الشهر من مبيعات الشهر السابق: <b>العينات</b> = الوحدات المبيعة × نسبة العينات، و<b>الدعاية</b> = صافي المبيعات × نسبة الدعاية.
      تتحدّث الأرقام مع كل مزامنة حتى يوم {freezeDay} من الشهر لاستيعاب الفواتير المتأخرة، ثم تثبت. ويمكن تعديل النسبة أو الرقم لأي صنف، ويظل الرقم المعدّل يدوياً ثابتاً.
    </div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi label={`ميزانية العينات — ${mLabel(month, true)}`} value={sar(tot.s)} sub="بمتوسط تكلفة الصنف" icon="samples" color={C.violet} />
      <Kpi label="المستخدم من العينات" value={sar(tot.su)} icon="wallet" color={tot.su > tot.s ? C.red : C.teal} />
      <Kpi label="ميزانية الدعاية" value={sar(tot.p)} icon="gift" color={C.amber} />
      <Kpi label="المستخدم من الدعاية" value={sar(tot.pu)} icon="wallet" color={tot.pu > tot.p ? C.red : C.teal} />
    </div>
    <Card title="الميزانيات حسب الصنف">
      {!rows ? <div className="h-32 animate-pulse rounded-xl bg-[var(--bg)]" /> : list.length === 0 ? <p className="py-6 text-center text-sm text-[var(--muted)]">لا توجد أصناف مربوطة بمناديب. اربط المناديب بأصنافهم من تبويب «المناديب»، أو فعّل «عرض جميع الأصناف المبيعة».</p> :
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]">
            <th className={th}>الصنف</th><th className={th}>مبيعات {mLabel(prevOf(month), true)}</th>
            <th className={th}>نسبة العينات</th><th className={th}>ميزانية العينات</th><th className={th}>المستخدم</th>
            <th className={th}>نسبة الدعاية</th><th className={th}>ميزانية الدعاية</th><th className={th}>المستخدم</th><th className={th} />
          </tr></thead>
          <tbody>{list.map(r => <tr key={r.product_id} className="border-b border-[var(--border)] last:border-0">
            <td className={td}><div className="font-bold">{r.product_name}</div><div className="text-[10.5px] text-[var(--muted)]">{r.reps.length ? r.reps.join("، ") : "غير مسند لمندوب"}</div></td>
            <td className={td}><div>{num(r.prev_units)} وحدة</div><div className="text-[10.5px] text-[var(--muted)]">{sar(r.prev_sales)}</div></td>
            <td className={td}>{r.sample_pct}%{r.pct_is_custom ? <span className="text-[var(--muted)]"> (للصنف)</span> : null}</td>
            <td className={td}><b>{num(r.sample_budget)}</b> وحدة{r.sample_override != null && <Pill text="معدّل يدوياً" cls="mr-1 bg-violet-50 text-violet-700 ring-violet-200" />}<div className="text-[10.5px] text-[var(--muted)]">{sar(r.sample_budget * r.unit_cost)}</div></td>
            <td className={td}><div>{num(r.sample_used)} وحدة</div><Bar used={r.sample_used} budget={r.sample_budget} /></td>
            <td className={td}>{r.promo_pct}%</td>
            <td className={td}><b>{sar(r.promo_budget)}</b>{r.promo_override != null && <Pill text="معدّل يدوياً" cls="mr-1 bg-violet-50 text-violet-700 ring-violet-200" />}</td>
            <td className={td}><div>{sar(r.promo_used)}</div><Bar used={r.promo_used} budget={r.promo_budget} /></td>
            <td className={td}><button type="button" onClick={() => setEdit(r)} className="rounded-lg px-2 py-1 font-bold text-[var(--navy)] hover:bg-[var(--sky-light)]"><Icon name="edit" size={14} /></button></td>
          </tr>)}</tbody>
        </table></div>}
      {rows && rows.some(r => !r.frozen) && <p className="mt-2 text-[11px] text-[var(--muted)]">أرقام هذا الشهر ما زالت تتحدّث مع المزامنة حتى يوم {freezeDay}.</p>}
    </Card>
    {edit && <EditBudget b={edit} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); toast("تم حفظ الميزانية.", "success"); await reload(); }} />}
  </div>;
}
const prevOf = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`; };

function EditBudget({ b, onClose, onSaved }: { b: Budget; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [sp, setSp] = useState(String(b.sample_pct)), [pp, setPp] = useState(String(b.promo_pct));
  const [asDefault, setAsDefault] = useState(true);
  const [so, setSo] = useState(b.sample_override != null ? String(b.sample_override) : ""), [po, setPo] = useState(b.promo_override != null ? String(b.promo_override) : "");
  const [note, setNote] = useState(b.note);
  const [saving, setSaving] = useState(false);
  const calcS = Math.round(b.prev_units * (Number(sp) || 0) / 100 * 1000) / 1000, calcP = Math.round(b.prev_sales * (Number(pp) || 0) / 100 * 100) / 100;
  async function save(extra: Record<string, unknown> = {}) {
    setSaving(true);
    const r = await fetch("/api/admin/budgets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({
      month: b.month, product_id: b.product_id, as_default: asDefault,
      ...(Number(sp) !== b.sample_pct || Number(pp) !== b.promo_pct ? { sample_pct: Number(sp), promo_pct: Number(pp) } : {}),
      sample_override: so.trim() === "" ? null : Number(so), promo_override: po.trim() === "" ? null : Number(po), note, ...extra }) });
    const j = await r.json().catch(() => null);
    setSaving(false);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ.", "error"); return; }
    onSaved();
  }
  async function resetPct() {
    await fetch("/api/admin/budgets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ product_id: b.product_id, reset_pct: true }) });
    toast("سيُستخدم للصنف من الشهر القادم النسب العامة المحددة في الإعدادات.", "success");
  }
  const inp = "w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm", lbl = "mb-1 block text-xs font-bold text-[var(--muted)]";
  return <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4" onClick={onClose}>
    <div className="w-full max-w-lg rounded-2xl bg-[var(--card)] p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
      <h3 className="font-extrabold text-[var(--navy)]">{b.product_name} — {mLabel(b.month, true)}</h3>
      <p className="mb-4 mt-1 text-xs text-[var(--muted)]">مبيعات الشهر السابق: {num(b.prev_units)} وحدة بقيمة {sar(b.prev_sales)}</p>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div><label className={lbl}>نسبة العينات % (من الوحدات)</label><input type="number" min="0" max="100" step="0.5" value={sp} onChange={e => setSp(e.target.value)} className={inp} />
            <p className="mt-1 text-[11px] text-[var(--muted)]">المحسوب: <b>{num(calcS)}</b> وحدة</p></div>
          <div><label className={lbl}>نسبة الدعاية % (من المبيعات)</label><input type="number" min="0" max="100" step="0.5" value={pp} onChange={e => setPp(e.target.value)} className={inp} />
            <p className="mt-1 text-[11px] text-[var(--muted)]">المحسوب: <b>{sar(calcP)}</b></p></div>
        </div>
        <label className="flex items-center gap-2 text-xs font-bold"><input type="checkbox" checked={asDefault} onChange={e => setAsDefault(e.target.checked)} />اعتماد النسبتين لهذا الصنف في الأشهر القادمة</label>
        <div className="rounded-xl bg-[var(--sky-light)] p-3">
          <p className="mb-2 text-xs font-bold">تحديد الميزانية يدوياً (اختياري)</p>
          <div className="grid grid-cols-2 gap-3">
            <div><label className={lbl}>العينات (وحدات)</label><input type="number" min="0" value={so} onChange={e => setSo(e.target.value)} placeholder={`المحسوب: ${num(calcS)}`} className={inp} /></div>
            <div><label className={lbl}>الدعاية (ر.س)</label><input type="number" min="0" value={po} onChange={e => setPo(e.target.value)} placeholder={`المحسوب: ${num(calcP)}`} className={inp} /></div>
          </div>
          <p className="mt-2 text-[11px] text-[var(--muted)]">اترك الحقل فارغاً لاعتماد الرقم المحسوب. الرقم اليدوي يخص هذا الشهر فقط ولا يتغير بإعادة الحساب.</p>
        </div>
        <div><label className={lbl}>ملاحظة (اختياري)</label><input value={note} onChange={e => setNote(e.target.value)} className={inp} placeholder="مثال: زيادة لحملة إطلاق" /></div>
      </div>
      <div className="mt-4 flex items-center justify-between gap-2">
        <div>{b.pct_is_custom && <button type="button" onClick={() => void resetPct()} className="text-xs font-bold text-[var(--muted)] hover:underline">العودة للنسب العامة</button>}</div>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="rounded-xl px-4 py-2 text-xs font-bold text-[var(--muted)]">إلغاء</button>
          <button type="button" disabled={saving} onClick={() => void save()} className="rounded-xl bg-[var(--navy)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{saving ? "جارٍ الحفظ…" : "حفظ"}</button>
        </div>
      </div>
    </div>
  </div>;
}
