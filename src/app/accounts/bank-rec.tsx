"use client";
import { sendJson } from "@/lib/send-json";
import { LoadFailed, useLoad } from "@/components/useLoad";
import { useEffect, useRef, useState } from "react";
import { parseStatement, type BankMatch, type StRow } from "@/lib/bank-rec";
import { bankClosing } from "@/lib/input-payloads";

type Acc = { id: number; code: string; name: string; balance: number };
type Res = BankMatch & { book_balance: number; adjusted: number; closing: number | null; diff: number | null; days?: number; warnings?: string[]; outside?: { n: number; total: number } };
const n = (x: number) => x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function List({ title, xs, hint }: { title: string; xs: Array<{ date: string; description: string; amount: number }>; hint: string }) {
  return <div>
    <h4 className="mb-1 text-[13px] font-bold text-[var(--navy)]">{title} <span className="text-[11px] font-normal text-[var(--muted)]">({xs.length}) — {hint}</span></h4>
    {xs.length === 0 ? <p className="text-[12px] text-emerald-700">لا شيء ✓</p> : <table className="w-full text-[12px]"><tbody>{xs.map((x, i) => <tr key={i} className="border-b border-[var(--border)]">
      <td className="w-24 p-1.5 text-[var(--muted)]" dir="ltr">{x.date}</td><td className="p-1.5">{x.description || "—"}</td>
      <td className={`w-28 p-1.5 text-left tabular-nums ${x.amount < 0 ? "text-red-700" : ""}`} dir="ltr">{n(x.amount)}</td></tr>)}</tbody></table>}
  </div>;
}

