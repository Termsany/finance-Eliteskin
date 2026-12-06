"use client";
import { Fragment, useCallback, useEffect, useState } from "react";
import { sendJson } from "@/lib/send-json";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import type { Detail, LineKey, Statements } from "@/lib/ledger";
import { Card, Hint, MONTHS } from "./kit";
import type { BalanceRecon } from "@/lib/balance-recon";
import { BankRec } from "./bank-rec";
import { Registers } from "./registers";
import { DaftraMatch } from "./daftra-match";
import { monthLabel, prevMonth, r2 } from "@/lib/fmt";

type Data = Statements & { recon: BalanceRecon | null; fiscal_year_start: number; journal_lines: number; synced_at: string | null };
type View = "income" | "balance" | "cash" | "tb" | "bank" | "reg" | "match";
const VIEWS: Array<[View, string]> = [["income", "قائمة الدخل"], ["balance", "المركز المالي"], ["cash", "التدفقات النقدية"], ["tb", "ميزان المراجعة"], ["bank", "مطابقة البنك"], ["reg", "الأصول والالتزامات"], ["match", "المطابقة مع دفترة"]];

/** Accounting style: 12,400 · (3,150) for negatives · — for zero. */
const acc = (n: number | null | undefined, d = 0) => n === null || n === undefined || Math.abs(n) < (d ? 0.005 : 0.5) ? "—"
  : n < 0 ? `(${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d })})` : n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

type Row = { label: string; values: Array<number | null>; kind?: "total" | "grand" | "head" | "sub"; details?: Array<Detail[] | null>; sign?: 1 | -1; note?: string; hint?: string };

/** Column heading: a period (from, to) or a single date. */
type Head = { k: string; top: string; date: string; date2?: string };
const per = (from: string, to: string): Head => ({ k: `${from}:${to}`, top: "الفترة", date: from, date2: to });
const at = (d: string): Head => ({ k: d, top: "في", date: d });

/** The app's balances next to Daftra's, as they stand today. */
function Recon({ r, open: openAll }: { r: BalanceRecon; open: () => void }) {
  const [open, setOpen] = useState(false);
  const off = r.controls.filter(c => Math.abs(c.diff) >= 1).length, gaps = r.accounts.gaps;
  const ok = !off && !gaps.length;
  return <div className={`rounded-xl p-3 text-xs ring-1 print:hidden ${ok ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200"}`}>
    <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-right font-bold">
      <span className="w-3 text-[10px]">{open ? "▾" : "◂"}</span>
      <span>مطابقة الأرصدة مع دفترة (اليوم): {ok ? "الأرصدة متطابقة" : [off ? `${off === 1 ? "رصيد إجمالي واحد" : "الرصيدان الإجماليان"} غير مطابق` : "", gaps.length ? `${gaps.length} حساب يختلف رصيده عن دفترة` : ""].filter(Boolean).join(" · ")}</span>
    </button>
    {open && <div className="mt-2 space-y-3">
      <table className="w-full text-[12px]"><thead><tr className="text-[11px] opacity-70"><th className="p-1 text-right">الرصيد</th><th className="p-1 text-left">من الفواتير</th><th className="p-1 text-left">في دفاتر دفترة</th><th className="p-1 text-left">الفرق</th></tr></thead>
        <tbody>{r.controls.map(c => <tr key={c.key} className="border-t border-current/10"><td className="p-1 font-bold">{c.label}</td>
          <td className="p-1 text-left tabular-nums" dir="ltr">{acc(c.app)}</td><td className="p-1 text-left tabular-nums" dir="ltr">{acc(c.books)}</td>
          <td className={`p-1 text-left font-bold tabular-nums ${Math.abs(c.diff) >= 1 ? "text-red-700" : ""}`} dir="ltr">{acc(c.diff)}</td></tr>)}</tbody></table>
      <button type="button" onClick={openAll} className="font-bold underline">مطابقة كل عميل وكل مورد مع دفترة ←</button>
      <p className="opacity-80">الفرق في العملاء أو الموردين يعني مستنداً أو دفعة موجودة في جهة دون الأخرى: قيد يدوي على حساب العميل، أو دفعة غير مربوطة بفاتورة، أو رصيد افتتاحي.</p>
      {r.accounts.compared === 0 ? <p className="opacity-80">لم ترسل دفترة أرصدة الحسابات، فلا يمكن مقارنة كل حساب برصيده هناك.</p>
        : gaps.length === 0 ? <p className="font-bold">أرصدة {r.accounts.compared} حساباً في القيود تساوي أرصدتها في دفترة.</p>
        : <div><p className="mb-1 font-bold">حسابات رصيدها من القيود يختلف عن رصيدها في دفترة ({gaps.length} من {r.accounts.compared}) — القيود المنسوخة ناقصة أو زائدة لهذه الحسابات:</p>
          <table className="w-full text-[12px]"><thead><tr className="text-[11px] opacity-70"><th className="p-1 text-right">الحساب</th><th className="p-1 text-left">من القيود</th><th className="p-1 text-left">في دفترة</th><th className="p-1 text-left">الفرق</th></tr></thead>
            <tbody>{gaps.slice(0, 30).map(g => <tr key={g.id} className="border-t border-current/10"><td className="p-1">{g.code} · {g.name}</td>
              <td className="p-1 text-left tabular-nums" dir="ltr">{acc(g.journal)}</td><td className="p-1 text-left tabular-nums" dir="ltr">{acc(g.daftra)}</td><td className="p-1 text-left font-bold tabular-nums text-red-700" dir="ltr">{acc(g.diff)}</td></tr>)}</tbody></table></div>}
    </div>}
  </div>;
}

