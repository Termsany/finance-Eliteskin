import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { getCompany } from "@/lib/statement-data";
import { isMonth, monthView, type Slip } from "@/lib/payroll-data";
import { CODES } from "@/lib/payroll";
import { MONTHS_AR, monthEnd } from "@/lib/fmt";
import PrintBar from "../collections/PrintBar";

export const dynamic = "force-dynamic";
const C = { ink: "#1f2a37", muted: "#6b7684", navy: "#073259", red: "#b42318", line: "#d7dde4", hair: "#eef1f4", wash: "#f4f7fa" };
const m2 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/**
 * Salary slips for print (A4, one employee per page): ?month=YYYY-MM for everyone, &staff=<id> for one.
 * The slip reads top to bottom as the money moves: pay, what is taken off it, the net salary, then the company money
 * returned to the employee, and the one figure that is transferred.
 */
export default async function Payslips({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const u = await getCurrentUser(); if (!u || u.role !== "admin" || u.manager) redirect("/login");
  const sp = await searchParams, month = sp.month;
  if (!isMonth(month)) redirect("/?tab=payroll");
  const [v, co] = await Promise.all([monthView(month), getCompany()]);
  const one = /^\d{1,9}$/.test(sp.staff || "") ? Number(sp.staff) : null;
  const slips = one ? v.slips.filter(s => s.staff_id === one) : v.slips;
  const title = `${MONTHS_AR[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`, coName = co.name || "eliteSkin Company";
  const hired = new Map(v.staff.map(e => [e.id, e.hired]));

  return <div dir="rtl" className="report-root">
    <style>{`
      .report-root { background: #eef1f4; min-height: 100vh; padding: 24px 12px; color: ${C.ink}; }
      .sheet { background: #fff; width: 210mm; min-height: 297mm; margin: 0 auto 16px; padding: 16mm 17mm; box-shadow: 0 1px 3px rgba(15,34,56,.06), 0 12px 32px rgba(15,34,56,.06); font-family: 'IBM Plex Sans Arabic', system-ui, sans-serif; font-size: 10pt; line-height: 1.6; -webkit-print-color-adjust: exact; print-color-adjust: exact; display: flex; flex-direction: column; }
      .sheet h1 { margin: 0; font-size: 17pt; font-weight: 600; color: ${C.navy}; }
      .sheet h2 { margin: 20px 0 6px; font-size: 10pt; font-weight: 600; color: ${C.navy}; }
      .sheet table { width: 100%; border-collapse: collapse; }
      .sheet td { padding: 6px 8px; border-bottom: 1px solid ${C.hair}; text-align: right; vertical-align: top; }
      .sheet .n { font-variant-numeric: tabular-nums; text-align: left; direction: ltr; white-space: nowrap; width: 34mm; }
      .sheet .sum td { font-weight: 600; border-top: 1px solid ${C.line}; border-bottom: 0; background: ${C.wash}; }
      .sheet .k { color: ${C.muted}; font-size: 8.5pt; }
      .sheet .none { color: ${C.muted}; font-size: 9pt; padding: 6px 8px; }
      .warn { max-width: 210mm; margin: 0 auto 12px; background: #fef6e8; color: #643a03; border-radius: 14px; padding: 10px 14px; font-size: 12.5px; }
      @page { size: A4; margin: 14mm 15mm 16mm; }
      @media print { html, body { background: #fff !important; } .report-root { background: #fff; padding: 0; } .sheet { box-shadow: none; margin: 0; width: auto; min-height: 262mm; padding: 0; break-after: page; } .sheet:last-child { break-after: auto; } .no-print { display: none !important; } }
    `}</style>
    <PrintBar back="/?tab=payroll" auto={false} />
    {v.status !== "approved" && slips.length > 0 && <div className="warn no-print">رواتب {title} ما زالت <b>مسودة</b>: القسيمة تحمل كلمة «مسودة» إلى أن تعتمد الشهر.</div>}
    {slips.length === 0 && <div className="warn">لا قسائم لهذا الشهر. افتح الشهر من «الرواتب» أولًا.</div>}
    {slips.map(s => <SlipSheet key={s.staff_id} s={s} title={title} coName={coName} co={co} draft={v.status !== "approved"} hired={hired.get(s.staff_id)} period={`${dmy(`${month}-01`)} – ${dmy(monthEnd(month))}`} refNo={`PS-${month.replace("-", "")}-${s.staff_id}`} />)}
  </div>;
}

function Rows({ rows, minus }: { rows: Array<[string, string, number]>; minus?: boolean }) {
  return <>{rows.map(([what, note, n], i) => <tr key={i}><td style={{ width: "46mm", fontWeight: 500 }}>{what}</td><td className="k" dir="auto">{note}</td><td className="n" style={minus ? { color: C.red } : undefined}>{minus ? "-" : ""}{m2(n)}</td></tr>)}</>;
}

function SlipSheet({ s, title, coName, co, draft, hired, period, refNo }: { s: Slip; title: string; coName: string; co: Record<string, string>; draft: boolean; hired?: string; period: string; refNo: string }) {
  const t = s.totals, of = (k: "earning" | "deduction" | "reimbursement") => s.lines.filter(l => l.kind === k).map(l => [CODES[k][l.code] ?? l.code, l.label === (CODES[k][l.code] ?? "") ? "" : l.label, l.amount] as [string, string, number]);
  const days = s.paid_days < 30 ? `عن ${s.paid_days} من 30 يومًا، والراتب الكامل ${m2(s.salary)}` : "";
  const wage: Array<[string, string, number]> = t.basic === null ? [["الراتب الشهري", days, t.wage]]
    : [["الراتب الأساسي", days, t.basic], ...(t.housing ? [["بدل السكن", "", t.housing] as [string, string, number]] : []), ...(t.other_allowances ? [["بدلات أخرى", "", t.other_allowances] as [string, string, number]] : [])];
  const earn = of("earning"), ded = of("deduction"), reimb = of("reimbursement");
  return <section className="sheet">
    <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, borderBottom: `2px solid ${C.navy}`, paddingBottom: 12 }}>
      <div>
        <h1>قسيمة راتب{draft ? " (مسودة)" : ""}</h1>
        <div style={{ fontSize: "11pt", fontWeight: 500, marginTop: 2 }}>شهر {title}</div>
        <div className="k" dir="ltr" style={{ textAlign: "right" }}>{period}</div>
      </div>
      <div style={{ textAlign: "left" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo-full.png" alt={coName} style={{ height: "15mm", width: "auto", marginInlineStart: "auto" }} />
        <div className="k" style={{ marginTop: 4 }}>{coName}{co.cr ? ` · س.ت ${co.cr}` : ""}</div>
      </div>
    </header>

    <table style={{ marginTop: 14 }}><tbody>
      <tr><td className="k" style={{ width: "28mm" }}>الموظف</td><td style={{ fontWeight: 600, fontSize: "11pt" }}>{s.name}</td><td className="k" style={{ width: "28mm" }}>رقم القسيمة</td><td dir="ltr" style={{ textAlign: "right" }}>{refNo}</td></tr>
      <tr><td className="k">الوظيفة</td><td>{s.job || "—"}</td><td className="k">تاريخ التعيين</td><td dir="ltr" style={{ textAlign: "right" }}>{hired ? dmy(hired) : "—"}</td></tr>
    </tbody></table>

    <h2>الراتب والاستحقاقات</h2>
    <table><tbody><Rows rows={[...wage, ...earn]} /><tr className="sum"><td colSpan={2}>إجمالي الاستحقاق</td><td className="n">{m2(t.wage + t.earnings)}</td></tr></tbody></table>

    <h2>الخصومات</h2>
    {ded.length ? <table><tbody><Rows rows={ded} minus /><tr className="sum"><td colSpan={2}>إجمالي الخصومات</td><td className="n" style={{ color: C.red }}>-{m2(t.deductions)}</td></tr></tbody></table> : <div className="none">لا خصومات هذا الشهر.</div>}

    <table style={{ marginTop: 14 }}><tbody><tr><td style={{ background: C.wash, fontWeight: 600, borderBottom: 0, borderTop: `1px solid ${C.line}` }}>صافي الراتب</td>
      <td className="n" style={{ background: C.wash, fontWeight: 600, fontSize: "11.5pt", borderBottom: 0, borderTop: `1px solid ${C.line}` }}>{m2(t.net_salary)}</td></tr></tbody></table>

    <h2>مبالغ مستردة للموظف <span className="k" style={{ fontWeight: 400 }}>(مصروفات دفعها عن الشركة، وليست جزءًا من الراتب)</span></h2>
    {reimb.length ? <table><tbody><Rows rows={reimb} /><tr className="sum"><td colSpan={2}>إجمالي المبالغ المستردة</td><td className="n">{m2(t.reimbursements)}</td></tr></tbody></table> : <div className="none">لا مبالغ مستردة هذا الشهر.</div>}

    <div style={{ marginTop: 20, background: C.navy, color: "#fff", borderRadius: 10, padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
      <span style={{ fontWeight: 500 }}>إجمالي المبلغ المحوَّل <span style={{ opacity: .75, fontSize: "8.5pt" }}>(صافي الراتب + المبالغ المستردة)</span></span>
      <span dir="ltr" style={{ fontSize: "15pt", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{m2(t.transfer)} <span style={{ fontSize: "9pt", fontWeight: 400 }}>SAR</span></span>
    </div>

    <div style={{ marginTop: "auto", paddingTop: 28 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 24 }}>
        <div style={{ flex: 1 }}><div className="k">اعتماد الشركة</div><div style={{ borderBottom: `1px solid ${C.line}`, height: "13mm" }} /><div className="k" style={{ marginTop: 3 }}>{co.signer || ""}</div></div>
        <div style={{ flex: 1 }}><div className="k">استلام الموظف</div><div style={{ borderBottom: `1px solid ${C.line}`, height: "13mm" }} /><div className="k" style={{ marginTop: 3 }}>{s.name}</div></div>
      </div>
      <p className="k" style={{ marginTop: 12 }}>قيمة يوم الغياب أو الإجازة بدون راتب = الراتب الشهري ÷ 30. هذه القسيمة خاصة بالموظف المذكور.</p>
    </div>
  </section>;
}