/** Bank reconciliation: the bank's CSV statement against the bank account's journal movements for the period. Nothing is saved. */
export function BankRec({ range }: { range: [string, string] }) {
  const { d: got, err: failed, load } = useLoad<{ accounts?: Acc[] }>(`/api/admin/finance/bank-rec?to=${range[1]}`), accs = got ? got.accounts || [] : null; const [acc, setAcc] = useState("");
  const [rows, setRows] = useState<StRow[]>([]); const [note, setNote] = useState(""); const [closing, setClosing] = useState("");
  const [res, setRes] = useState<Res | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  // any change to the period, file, account or closing balance drops the result shown and any answer still on its way
  const seq = useRef(0);
  const stale = () => { seq.current++; setRes(null); };
  useEffect(() => { seq.current++; setRes(null); }, [range]);
  useEffect(() => { if (got?.accounts?.length === 1) setAcc(String(got.accounts[0].id)); }, [got]);
  async function readFile(f: File | undefined) {
    if (!f) return;
    stale(); const p = parseStatement(await f.text());
    if (p.error) { setRows([]); setNote(p.error); return; }
    setRows(p.rows); setNote(`قُرئ ${p.rows.length} سطراً${p.skipped ? ` · تُجوهل ${p.skipped} سطراً بلا تاريخ أو مبلغ` : ""}`);
  }
  async function run() {
    if (busy) return;
    const cl = bankClosing(closing);
    if (!cl.ok) { setErr(cl.error); return; }   // nothing is sent
    const mine = ++seq.current; setBusy(true); setErr("");
    try {
      const r = await sendJson("/api/admin/finance/bank-rec", { account_id: Number(acc), from: range[0], to: range[1], rows, closing: cl.body }, "POST");
      const j = await r.json().catch(() => null);
      if (mine !== seq.current) return;   // the inputs changed while it ran: this answer is for the old ones
      if (!r.ok) setErr(j?.error || "تعذرت المطابقة."); else setRes(j);
    } catch { if (mine === seq.current) setErr("تعذر الاتصال بالخادم؛ أعد المحاولة."); }
    finally { setBusy(false); }
  }
  if (failed) return <LoadFailed error={failed} retry={() => void load()} />;
  return <div className="space-y-4">
    <p className="text-[12px] leading-6 text-[var(--muted)]">صدّر كشف الحساب من البنك بصيغة CSV للفترة نفسها ({range[0]} → {range[1]})، ثم اختر حساب البنك في دفترة. تُطابَق كل حركة في الكشف مع قيد بالمبلغ نفسه خلال ٥ أيام، ويظهر ما بقي في كل جانب. لا يُحفظ شيء.</p>
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-xs text-[var(--muted)]">حساب البنك في دفترة<br />
        <select value={acc} onChange={e => { setAcc(e.target.value); stale(); }} className="mt-1 rounded-lg border border-[var(--border)] px-2 py-1.5 text-sm">
          <option value="">— اختر —</option>{accs?.map(a => <option key={a.id} value={a.id}>{a.code} {a.name} ({n(a.balance)})</option>)}</select></label>
      <label className="text-xs text-[var(--muted)]">كشف البنك (CSV)<br /><input type="file" accept=".csv,.txt,text/csv" onChange={e => void readFile(e.target.files?.[0])} className="mt-1 text-xs" /></label>
      <label className="text-xs text-[var(--muted)]">الرصيد الختامي حسب الكشف<br /><input value={closing} onChange={e => { setClosing(e.target.value); setErr(""); stale(); }} aria-invalid={!!err} inputMode="decimal" dir="ltr" className="mt-1 w-36 rounded-lg border border-[var(--border)] px-2 py-1.5 text-sm" /></label>
      <button type="button" disabled={!acc || !rows.length || busy} onClick={() => void run()} className="rounded-xl bg-[var(--navy)] px-4 py-2 text-xs font-bold text-white disabled:opacity-40">{busy ? "جارٍ المطابقة…" : "طابِق"}</button>
    </div>
    <p role="alert" aria-live="assertive" className={err ? "rounded-xl bg-red-50 px-3 py-2 text-[12.5px] text-red-800" : "sr-only"}>{err}</p>
    {note && <p className="text-[12px] text-[var(--ink-soft)]">{note}</p>}
    {accs && accs.length === 0 && <p className="text-[12px] text-amber-800">لا يوجد حساب في بند «النقدية وما في حكمها» في ميزان المراجعة. اربط حساب البنك بهذا البند من تبويب ميزان المراجعة.</p>}
    {res && <>
      {res.warnings?.map((w, i) => <p key={i} role="alert" className="rounded-xl bg-amber-50 p-2.5 text-[12px] text-amber-900">{w}</p>)}
      <table className="w-full max-w-lg text-[13px]"><tbody>
        <tr className="border-b border-[var(--border)]"><td className="p-1.5">رصيد الحساب في الدفاتر في {range[1]}</td><td className="p-1.5 text-left tabular-nums" dir="ltr">{n(res.book_balance)}</td></tr>
        <tr className="border-b border-[var(--border)]"><td className="p-1.5">+ في البنك وليس في الدفاتر</td><td className="p-1.5 text-left tabular-nums" dir="ltr">{n(res.totals.only_bank)}</td></tr>
        <tr className="border-b border-[var(--border)]"><td className="p-1.5">− في الدفاتر ولم يظهر في البنك</td><td className="p-1.5 text-left tabular-nums" dir="ltr">{n(-res.totals.only_books)}</td></tr>
        <tr className="border-t-2 border-[var(--navy)] font-bold"><td className="p-1.5">الرصيد المعدَّل (يجب أن يساوي رصيد البنك)</td><td className="p-1.5 text-left tabular-nums" dir="ltr">{n(res.adjusted)}</td></tr>
        {res.closing !== null && <tr className={`font-bold ${Math.abs(res.diff || 0) < 0.05 ? "text-emerald-700" : "text-red-700"}`}><td className="p-1.5">{Math.abs(res.diff || 0) < 0.05 ? "✓ مطابق لرصيد الكشف" : "فرق غير مفسَّر عن رصيد الكشف"}</td><td className="p-1.5 text-left tabular-nums" dir="ltr">{n(res.diff || 0)}</td></tr>}
      </tbody></table>
      <p className="text-[12px] text-[var(--muted)]">طوبقت {res.matched.length} حركة من {res.matched.length + res.only_bank.length} (بالمبلغ نفسه وفرق {res.days ?? 5} أيام كحد أقصى؛ أكبر عدد من المطابقات ثم أقل فرق أيام).</p>
      <List title="في البنك وليس في الدفاتر" xs={res.only_bank} hint="رسوم بنكية أو تحويلات لم تُقيَّد بعد — تُسجَّل في دفترة" />
      <List title="في الدفاتر ولم يظهر في البنك" xs={res.only_books} hint="شيكات لم تُصرف أو إيداعات في الطريق، أو قيد خاطئ" />
    </>}
  </div>;
}
