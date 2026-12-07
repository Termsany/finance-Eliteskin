"use client";
import { Fragment, useMemo, useState } from "react";
import { LEVELS, type Level, type ProfitRow, type RealProfit } from "@/lib/profitability";
import type { Tab } from "./AccountsHub";
import { sar, short, pct, C, Card, Hint } from "./kit";

type View = "clients" | "products" | "reps";
const VIEWS: Array<[View, string]> = [["clients", "العملاء"], ["products", "الأصناف"], ["reps", "المناديب"]];
const TONE: Record<Level, string> = {
  ok: "bg-emerald-50 text-emerald-700 ring-emerald-200", slow: "bg-sky-50 text-sky-800 ring-sky-200",
  weak: "bg-amber-50 text-amber-800 ring-amber-200", loss: "bg-red-50 text-red-700 ring-red-200",
};
const ORDER: Level[] = ["loss", "weak", "slow", "ok"];
const after = (r: Pick<ProfitRow, "samples" | "deals" | "comm" | "promo">) => r.samples + r.deals + r.comm + r.promo;

/* ─── where the real profit comes from: per customer, product and rep ─── */
export function RealProfitCard({ p, go }: { p: RealProfit; go: (t: Tab) => void }) {
  const [view, setView] = useState<View>("clients");
  const [only, setOnly] = useState<Level | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const v = p[view], t = v.total;
  const counts = useMemo(() => Object.fromEntries(ORDER.map(l => [l, v.rows.filter(r => r.level === l).length])) as Record<Level, number>, [v]);
  const rows = only ? v.rows.filter(r => r.level === only) : v.rows, shown = all ? rows : rows.slice(0, 15);
  const max = Math.max(1, ...v.rows.map(r => Math.abs(r.profit)));
  const gross = t.net - t.cogs, u = v.unassigned, uCost = u.samples + u.deals + u.promo + u.comm + u.money + u.cogs;
  const pick = (x: View) => { setView(x); setOnly(null); setOpen(null); setAll(false); };
  if (!p.clients.rows.length) return null;

  return <Card title="من أين يأتي الربح الحقيقي؟"
    hint={`الربح الحقيقي = المبيعات − تكلفة البضاعة − العينات − حوافز الاتفاقيات − العمولة − الصرف الترويجي − تكلفة الأموال (${p.money_pct}% سنوياً عن كل يوم بين الفاتورة وتحصيلها). الرواتب الثابتة والإيجار لا تُحمَّل هنا لأنها تُدفع في جميع الأحوال.`}
    right={<button type="button" onClick={() => go("products")} className="text-xs font-bold text-[var(--navy)] hover:underline">العمولة ونسب الأصناف ‹</button>}>

    {/* from the invoice's gross profit to the real profit */}
    <div className="mb-4 flex flex-wrap items-stretch gap-2 text-[12px]">
      <Step label="مجمل الربح من الفواتير" value={gross} />
      {([["العينات", t.samples], ["حوافز الاتفاقيات", t.deals], ["العمولة", t.comm], ["الصرف الترويجي", t.promo], ["تكلفة الأموال", t.money]] as Array<[string, number]>)
        .filter(([, n]) => n > 0).map(([l, n]) => <Step key={l} label={l} value={-n} />)}
      <Step label="الربح الحقيقي" value={t.profit} strong sub={t.margin === null ? undefined : `${pct(t.margin)} من المبيعات`} />
    </div>

    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="flex gap-1 rounded-[10px] bg-[var(--bg)] p-[3px] ring-1 ring-[var(--border)]">
        {VIEWS.map(([k, l]) => <button key={k} type="button" onClick={() => pick(k)}
          className={`rounded-lg px-3 py-1.5 text-[12.5px] font-bold ${view === k ? "bg-white text-[var(--navy)] shadow-sm" : "text-[var(--muted)]"}`}>{l}</button>)}
      </div>
      <div className="flex flex-wrap gap-1.5 text-[11.5px]">
        {ORDER.filter(l => counts[l] > 0).map(l => <button key={l} type="button" onClick={() => { setOnly(only === l ? null : l); setAll(false); }}
          className={`rounded-full px-2.5 py-1 font-bold ring-1 ${TONE[l]} ${only && only !== l ? "opacity-40" : ""}`}>{LEVELS[l]} {counts[l]}</button>)}
      </div>
    </div>

    <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[760px] text-[12.5px] tabular-nums">
      <thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]">
        <th className="p-2 text-right">{view === "clients" ? "العميل" : view === "products" ? "الصنف" : "المندوب"}</th>
        <th className="p-2">المبيعات</th><th className="p-2">مجمل الربح</th>
        <th className="p-2">تكاليف البيع<Hint text="العينات وحوافز الاتفاقيات والعمولة والصرف الترويجي." /></th>
        <th className="p-2">تكلفة الأموال<Hint text={`${p.money_pct}% سنوياً × قيمة الفاتورة × الأيام حتى تحصيلها، أو حتى اليوم إن لم تُحصَّل.`} /></th>
        <th className="p-2">الربح الحقيقي</th><th className="p-2">الهامش</th>
        <th className="p-2">أيام التحصيل<Hint text={`المتوسط من تاريخ الفاتورة إلى تحصيلها، موزوناً بالمبالغ. فوق ${p.slow_days} يوماً يُعدّ بطيء الدفع.`} /></th>
        <th className="p-2">التصنيف</th></tr></thead>
      <tbody>{shown.map(r => <Fragment key={r.key}>
        <tr onClick={() => setOpen(open === r.key ? null : r.key)} className={`cursor-pointer border-b border-[var(--border)] hover:bg-[var(--bg)] ${r.level === "loss" ? "bg-red-50/40" : ""}`}>
          <td className="max-w-[15rem] p-2 text-right"><div className="truncate font-semibold" title={r.name}>{r.name}</div>
            <div className="mt-1 h-1.5 rounded-full bg-[var(--bg)]"><div className="h-1.5 rounded-full" style={{ width: `${Math.abs(r.profit) / max * 100}%`, background: r.profit < 0 ? C.red : C.teal }} /></div></td>
          <td className="p-2 text-center">{short(r.net)}</td>
          <td className="p-2 text-center">{short(r.net - r.cogs)}</td>
          <td className="p-2 text-center text-[var(--muted)]">{after(r) ? <span dir="ltr">−{short(after(r))}</span> : "—"}</td>
          <td className="p-2 text-center text-[var(--muted)]">{r.money ? <span dir="ltr">−{short(r.money)}</span> : "—"}</td>
          <td className={`p-2 text-center font-bold ${r.profit < 0 ? "text-red-700" : ""}`}><span dir="ltr">{short(r.profit)}</span></td>
          <td className="p-2 text-center">{r.margin === null ? "—" : pct(r.margin)}</td>
          <td className={`p-2 text-center ${r.days !== null && r.days > p.slow_days ? "font-bold text-sky-800" : ""}`}>{r.days ?? "—"}</td>
          <td className="p-2 text-center"><span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${TONE[r.level]}`}>{LEVELS[r.level]}</span></td>
        </tr>
        {open === r.key && <tr className="border-b border-[var(--border)] bg-[var(--bg)]"><td colSpan={9} className="p-3 text-[12px] leading-6">
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <span>المبيعات <b>{sar(r.net)}</b></span><span>تكلفة البضاعة <b>{sar(r.cogs)}</b></span><span>العينات <b>{sar(r.samples)}</b></span>
            <span>حوافز الاتفاقيات <b>{sar(r.deals)}</b></span><span>العمولة <b>{sar(r.comm)}</b></span><span>الصرف الترويجي <b>{sar(r.promo)}</b></span>
            <span>تكلفة الأموال <b>{sar(r.money)}</b></span><span>الربح الحقيقي <b className={r.profit < 0 ? "text-red-700" : "text-emerald-700"}>{sar(r.profit)}</b></span></div>
          {r.why && <div className={`mt-1 font-bold ${r.level === "loss" ? "text-red-700" : r.level === "weak" ? "text-amber-800" : "text-[var(--muted)]"}`}>{r.why}</div>}
        </td></tr>}
      </Fragment>)}
      {!only && uCost > 0 && <tr className="border-b border-[var(--border)] text-[var(--muted)]">
        <td className="p-2 text-right">تكاليف لا تخص {view === "clients" ? "عميلاً" : "صنفاً"} بعينه<Hint text={view === "clients" ? "عينات لا يُعرف العميل الذي ذهبت إليه، والصرف الترويجي للمناديب، وحوافز اتفاقيات لم يشترِ عملاؤها في الفترة." : "حوافز اتفاقيات لم يشترِ عملاؤها في الفترة."} /></td>
        <td colSpan={4} /><td className="p-2 text-center font-bold text-red-700"><span dir="ltr">−{short(uCost)}</span></td><td colSpan={3} /></tr>}
      </tbody>
    </table></div>
    {rows.length > 15 && <button type="button" onClick={() => setAll(!all)} className="mt-2 text-xs font-bold text-[var(--navy)] hover:underline">{all ? "عرض أقل" : `عرض الكل (${rows.length})`}</button>}
    {!t.cost_known && <p className="mt-2 text-[11.5px] text-amber-800">تكلفة بعض الأصناف غير معروفة من فواتير الشراء، فيظهر ربحها أعلى من حقيقته.</p>}
  </Card>;
}

function Step({ label, value, strong, sub }: { label: string; value: number; strong?: boolean; sub?: string }) {
  return <div className={`min-w-[8.5rem] flex-1 rounded-xl px-3 py-2 ring-1 ${strong ? "bg-[var(--navy)] text-white ring-[var(--navy)]" : "bg-[var(--bg)] ring-[var(--border)]"}`}>
    <div className={`text-[11px] ${strong ? "text-white/75" : "text-[var(--muted)]"}`}>{label}</div>
    <div className={`text-[15px] font-bold tabular-nums ${!strong && value < 0 ? "text-red-700" : ""}`}>{value < 0 ? "−" : ""}{sar(Math.abs(value))}</div>
    {sub && <div className="text-[11px] text-white/75">{sub}</div>}
  </div>;
}
