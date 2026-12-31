"use client";
import { Fragment, useCallback, useEffect, useState } from "react";
import { sendJson } from "@/lib/send-json";
import { useToast } from "@/components/Toast";
import { CODES, DAY_CODES, kindOf, type LineKind, type Totals } from "@/lib/payroll";
import { MONTHS_AR, nextMonth, prevMonth } from "@/lib/fmt";

type Line = { id: number; kind: LineKind; code: string; label: string; amount: number; days: number | null; source: "manual" | "crm" };
type Slip = { staff_id: number; name: string; job: string; salary: number; basic: number | null; housing: number; paid_days: number; lines: Line[]; totals: Totals };
type Staff = { id: number; name: string; job: string; salary: number; basic: number | null; housing: number; hired: string; left_on: string | null; crm_rep_id: string | null };
type View = {
  month: string; status: "none" | "draft" | "approved"; approved_at: string | null; pulled_at: string | null; pull_note: string; crm: boolean;
  staff: Staff[]; slips: Slip[]; missing: Array<{ id: number; name: string }>;
  totals: { wage: number; earnings: number; deductions: number; net_salary: number; reimbursements: number; transfer: number };
  pull?: { reps: Array<{ rep_id: string; name: string }> };
};

const m2 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const thisMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date()).slice(0, 7);
const label = (m: string) => `${MONTHS_AR[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const inp = "rounded-lg border border-[var(--border)] bg-white px-2.5 py-2 text-[13px]";
const btn = "rounded-full px-4 py-2 text-[13px] font-bold disabled:opacity-50";
const KIND_AR: Record<LineKind, string> = { earning: "استحقاق مع الراتب", reimbursement: "مبلغ مسترد (ليس راتبًا)", deduction: "خصم" };
const EMPTY = { id: 0, name: "", job: "", salary: "", basic: "", housing: "", hired: "", left_on: "", crm_rep_id: "" };

/** Salary slips: one month at a time. Open it, add what the month brought, copy leave and expenses from «الميدان», approve, print. */
export function PayrollTab() {
  const toast = useToast();
  const [month, setMonth] = useState(thisMonth);
  const [v, setV] = useState<View | null>(null);
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [add, setAdd] = useState({ code: "bonus", amount: "", days: "", label: "" });
  const [staffOpen, setStaffOpen] = useState(false);
  const [f, setF] = useState(EMPTY);
  const [reps, setReps] = useState<Array<{ rep_id: string; name: string }>>([]);

  const load = useCallback(async () => {
    const j = await fetch(`/api/admin/finance/payroll?month=${month}`, { cache: "no-store" }).then(r => r.json()).catch(() => null);
    if (j?.month) setV(j); else toast(j?.error || "تعذر التحميل", "error");
  }, [month, toast]);
  useEffect(() => { setV(null); setOpen(null); void load(); }, [load]);

  async function act(action: string, body: Record<string, unknown> = {}, done?: string): Promise<boolean> {
    setBusy(action);
    const r = await sendJson("/api/admin/finance/payroll", { action, month, ...body }, "PUT"); const j = await r.json().catch(() => null);
    setBusy("");
    // approval may ask first (the slips could be missing something), and may have copied new lines without approving
    if (action === "approve" && j?.confirm && confirm(`${j.error}\n\nهل تعتمد الشهر رغم ذلك؟`)) return act(action, { ...body, force: true }, done);
    if (action === "approve" && !r.ok) await load();
    if (!r.ok || !j?.month) { toast(j?.error || "تعذر الحفظ", "error"); return false; }
    setV(j); if (j.pull?.reps) setReps(j.pull.reps); if (done) toast(done, "success");
    return true;
  }
  const saveStaff = async () => {
    if (await act("staff", { ...f, id: f.id || undefined, salary: Number(f.salary), basic: f.basic === "" ? null : Number(f.basic), housing: Number(f.housing || 0) }, "حُفظ الموظف")) setF(EMPTY);
  };

  if (!v) return <div className="h-48 animate-pulse rounded-2xl bg-[var(--card)]" />;
  const draft = v.status === "draft", t = v.totals, kind = kindOf(add.code) ?? "earning", byDays = DAY_CODES.includes(add.code);
  const th = "p-2 text-right text-[11.5px] font-bold text-[var(--muted)] whitespace-nowrap", td = "p-2 tabular-nums whitespace-nowrap";
  const warn = v.slips.filter(s => s.totals.over_half && !s.totals.negative).map(s => s.name), neg = v.slips.filter(s => s.totals.negative).map(s => s.name);

  return <div className="space-y-4 text-[13px]">
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] bg-white p-3">
      <button type="button" aria-label="الشهر السابق" onClick={() => setMonth(prevMonth(month))} className="h-9 w-9 rounded-full border border-[var(--border)] text-lg">›</button>
      <input type="month" aria-label="الشهر" value={month} onChange={e => /^20\d\d-\d\d$/.test(e.target.value) && setMonth(e.target.value)} className={inp} />
      <button type="button" aria-label="الشهر التالي" onClick={() => setMonth(nextMonth(month))} className="h-9 w-9 rounded-full border border-[var(--border)] text-lg">‹</button>
      <b className="text-[15px] text-[var(--navy)]">رواتب {label(month)}</b>
      <span className={`rounded-full px-2.5 py-1 text-[11.5px] font-bold ${v.status === "approved" ? "bg-emerald-50 text-emerald-800" : draft ? "bg-amber-50 text-amber-900" : "bg-[var(--bg)] text-[var(--muted)]"}`}>
        {v.status === "approved" ? "معتمد" : draft ? "مسودة" : "لم يُفتح"}</span>
      <span className="grow" />
      {v.status === "none" && <button type="button" disabled={!!busy || !v.staff.length} onClick={() => void act("open", {}, "فُتح الشهر")} className={`${btn} bg-[var(--navy)] text-white`}>افتح الشهر</button>}
      {draft && <>
        <button type="button" disabled={!!busy} onClick={() => void act("open", {}, "حُدّثت القسائم من سجل الموظفين")} className={`${btn} border border-[var(--border-strong)]`} title="يضيف من عُيّن ويأخذ الراتب الحالي">حدّث من سجل الموظفين</button>
        <button type="button" disabled={!!busy || !v.crm} onClick={() => void act("pull", {}, "سُحبت الإجازات والمصروفات من «الميدان»")} className={`${btn} border border-[var(--border-strong)]`} title={v.crm ? "" : "الربط مع «الميدان» غير مُعد على الخادم"}>
          {busy === "pull" ? "جارٍ السحب…" : "اسحب من «الميدان»"}</button>
        <button type="button" disabled={!!busy || !v.slips.length} onClick={() => { if (confirm(`اعتماد رواتب ${label(month)}؟ بعد الاعتماد لا تُعدَّل القسائم.`)) void act("approve", {}, "اعتُمد الشهر"); }} className={`${btn} bg-[var(--navy)] text-white`}>اعتمد الشهر</button>
      </>}
      {v.status === "approved" && <button type="button" disabled={!!busy} onClick={() => { if (confirm("إلغاء الاعتماد يعيد الشهر مسودة. هل تم التحويل فعلًا؟ إن تم فلا تلغِ.")) void act("reopen", {}, "أُلغي الاعتماد"); }} className={`${btn} border border-[var(--border-strong)]`}>إلغاء الاعتماد</button>}
      {v.slips.length > 0 && <>
        <a href={`/report/payslip?month=${month}`} target="_blank" rel="noreferrer" className={`${btn} border border-[var(--border-strong)]`}>اطبع كل القسائم</a>
        <a href={`/api/admin/finance/payroll/export?month=${month}`} className={`${btn} border border-[var(--border-strong)]`}>كشف الرواتب Excel</a>
      </>}
    </div>

    {v.status === "none" && <p className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-white p-5 text-[14px] leading-7">
      {v.staff.length ? <>لم تُفتح رواتب {label(month)} بعد. «افتح الشهر» ينشئ قسيمة لكل موظف براتبه المسجل اليوم، ثم تضيف ما جدّ في الشهر.</> : <>سجّل الموظفين ورواتبهم أولًا من «سجل الموظفين» في الأسفل، ثم افتح الشهر.</>}</p>}

    {v.slips.length > 0 && <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
      {([["الرواتب", t.wage], ["استحقاقات إضافية", t.earnings], ["الخصومات", t.deductions], ["صافي الرواتب", t.net_salary], ["مبالغ مستردة", t.reimbursements]] as const).map(([l, n]) =>
        <div key={l} className="rounded-2xl border border-[var(--border)] bg-white p-3"><div className="text-[11.5px] font-semibold text-[var(--muted)]">{l}</div><div className="mt-1 text-[17px] font-bold tabular-nums text-[var(--navy)]" dir="ltr">{m2(n)}</div></div>)}
      <div className="col-span-2 rounded-2xl bg-[var(--navy)] p-3 text-white lg:col-span-5"><span className="text-[12.5px] opacity-80">إجمالي ما يُحوَّل للموظفين هذا الشهر (صافي الرواتب + المبالغ المستردة)</span>
        <b className="mr-3 text-[19px] tabular-nums" dir="ltr">{m2(t.transfer)}</b> <span className="text-[12px] opacity-80">ر.س</span></div>
    </div>}

    {neg.length > 0 && <p className="rounded-xl bg-red-50 p-3 font-bold text-red-800 ring-1 ring-red-200">الخصومات أكبر من الراتب عند: {neg.join("، ")}. لا يُعتمد الشهر قبل تصحيحها.</p>}
    {warn.length > 0 && <p className="rounded-xl bg-amber-50 p-3 font-bold text-amber-900 ring-1 ring-amber-200">الخصومات تتجاوز نصف أجر الشهر عند: {warn.join("، ")}. نظام العمل يضع سقفًا للخصم؛ راجع الشؤون القانونية قبل الاعتماد.</p>}
    {v.missing.length > 0 && <p className="rounded-xl bg-amber-50 p-3 font-bold text-amber-900 ring-1 ring-amber-200">على رأس العمل هذا الشهر وبلا قسيمة: {v.missing.map(x => x.name).join("، ")}. اضغط «حدّث من سجل الموظفين».</p>}
    {v.pulled_at && <p className="text-[12px] text-[var(--muted)]">آخر سحب من «الميدان»: {new Date(v.pulled_at).toLocaleString("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })} · {v.pull_note}</p>}

    {v.slips.length > 0 && <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-white">
      <table className="w-full min-w-[760px]"><thead><tr className="border-b border-[var(--border)]">
        <th className={th}>الموظف</th><th className={th}>الراتب</th><th className={th}>استحقاقات</th><th className={th}>خصومات</th><th className={th}>صافي الراتب</th><th className={th}>مستردة</th><th className={th}>إجمالي التحويل</th><th className={th} /></tr></thead>
        <tbody>{v.slips.map(s => <Fragment key={s.staff_id}>
          <tr className={`border-b border-[var(--border)] ${open === s.staff_id ? "bg-[var(--bg)]" : ""}`}>
            <td className="p-2"><button type="button" aria-expanded={open === s.staff_id} onClick={() => setOpen(open === s.staff_id ? null : s.staff_id)} className="text-right font-bold text-[var(--navy)] hover:underline">{s.name}</button>
              {s.job && <div className="text-[11px] text-[var(--muted)]">{s.job}</div>}</td>
            <td className={td} dir="ltr">{m2(s.totals.wage)}{s.paid_days < 30 && <div className="text-[11px] text-[var(--muted)]" dir="rtl">عن {s.paid_days} من 30 يومًا</div>}</td><td className={td} dir="ltr">{s.totals.earnings ? m2(s.totals.earnings) : "—"}</td>
            <td className={`${td} ${s.totals.deductions ? "text-red-700" : ""}`} dir="ltr">{s.totals.deductions ? `-${m2(s.totals.deductions)}` : "—"}</td>
            <td className={`${td} font-bold ${s.totals.negative ? "text-red-700" : ""}`} dir="ltr">{m2(s.totals.net_salary)}</td>
            <td className={td} dir="ltr">{s.totals.reimbursements ? m2(s.totals.reimbursements) : "—"}</td><td className={`${td} font-bold text-[var(--navy)]`} dir="ltr">{m2(s.totals.transfer)}</td>
            <td className="p-2 whitespace-nowrap"><a href={`/report/payslip?month=${month}&staff=${s.staff_id}`} target="_blank" rel="noreferrer" className="font-bold text-[var(--sky-deep)] underline">القسيمة</a></td>
          </tr>
          {open === s.staff_id && <tr className="border-b border-[var(--border)] bg-[var(--bg)]"><td colSpan={8} className="p-3">
            {s.lines.length === 0 ? <p className="text-[var(--muted)]">لا بنود غير الراتب.</p> : <ul className="space-y-1.5">{s.lines.map(l => <li key={l.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-white px-3 py-2">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${l.kind === "deduction" ? "bg-red-50 text-red-800" : l.kind === "earning" ? "bg-emerald-50 text-emerald-800" : "bg-sky-50 text-sky-900"}`}>{CODES[l.kind][l.code] ?? l.code}</span>
              <span className="min-w-0 grow" dir="auto">{l.label}</span>
              {l.source === "crm" && <span className="text-[11px] text-[var(--muted)]">من «الميدان»</span>}
              <b className="tabular-nums" dir="ltr">{l.kind === "deduction" ? "-" : ""}{m2(l.amount)}</b>
              {draft && l.source === "manual" && <button type="button" onClick={() => void act("line_delete", { id: l.id })} className="text-[12px] font-bold text-red-700">حذف</button>}
            </li>)}</ul>}
            {draft && <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="text-[11.5px] font-semibold text-[var(--muted)]">البند<br />
                <select value={add.code} onChange={e => setAdd({ ...add, code: e.target.value })} className={inp}>
                  {(Object.keys(CODES) as LineKind[]).map(k => <optgroup key={k} label={KIND_AR[k]}>{Object.entries(CODES[k]).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</optgroup>)}</select></label>
              {byDays ? <label className="text-[11.5px] font-semibold text-[var(--muted)]">عدد الأيام<br /><input inputMode="decimal" dir="ltr" value={add.days} onChange={e => setAdd({ ...add, days: e.target.value })} className={`${inp} w-24`} /></label>
                : <label className="text-[11.5px] font-semibold text-[var(--muted)]">المبلغ<br /><input inputMode="decimal" dir="ltr" value={add.amount} onChange={e => setAdd({ ...add, amount: e.target.value })} className={`${inp} w-28`} /></label>}
              <label className="grow text-[11.5px] font-semibold text-[var(--muted)]">بيان (اختياري)<br /><input value={add.label} onChange={e => setAdd({ ...add, label: e.target.value })} maxLength={200} className={`${inp} w-full min-w-40`} /></label>
              <button type="button" disabled={!!busy} onClick={async () => { if (await act("line", { staff_id: s.staff_id, code: add.code, amount: Number(add.amount), days: Number(add.days), label: add.label })) setAdd({ ...add, amount: "", days: "", label: "" }); }} className={`${btn} bg-[var(--navy)] text-white`}>أضف</button>
              <p className="w-full text-[11.5px] text-[var(--muted)]">{byDays ? `قيمة اليوم = الراتب ÷ 30 = ${m2(s.salary / 30)} ر.س` : kind === "reimbursement" ? "مبلغ صرفه الموظف عن الشركة ويعود له: يظهر في القسيمة خارج الراتب." : kind === "earning" ? "يُضاف إلى الراتب ويدخل في صافيه." : "يُخصم من الراتب."}</p>
            </div>}
          </td></tr>}
        </Fragment>)}</tbody>
      </table></div>}

    <section className="rounded-2xl border border-[var(--border)] bg-white p-3">
      <button type="button" aria-expanded={staffOpen} onClick={() => setStaffOpen(!staffOpen)} className="flex w-full items-center justify-between text-[14px] font-bold text-[var(--navy)]"><span>سجل الموظفين ({v.staff.length})</span><span>{staffOpen ? "▴" : "▾"}</span></button>
      {staffOpen && <div className="mt-3 space-y-3">
        <p className="text-[12px] leading-6 text-[var(--muted)]">«الراتب الشهري» هو الأجر الكامل، وعليه تُحسب نهاية الخدمة وقيمة يوم الغياب. الأساسي والسكن اختياريان: إن أدخلتهما ظهر الراتب في القسيمة مفصّلًا. من بدأ أو ترك خلال الشهر يُحسب راتبه بأيام عمله من 30. تغيير الراتب هنا لا يمس شهرًا معتمدًا.</p>
        {v.staff.length > 0 && <div className="overflow-x-auto"><table className="w-full min-w-[640px]"><thead><tr className="border-b border-[var(--border)]"><th className={th}>الاسم</th><th className={th}>الوظيفة</th><th className={th}>الراتب الشهري</th><th className={th}>الأساسي</th><th className={th}>السكن</th><th className={th}>التعيين</th><th className={th}>«الميدان»</th><th className={th} /></tr></thead>
          <tbody>{v.staff.map(e => <tr key={e.id} className="border-b border-[var(--border)]"><td className="p-2 font-semibold">{e.name}{e.left_on && <span className="mr-1 text-[11px] text-[var(--muted)]">(ترك العمل {e.left_on})</span>}</td><td className="p-2">{e.job || "—"}</td>
            <td className={td} dir="ltr">{m2(e.salary)}</td><td className={td} dir="ltr">{e.basic === null ? "—" : m2(e.basic)}</td><td className={td} dir="ltr">{e.housing ? m2(e.housing) : "—"}</td><td className={td} dir="ltr">{e.hired}</td>
            <td className="p-2">{e.crm_rep_id ? "مربوط ✓" : "—"}</td>
            <td className="p-2"><button type="button" onClick={() => setF({ id: e.id, name: e.name, job: e.job, salary: String(e.salary), basic: e.basic === null ? "" : String(e.basic), housing: e.housing ? String(e.housing) : "", hired: e.hired, left_on: e.left_on || "", crm_rep_id: e.crm_rep_id || "" })} className="font-bold text-[var(--sky-deep)] underline">تعديل</button></td></tr>)}</tbody></table></div>}
        <div className="flex flex-wrap items-end gap-2 rounded-xl bg-[var(--bg)] p-3">
          <b className="w-full text-[12.5px]">{f.id ? `تعديل: ${f.name}` : "موظف جديد"}</b>
          <label className="text-[11.5px] font-semibold text-[var(--muted)]">الاسم<br /><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} className={`${inp} w-48`} /></label>
          <label className="text-[11.5px] font-semibold text-[var(--muted)]">الوظيفة<br /><input value={f.job} onChange={e => setF({ ...f, job: e.target.value })} className={`${inp} w-36`} /></label>
          <label className="text-[11.5px] font-semibold text-[var(--muted)]">الراتب الشهري الكامل<br /><input inputMode="decimal" dir="ltr" value={f.salary} onChange={e => setF({ ...f, salary: e.target.value })} className={`${inp} w-28`} /></label>
          <label className="text-[11.5px] font-semibold text-[var(--muted)]">منه الأساسي<br /><input inputMode="decimal" dir="ltr" value={f.basic} onChange={e => setF({ ...f, basic: e.target.value })} className={`${inp} w-24`} /></label>
          <label className="text-[11.5px] font-semibold text-[var(--muted)]">ومنه السكن<br /><input inputMode="decimal" dir="ltr" value={f.housing} onChange={e => setF({ ...f, housing: e.target.value })} className={`${inp} w-24`} /></label>
          <label className="text-[11.5px] font-semibold text-[var(--muted)]">تاريخ التعيين<br /><input type="date" value={f.hired} onChange={e => setF({ ...f, hired: e.target.value })} className={inp} /></label>
          <label className="text-[11.5px] font-semibold text-[var(--muted)]">آخر يوم عمل (إن ترك)<br /><input type="date" value={f.left_on} onChange={e => setF({ ...f, left_on: e.target.value })} className={inp} /></label>
          {(reps.length > 0 || f.crm_rep_id) && <label className="text-[11.5px] font-semibold text-[var(--muted)]">حسابه في «الميدان»<br />
            <select value={f.crm_rep_id} onChange={e => setF({ ...f, crm_rep_id: e.target.value })} className={inp}><option value="">غير مربوط</option>
              {f.crm_rep_id && !reps.some(r => r.rep_id === f.crm_rep_id) && <option value={f.crm_rep_id}>مربوط (كما هو)</option>}
              {reps.map(r => <option key={r.rep_id} value={r.rep_id}>{r.name}</option>)}</select></label>}
          <button type="button" disabled={!!busy} onClick={() => void saveStaff()} className={`${btn} bg-[var(--navy)] text-white`}>{f.id ? "احفظ التعديل" : "أضف الموظف"}</button>
          {f.id > 0 && <button type="button" onClick={() => setF(EMPTY)} className={`${btn} border border-[var(--border-strong)]`}>إلغاء</button>}
        </div>
        <p className="text-[11.5px] text-[var(--muted)]">الربط بـ«الميدان» يتم تلقائيًا عند أول سحب إذا تطابق الاسم تمامًا. من لم يُربط يظهر اسمه في ملاحظة السحب، وتختاره هنا من القائمة بعد السحب.</p>
      </div>}
    </section>
  </div>;
}
