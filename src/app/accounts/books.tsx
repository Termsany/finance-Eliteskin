"use client";
import { Icon } from "@/components/Icon";
import type { AccData } from "./AccountsHub";
import { sar, num, pct, mLabel, C, Card, MonthChart } from "./kit";
import { Tile } from "./summary";
import { daysBetween, quarters, vatDeadline } from "@/lib/fmt";

type Mo = { m: string; sales: number; cogs: number; gross: number; opex: number; other: number; net: number; purchases: number; collected: number; vat_out: number; vat_in: number };
const months = (d: AccData) => d.monthly as unknown as Mo[];

/* ═══════════════ الأرباح والخسائر ═══════════════ */
/** The monthly income statement and its chart — shown inside «الأرباح والسيولة». */
export function Pnl({ d, pickMonth }: { d: AccData; pickMonth: (m: string) => void }) {
  const ms = months(d);
  const tot = ms.reduce((s, m) => ({ sales: s.sales + m.sales, cogs: s.cogs + m.cogs, gross: s.gross + m.gross, opex: s.opex + m.opex, other: s.other + m.other, net: s.net + m.net }), { sales: 0, cogs: 0, gross: 0, opex: 0, other: 0, net: 0 });
  type Row = { label: string; v: (m: Pick<Mo, "sales" | "cogs" | "gross" | "opex" | "other" | "net">) => number | null; pctRow?: boolean; strong?: boolean; tone?: boolean; minus?: boolean };
  const R: Row[] = [
    { label: "المبيعات (قبل الضريبة)", v: m => m.sales, strong: true },
    { label: "تكلفة البضاعة المباعة", v: m => m.cogs, minus: true },
    { label: "مجمل الربح", v: m => m.gross, strong: true },
    { label: "هامش مجمل الربح", v: m => m.sales ? m.gross / m.sales * 100 : null, pctRow: true },
    { label: "المصروفات التشغيلية", v: m => m.opex, minus: true },
    { label: "إيرادات أخرى", v: m => m.other },
    { label: "صافي الربح", v: m => m.net, strong: true, tone: true },
    { label: "هامش صافي الربح", v: m => m.sales ? m.net / m.sales * 100 : null, pctRow: true },
  ];
  const cell = (r: Row, v: number | null) => v === null ? "—" : r.pctRow ? pct(v) : `${r.minus && v ? "(" : ""}${num(v)}${r.minus && v ? ")" : ""}`;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-[13px] text-[var(--muted)]">الأرقام قبل الضريبة · تقرير شهري للشركاء جاهز للطباعة</span>
      <a href={`/report/month?m=${d.today.slice(0, 7)}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-full bg-[var(--navy)] px-3.5 py-2 text-xs font-bold text-white"><Icon name="file" size={14} />تقرير الشركاء PDF</a>
    </div>
    <Card title="قائمة الدخل" hint="الأرقام قبل الضريبة. اضغط على اسم أي شهر لاختيار ذلك الشهر وحده.">
      <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[640px] text-[13px] tabular-nums">
        <thead><tr className="border-b border-[var(--border)] text-xs text-[var(--muted)]"><th className="sticky right-0 bg-[var(--card)] p-2.5 text-right">البند</th>
          {ms.map(m => <th key={m.m} className="p-2.5"><button type="button" onClick={() => pickMonth(m.m)} className="font-bold hover:text-[var(--navy)] hover:underline">{mLabel(m.m, true)}</button></th>)}
          {ms.length > 1 && <th className="bg-[var(--sky-light)] p-2.5 font-bold text-[var(--ink)]">الإجمالي</th>}</tr></thead>
        <tbody>{R.map(r => <tr key={r.label} className={`border-b border-[var(--border)] ${r.strong ? "font-bold" : ""} ${r.pctRow ? "text-[12px] text-[var(--muted)]" : ""}`}>
          <td className="sticky right-0 bg-[var(--card)] p-2.5 text-right">{r.label}</td>
          {ms.map(m => { const v = r.v(m); return <td key={m.m} className={`p-2.5 text-center ${r.tone && v !== null ? v < 0 ? "text-red-700" : "text-emerald-700" : ""}`}>{cell(r, v)}</td>; })}
          {ms.length > 1 && (() => { const v = r.v(tot); return <td className={`bg-[var(--sky-light)] p-2.5 text-center ${r.tone && v !== null ? v < 0 ? "text-red-700" : "text-emerald-700" : ""}`}>{cell(r, v)}</td>; })()}
        </tr>)}</tbody></table></div>
      <div className="mt-2 text-[11px] text-[var(--muted)]">الأرقام بين القوسين تُطرح. المبالغ بالريال السعودي.</div>
    </Card>
    <Card title="الرسم البياني للأشهر"><MonthChart data={ms} series={[{ key: "gross", label: "مجمل ربح", color: C.teal }, { key: "opex", label: "مصروفات", color: C.orange }, { key: "net", label: "صافي ربح", color: C.green }]} onPick={pickMonth} height={170} /></Card>
  </div>;
}

/* ═══════════════ الضريبة ═══════════════ */
export function Vat({ d, range, today }: { d: AccData; range: [string, string]; today: string }) {
  const ms = months(d), k = d.kpi, vb = d.books?.vat;
  // one whole calendar quarter picked → its filing and payment deadline
  const q = quarters(range[1]).find(x => x.from === range[0] && x.to === range[1]);
  const due = q ? vatDeadline(q.to) : "", left = due ? daysBetween(today, due) : 0;
  const dueNote = !q ? (k.vat_payable > 0 ? "الواجب سداده للهيئة" : "لك استرداد")
    : today <= q.to ? `يُقدَّم ويُسدَّد قبل ${dLabel(due)} — بعد انتهاء الربع`
    : left >= 0 ? `يُقدَّم ويُسدَّد قبل ${dLabel(due)} — بعد ${left} يوماً` : `كان موعد التقديم والسداد ${dLabel(due)}`;
  return <div className="space-y-4">
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Tile label="ضريبة المبيعات (المخرجات)" value={sar(k.vat_out)} sub="المحصّلة من العملاء" />
      <Tile label="ضريبة المشتريات والمصروفات (المدخلات)" value={sar(k.vat_in)} sub="المدفوعة للموردين" />
      <div className="rounded-2xl bg-[var(--navy)] px-5 py-4 text-white">
        <div className="text-[13px] font-semibold opacity-85">{k.vat_payable >= 0 ? "صافي المستحق للهيئة (تقديري)" : "صافي لك استرداده (تقديري)"}</div>
        <div className="mt-1 text-[26px] font-bold tabular-nums">{sar(Math.abs(k.vat_payable))}</div>
        <div className={`mt-0.5 text-[12.5px] ${q && today > q.to && left >= 0 && left <= 10 ? "font-bold text-[var(--champagne)]" : "opacity-90"}`}>{dueNote}</div>
      </div>
    </div>
    {d.vat_return && <Card title="الإقرار الضريبي للفترة (صيغة هيئة الزكاة والضريبة)" hint="تقسيم تقديري من الفواتير والمصروفات على خانات الإقرار. ضريبة الاستيراد المدفوعة في الجمارك تُخصم ضريبةَ مدخلات لا مصروفًا (من حساب أو سند صرف اسمه يذكر ضريبة الاستيراد أو الجمارك). الإقرار الرسمي يُراجَع مع المحاسب.">
      <div className="grid gap-4 lg:grid-cols-2 text-[13px] tabular-nums">
        {[["المبيعات", [["1", "مبيعات خاضعة للنسبة الأساسية (15%)", d.vat_return.sales_standard], ["3–5", "مبيعات صفرية أو معفاة", d.vat_return.sales_zero], ["", "ضريبة المخرجات", d.vat_return.vat_out]]],
          ["المشتريات", [["7", "مشتريات ومصروفات خاضعة للنسبة الأساسية", d.vat_return.purchases_standard], ["8", "استيراد (بالريال)", d.vat_return.imports], ["", "ضريبة الاستيراد المدفوعة في الجمارك", d.vat_return.import_vat], ["10–11", "مشتريات صفرية أو معفاة أو بلا ضريبة", d.vat_return.purchases_zero], ["", "ضريبة المدخلات", d.vat_return.vat_in]]]].map(([t, rows]) =>
          <div key={t as string}><div className="mb-1 text-xs font-bold text-[var(--muted)]">{t as string}</div>
            {(rows as Array<[string, string, number]>).map(([box, label, v]) => <div key={label} className={`flex justify-between gap-2 border-b border-[var(--border)] py-1.5 ${box ? "" : "font-bold"}`}>
              <span>{box && <span className="ml-1.5 inline-block min-w-8 rounded bg-[var(--sky-light)] px-1 text-center text-[11px] text-[var(--muted)]">{box}</span>}{label}</span><span>{sar(v)}</span></div>)}</div>)}
      </div>
      <div className={`mt-3 flex justify-between rounded-xl p-3 font-bold ${d.vat_return.net > 0 ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-900"}`}>
        <span>{d.vat_return.net > 0 ? "صافي الضريبة المستحقة للهيئة" : "صافي ضريبة لك استردادها"}</span><span>{sar(Math.abs(d.vat_return.net))}</span></div>
      {d.vat_return.review && (() => { const r = d.vat_return.review, items = [
        r.import_by_currency.n > 0 && `${r.import_by_currency.n} فاتورة شراء صُنّفت استيراداً لأنها بعملة أجنبية فقط (${sar(r.import_by_currency.amount)})`,
        r.zero_by_no_tax.n > 0 && `${r.zero_by_no_tax.n} مستند صُنّف صفرياً أو معفى لأنه بلا ضريبة فقط (${sar(r.zero_by_no_tax.amount)})`,
        r.returns_unlinked.n > 0 && `${r.returns_unlinked.n} مرتجع غير مربوط بفاتورة، صُنّف بحسب ضريبة سطوره (${sar(r.returns_unlinked.amount)})`,
        r.returns_unconverted.n > 0 && `${r.returns_unconverted.n} مرتجع عملته أو سعر صرفه غير معروف، لم يُدخل في الأرقام بالريال (${r.returns_unconverted.amount.toLocaleString("en-US")} بعملته)`,
      ].filter(Boolean) as string[];
        return items.length ? <div role="note" className="mt-3 rounded-xl bg-amber-50 p-3 text-[12px] leading-6 text-amber-900"><b>بنود تحتاج مراجعة قبل الإقرار</b> (التصنيف قاعدة تقديرية لم يُعتمد بديلها بعد، وليست اعتماداً ضريبياً):
          <ul className="mr-4 list-disc">{items.map(x => <li key={x}>{x}</li>)}</ul></div> : null; })()}
    </Card>}
    <Card title="الضريبة شهراً بشهر" hint="التقدير من فواتير دفترة ومصروفاتها (ومنها ضريبة المصروفات المستبعدة من الأرباح كشراء الأصول). عمود الدفاتر من حسابات الضريبة (215) في القيود، دون قيود السداد للهيئة.">
      <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[640px] text-[13px] tabular-nums">
        <thead className="bg-[var(--sky-light)] text-xs text-[var(--muted)]"><tr><th className="p-2.5 text-right">الشهر</th><th className="p-2.5">المخرجات</th><th className="p-2.5">المدخلات</th><th className="p-2.5">الصافي (الفواتير)</th>
          {vb && <><th className="p-2.5">الصافي (الدفاتر)</th><th className="p-2.5">الفرق</th><th className="p-2.5">المسدّد للهيئة</th></>}</tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{ms.map(m => { const n = m.vat_out - m.vat_in, b = vb?.find(x => x.m === m.m); return <tr key={m.m}>
          <td className="p-2.5 font-bold">{mLabel(m.m, true)}</td><td className="p-2.5 text-center">{sar(m.vat_out)}</td><td className="p-2.5 text-center">{sar(m.vat_in)}</td>
          <td className={`p-2.5 text-center font-bold ${n > 0 ? "text-amber-700" : "text-emerald-700"}`}>{sar(n)}</td>
          {vb && <><td className="p-2.5 text-center font-bold">{b ? sar(b.net) : "—"}</td>
            <td className={`p-2.5 text-center ${b && Math.abs(b.diff) >= 1 ? "font-bold text-red-700" : "text-[var(--muted)]"}`}>{b && Math.abs(b.diff) >= 1 ? sar(b.diff) : "—"}</td>
            <td className="p-2.5 text-center text-[var(--muted)]">{b && b.settled ? sar(b.settled) : "—"}</td></>}
        </tr>; })}</tbody>
      </table></div>
      {vb && vb.some(b => Math.abs(b.diff) >= 1) && <p className="mt-2 rounded-xl bg-amber-50 p-2.5 text-[12px] leading-5 text-amber-900 ring-1 ring-amber-200">
        الإقرار يُبنى على الدفاتر. الفرق يعني فاتورة أو سند صرف بضريبة لم يُقيَّد في حساب الضريبة، أو قيدًا يدويًا على حساب الضريبة لا يقابله مستند — راجعه مع المحاسب قبل تقديم الإقرار.</p>}
    </Card>
  </div>;
}

const AR_M = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const dLabel = (iso: string) => `${+iso.slice(8, 10)} ${AR_M[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