function StatementTable({ head, rows }: { head: Head[]; rows: Row[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[340px] text-[12.5px] sm:text-sm">
    <thead><tr className="border-b-2 border-[var(--navy)] text-[11px] text-[var(--muted)]"><th className="p-2 text-right align-bottom font-bold">البيان</th>{head.map(h => <th key={h.k} className="w-24 p-2 text-left align-bottom font-bold sm:w-36">
      <span className="block font-normal">{h.top}</span><span className="block whitespace-nowrap" dir="ltr">{h.date}</span>{h.date2 && <span className="block whitespace-nowrap" dir="ltr">→ {h.date2}</span>}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => {
      const k = `${i}:${r.label}`, can = !!r.details?.[0]?.length;
      if (r.kind === "head") return <tr key={k}><td colSpan={head.length + 1} className="pb-1 pt-4 text-[13px] font-bold text-[var(--navy)]">{r.label}</td></tr>;
      const cls = r.kind === "grand" ? "border-y-2 border-[var(--navy)] bg-[var(--sky-light)] font-bold text-[var(--navy)]" : r.kind === "total" ? "border-t border-[var(--border-strong)] font-bold" : "border-b border-[var(--border)]";
      return <Fragment key={k}>
        <tr onClick={can ? () => setOpen(open === k ? null : k) : undefined} className={`${cls} ${can ? "cursor-pointer hover:bg-[var(--sky-light)]/60" : ""}`}>
          <td className={`p-2 ${r.kind === "sub" ? "pr-3 text-[var(--ink-soft)] sm:pr-5" : ""}`}>{can && <span className="ml-1 inline-block w-3 text-[10px] text-[var(--muted)]">{open === k ? "▾" : "◂"}</span>}{r.label}{r.hint && <Hint text={r.hint} />}{r.note && <span className="mr-2 inline-block text-[11px] font-normal text-[var(--muted)]">{r.note}</span>}</td>
          {r.values.map((v, j) => <td key={j} className={`whitespace-nowrap p-2 text-left tabular-nums ${v !== null && v < 0 ? "text-red-700" : ""}`} dir="ltr">{acc(v)}</td>)}
        </tr>
        {open === k && r.details?.[0]?.map(a => <tr key={`${k}-${a.id}-${a.code}`} className="bg-[var(--bg)] text-[12px]">
          <td className="p-1.5 pr-6 text-[var(--ink-soft)] sm:pr-9"><span className="ml-2 text-[var(--muted)]" dir="ltr">{a.code}</span>{a.name}</td>
          <td className="whitespace-nowrap p-1.5 text-left tabular-nums" dir="ltr">{acc(a.amount * (r.sign || 1))}</td>{head.slice(1).map(h => <td key={h.k} />)}
        </tr>)}
      </Fragment>;
    })}</tbody></table></div>;
}

function Income({ d }: { d: Data }) {
  const c = d.income, p = d.income_prior, L = (k: LineKey) => [c.lines[k], p.lines[k]];
  const line = (k: LineKey, sign: 1 | -1, kind: Row["kind"] = "sub"): Row => ({ label: d.lines[k].label, values: L(k).map(x => x.amount * sign), details: L(k).map(x => x.accounts), sign, kind });
  const m = (x: number | null) => x === null ? "" : `هامش ${x.toFixed(1)}%`;
  const rows: Row[] = [
    line("revenue", 1), line("sales_returns", 1),
    { label: "صافي المبيعات", values: [c.net_revenue, p.net_revenue], kind: "total" },
    line("cogs", -1),
    { label: "مجمل الربح", values: [c.gross, p.gross], kind: "total", note: m(c.gross_margin) },
    line("selling", -1), line("admin", -1), line("depreciation", -1),
    { label: "الربح التشغيلي", values: [c.operating, p.operating], kind: "total", note: m(c.operating_margin) },
    line("other_income", 1), line("other_expense", -1), line("finance_cost", -1),
    { label: "صافي الربح قبل الزكاة", values: [c.before_zakat, p.before_zakat], kind: "total" },
    line("zakat", -1),
    { label: "صافي الربح", values: [c.net, p.net], kind: "grand", note: m(c.net_margin) },
  ];
  return <StatementTable head={[per(d.period.from, d.period.to), per(d.prior.from, d.prior.to)]} rows={rows} />;
}

function Balance({ d }: { d: Data }) {
  const B = [d.balance, d.balance_open];
  const line = (k: LineKey): Row => ({ label: d.lines[k].label, values: B.map(b => k === "vat" ? (b.vat_asset ? 0 : b.lines.vat.amount) : b.lines[k].amount), details: B.map(b => b.lines[k].accounts), kind: "sub" });
  const rows: Row[] = [
    { label: "الأصول", values: [], kind: "head" },
    line("cash"), line("receivables"), line("ar_provision"), line("inventory"), line("other_current_assets"),
    { label: "ضريبة قيمة مضافة مستردة", values: B.map(b => b.vat_asset), details: B.map(b => b.vat_asset ? b.lines.vat.accounts : null), sign: -1, kind: "sub" },
    line("fixed_assets"), line("accumulated_depreciation"),
    { label: "إجمالي الأصول", values: B.map(b => b.assets), kind: "grand" },
    { label: "الالتزامات", values: [], kind: "head" },
    line("payables"), line("vat"), line("other_current_liabilities"), line("eosb"),
    { label: "إجمالي الالتزامات", values: B.map(b => b.liabilities), kind: "total" },
    { label: "حقوق الملكية", values: [], kind: "head" },
    line("capital"), line("partner"), line("retained"), line("opening_balances"), line("equity_other"),
    { label: "صافي ربح السنة المالية الحالية", values: B.map(b => b.current_profit), kind: "sub", hint: "صافي الإيرادات والمصروفات من بداية السنة المالية حتى تاريخ القائمة — لم يُرحَّل بعد إلى الأرباح المرحّلة." },
    { label: "إجمالي حقوق الملكية", values: B.map(b => b.equity), kind: "total" },
    { label: "إجمالي الالتزامات وحقوق الملكية", values: B.map(b => r2(b.liabilities + b.equity)), kind: "grand" },
  ];
  return <StatementTable head={[at(d.balance.as_of), at(d.balance_open.as_of)]} rows={rows} />;
}

function Cash({ d }: { d: Data }) {
  const f = d.cash_flow;
  const ch = (k: LineKey, label: string): Row => ({ label, values: [f.lines[k].amount], details: [f.lines[k].accounts], kind: "sub" });
  const rows: Row[] = [
    { label: "الأنشطة التشغيلية", values: [], kind: "head" },
    { label: "صافي الربح للفترة", values: [f.net_profit], kind: "sub" },
    ch("accumulated_depreciation", "إضافة: الإهلاك (مصروف غير نقدي)"), ch("ar_provision", "إضافة: مخصص الديون المشكوك فيها"), ch("eosb", "إضافة: مخصص نهاية الخدمة"),
    ch("receivables", "(الزيادة) النقص في العملاء"), ch("inventory", "(الزيادة) النقص في المخزون"), ch("other_current_assets", "(الزيادة) النقص في العُهد والأرصدة المدينة"),
    ch("payables", "الزيادة (النقص) في الموردين"), ch("vat", "الزيادة (النقص) في ضريبة القيمة المضافة"), ch("other_current_liabilities", "الزيادة (النقص) في المستحقات والأرصدة الدائنة"),
    ...(f.unclassified ? [{ label: "حسابات غير مصنّفة", values: [f.unclassified], kind: "sub" as const }] : []),
    { label: "صافي النقدية من الأنشطة التشغيلية", values: [f.operating], kind: "total" },
    { label: "الأنشطة الاستثمارية", values: [], kind: "head" },
    ch("fixed_assets", "شراء (بيع) أصول ثابتة"),
    { label: "صافي النقدية من الأنشطة الاستثمارية", values: [f.investing], kind: "total" },
    { label: "الأنشطة التمويلية", values: [], kind: "head" },
    ch("capital", "رأس المال"), ch("partner", "جاري الشريك (مسحوبات / إيداعات)"), ch("retained", "توزيعات وتسويات الأرباح المرحّلة"), ch("opening_balances", "حساب الأرصدة الافتتاحية"), ch("equity_other", "حقوق ملكية أخرى"),
    { label: "صافي النقدية من الأنشطة التمويلية", values: [f.financing], kind: "total" },
    { label: "صافي التغير في النقدية", values: [f.net], kind: "grand" },
    { label: "النقدية أول الفترة", values: [f.opening], kind: "sub" },
    { label: "النقدية آخر الفترة", values: [f.closing], kind: "grand" },
  ];
  return <div className="space-y-3">
    <StatementTable head={[per(d.period.from, d.period.to)]} rows={rows} />
    <div className="grid gap-2 sm:grid-cols-2">{f.cash_accounts.map(a => <div key={a.id} className="rounded-xl bg-[var(--bg)] p-3 text-xs">
      <b className="block text-[var(--navy)]">{a.name} <span className="font-normal text-[var(--muted)]" dir="ltr">{a.code}</span></b>
      <span className="text-[var(--muted)]">أول الفترة</span> <b dir="ltr">{acc(a.opening)}</b> · <span className="text-[var(--muted)]">آخر الفترة</span> <b dir="ltr">{acc(a.closing)}</b></div>)}</div>
  </div>;
}

const SECTION_LABEL = { asset: "أصول", liability: "التزامات", equity: "حقوق ملكية", income: "إيرادات", expense: "مصروفات" } as const;
function TrialBalance({ d, reload }: { d: Data; reload: () => void }) {
  const toast = useToast(); const [busy, setBusy] = useState<number | null>(null);
  const keys = Object.keys(d.lines) as LineKey[];
  async function setLine(id: number, line: string) {
    setBusy(id);
    const r = await sendJson("/api/admin/finance/statements", { account_id: id, line: line || null });
    const j = await r.json().catch(() => null); setBusy(null);
    if (!r.ok) toast(j?.error || "تعذر الحفظ", "error"); else { toast("تم تغيير بند الحساب", "success"); reload(); }
  }
  const t = d.trial_balance.totals;
  return <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[860px] text-[12.5px]">
    <thead className="bg-[var(--bg)] text-[11px] text-[var(--muted)]"><tr>
      <th className="p-2 text-right">الكود</th><th className="p-2 text-right">الحساب</th><th className="p-2 text-right">البند في القوائم<Hint text="يُصنَّف كل حساب ضمن بند واحد في القوائم حسب رمزه في دليل الحسابات. إذا كان البند غير مناسب فغيّره من هنا — يُحفظ التغيير ويُطبَّق على جميع القوائم." /></th>
      <th className="p-2 text-left">رصيد أول المدة</th><th className="p-2 text-left">مدين</th><th className="p-2 text-left">دائن</th><th className="p-2 text-left">رصيد آخر المدة</th></tr></thead>
    <tbody className="divide-y divide-[var(--border)]">{d.trial_balance.rows.map(r => <tr key={r.id} className={!r.line ? "bg-red-50" : ""}>
      <td className="p-2 text-[var(--muted)]" dir="ltr">{r.code || "—"}</td><td className="p-2 font-semibold" dir="auto">{r.name}</td>
      <td className="p-2"><select value={r.mapped ? r.line || "" : ""} disabled={busy === r.id} onChange={e => void setLine(r.id, e.target.value)}
        className={`max-w-52 rounded-lg border px-2 py-1 text-[12px] ${r.mapped ? "border-[var(--sky-border)] bg-[var(--sky-light)] font-bold" : "border-[var(--border)]"} ${!r.line ? "border-red-300" : ""}`}>
        <option value="">{r.mapped ? "إعادة إلى التلقائي" : r.line ? `${d.lines[r.line].label} (تلقائي)` : "— اختر بنداً —"}</option>
        {(["asset", "liability", "equity", "income", "expense"] as const).map(s => <optgroup key={s} label={SECTION_LABEL[s]}>{keys.filter(k => d.lines[k].section === s).map(k => <option key={k} value={k}>{d.lines[k].label}</option>)}</optgroup>)}
      </select></td>
      {[r.opening, r.debit, r.credit, r.closing].map((v, i) => <td key={i} className="p-2 text-left tabular-nums" dir="ltr">{acc(v, 2)}</td>)}
    </tr>)}</tbody>
    <tfoot><tr className="border-t-2 border-[var(--navy)] font-bold"><td className="p-2" colSpan={3}>الإجمالي{Math.abs(t.debit - t.credit) < 0.05 ? <span className="mr-2 text-[11px] font-bold text-emerald-700">✓ متزن</span> : <span className="mr-2 text-[11px] font-bold text-red-700">✗ غير متزن</span>}</td>
      {[t.opening, t.debit, t.credit, t.closing].map((v, i) => <td key={i} className="p-2 text-left tabular-nums" dir="ltr">{acc(v, 2)}</td>)}</tr></tfoot>
  </table>
  <p className="mt-2 text-[11px] text-[var(--muted)]">الأرصدة بالموجب مدينة وبين قوسين دائنة.</p></div>;
}

export function StatementsTab({ range }: { range: [string, string] }) {
  const toast = useToast();
  const [view, setView] = useState<View>("income");
  const [d, setD] = useState<Data | null>(null); const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    const j = await fetch(`/api/admin/finance/statements?from=${range[0]}&to=${range[1]}`, { cache: "no-store" }).then(r => r.json()).catch(() => null);
    setLoading(false);
    if (j?.income) setD(j); else toast(j?.error || "تعذر تحميل القوائم المالية", "error");
  }, [range, toast]);
  useEffect(() => { void load(); }, [load]);
  async function setFy(m: number) {
    const r = await sendJson("/api/admin/finance/statements", { fiscal_year_start: m });
    if (!r.ok) toast("تعذر الحفظ", "error"); else { toast("تم حفظ بداية السنة المالية", "success"); void load(); }
  }
  if (!d) return <div className="h-64 animate-pulse rounded-2xl bg-[var(--card)]" />;
  if (!d.journal_lines) return <Card><p className="text-sm text-[var(--muted)]">لا توجد قيود يومية من دفترة بعد. اضغط «حدّث من دفترة» وانتظر اكتمال المزامنة.</p></Card>;
  const title = VIEWS.find(v => v[0] === view)![1];
  return <div className={`space-y-3 transition-opacity ${loading ? "opacity-50" : ""}`}>
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <div className="flex flex-wrap gap-1 rounded-[10px] bg-[var(--bg)] p-[3px] ring-1 ring-[var(--border)]">{VIEWS.map(([v, l]) => <button key={v} type="button" onClick={() => setView(v)} className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${view === v ? "bg-[var(--card)] text-[var(--navy)] shadow-sm" : "text-[var(--muted)] hover:text-[var(--navy)]"}`}>{l}</button>)}</div>
      <label className="flex items-center gap-1.5 text-xs text-[var(--muted)]">السنة المالية تبدأ
        <select value={d.fiscal_year_start} onChange={e => void setFy(Number(e.target.value))} className="rounded-lg border border-[var(--border)] px-2 py-1 text-xs">{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
      <button type="button" onClick={() => window.print()} className="mr-auto inline-flex items-center gap-1.5 rounded-xl bg-[var(--bg)] px-3 py-1.5 text-xs font-bold text-[var(--navy)] ring-1 ring-[var(--border)]"><Icon name="file" size={14} />طباعة</button>
    </div>
    {d.checks.length > 0 && <div className="space-y-1.5 print:hidden">{d.checks.map((c, i) => <div key={i} className={`rounded-xl p-3 text-xs font-bold ring-1 ${c.level === "danger" ? "bg-red-50 text-red-800 ring-red-200" : c.level === "warn" ? "bg-amber-50 text-amber-900 ring-amber-200" : "bg-sky-50 text-sky-900 ring-sky-200"}`}>{c.text}</div>)}</div>}
    {d.recon && view !== "match" && <Recon r={d.recon} open={() => setView("match")} />}
    <MonthClose />
    <Card title={title} hint="من قيود اليومية في دفترة (دفتر الأستاذ) — وهي الأرقام نفسها التي يستخرجها المحاسب من دفترة. اضغط على أي بند لعرض الحسابات المندرجة تحته." right={<span className="text-[11px] text-[var(--muted)]">{d.journal_lines.toLocaleString("en-US")} سطر قيد · ر.س</span>}>
      {view === "income" && <Income d={d} />}
      {view === "balance" && <Balance d={d} />}
      {view === "cash" && <Cash d={d} />}
      {view === "tb" && <TrialBalance d={d} reload={() => void load()} />}
      {view === "bank" && <BankRec range={range} />}
      {view === "match" && <DaftraMatch />}
      {view === "reg" && <Registers range={range} />}
    </Card>
    <p className="text-[11px] leading-5 text-[var(--muted)]">قوائم إدارية من دفاتر دفترة. القوائم المعتمدة رسمياً (للبنك أو هيئة الزكاة) يجب أن يراجعها ويوقّعها محاسب قانوني مرخّص.</p>
  </div>;
}

/* ─── month close: keep a month's figures and report any later change in Daftra ─── */
type Closed = { month: string; closed_at: string; closed_by: string; changes: Array<{ field: string; label: string; kept: number; now: number; diff: number }> };
function MonthClose() {
  const toast = useToast();
  const [rows, setRows] = useState<Closed[] | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const j = await fetch("/api/admin/finance/close", { cache: "no-store" }).then(r => r.json()).catch(() => null);
    if (j?.months) setRows(j.months);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const last = prevMonth(new Date().toISOString().slice(0, 7));
  const next = rows && !rows.some(r => r.month === last) ? last : null;
  async function act(month: string, method: "POST" | "DELETE") {
    if (method === "DELETE" && !confirm(`إعادة فتح ${monthLabel(month)}؟`)) return;
    setBusy(true); const r = await sendJson("/api/admin/finance/close", { month }, method); setBusy(false);
    const j = await r.json().catch(() => null);
    if (!r.ok) toast(j?.error || "تعذر الحفظ", "error"); else { toast(method === "POST" ? `أُقفل ${monthLabel(month)}` : `أُعيد فتح ${monthLabel(month)}`, "success"); void load(); }
  }
  if (!rows) return null;
  const moved = rows.filter(r => r.changes.length);
  return <div className="print:hidden">
    {moved.map(r => <div key={r.month} className="mb-2 rounded-xl bg-red-50 p-3 text-xs leading-6 text-red-900 ring-1 ring-red-200">
      <b>تغيّرت أرقام {monthLabel(r.month)} بعد إقفاله</b> — عُدِّل في دفترة مستند أو قيد بتاريخ ذلك الشهر:
      {r.changes.map(c => <span key={c.field} className="mr-2 inline-block">{c.label}: {acc(c.kept)} ← {acc(c.now)} ({c.diff > 0 ? "+" : ""}{acc(c.diff)})</span>)}
      <span className="mr-2 inline-flex gap-2"><button type="button" disabled={busy} onClick={() => void act(r.month, "POST")} className="font-bold underline">اعتماد الأرقام الجديدة</button></span>
    </div>)}
    <details className="group rounded-2xl border border-[var(--border)] bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-3 text-sm font-bold text-[var(--navy)]">إقفال الأشهر
        <span className="text-xs font-bold text-[var(--muted)]">{rows.length ? `آخر شهر مقفل ${monthLabel(rows[0].month)}` : "لا يوجد شهر مقفل"}{next ? ` · ${monthLabel(next)} جاهز للإقفال` : ""}</span></summary>
      <div className="space-y-2 px-3 pb-3 text-xs">
        <p className="leading-5 text-[var(--muted)]">إقفال الشهر يحفظ أرقامه كما هي الآن (الدفاتر والفواتير والضريبة). دفترة لا تمنع التعديل على شهر مضى، فإذا تغيّر أيّ منها بعد الإقفال يظهر تنبيه هنا حتى تعتمده أو تراجعه مع المحاسب.</p>
        {next && <button type="button" disabled={busy} onClick={() => void act(next, "POST")} className="rounded-xl bg-[var(--navy)] px-3 py-1.5 font-bold text-white disabled:opacity-50">إقفال {monthLabel(next)}</button>}
        {rows.length > 0 && <div className="divide-y divide-[var(--border)]">{rows.map(r => <div key={r.month} className="flex items-center justify-between gap-2 py-1.5">
          <span><b>{monthLabel(r.month)}</b> <span className="text-[var(--muted)]">أُقفل {r.closed_at.slice(0, 10)}{r.closed_by ? ` · ${r.closed_by}` : ""}</span>
            {r.changes.length > 0 && <span className="mr-2 font-bold text-red-700">تغيّر بعد الإقفال</span>}</span>
          <button type="button" disabled={busy} onClick={() => void act(r.month, "DELETE")} className="font-bold text-[var(--navy)] hover:underline">إعادة فتح</button>
        </div>)}</div>}
      </div>
    </details>
  </div>;
}
