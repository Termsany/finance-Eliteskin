import { NextResponse } from "next/server";
import { clientIp } from "@/lib/rate-limit";
import ExcelJS from "exceljs";
import { forbidden, getCurrentUser } from "@/lib/session";
import { securityEvent } from "@/lib/security-log";
import { isMonth, monthView } from "@/lib/payroll-data";

/**
 * The month's pay sheet as Excel (?month=YYYY-MM): one row per employee with the wage's parts, the extra earnings, the
 * deductions, the net salary, the reimbursements and the transfer. The figures to type into «مدد» are the wage parts,
 * the deductions and the net salary; the reimbursements are not wages.
 */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const month = new URL(req.url).searchParams.get("month");
  if (!isMonth(month)) return NextResponse.json({ error: "شهر غير صحيح" }, { status: 400 });
  await securityEvent("export", { ip: clientIp(req), note: "كشف الرواتب" });
  const v = await monthView(month);
  const wb = new ExcelJS.Workbook(); wb.creator = "Elite Skin";
  const ws = wb.addWorksheet(`رواتب ${month}`, { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  const cols: Array<[string, string, number]> = [["الموظف", "name", 28], ["الوظيفة", "job", 18], ["أيام العمل (من 30)", "days", 17], ["الراتب الأساسي", "basic", 15], ["بدل السكن", "housing", 13], ["بدلات أخرى", "other", 13], ["راتب الشهر", "wage", 15],
    ["استحقاقات إضافية", "earnings", 16], ["الخصومات", "deductions", 13], ["صافي الراتب", "net", 15], ["مبالغ مستردة (ليست راتبًا)", "reimb", 22], ["إجمالي التحويل", "transfer", 16], ["الحالة", "status", 10]];
  ws.columns = cols.map(([header, key, width]) => ({ header, key, width }));
  const status = v.status === "approved" ? "معتمد" : "مسودة";
  for (const s of v.slips) ws.addRow({ name: s.name, job: s.job, days: s.paid_days, basic: s.totals.basic ?? s.totals.wage, housing: s.totals.housing, other: s.totals.other_allowances, wage: s.totals.wage,
    earnings: s.totals.earnings, deductions: s.totals.deductions, net: s.totals.net_salary, reimb: s.totals.reimbursements, transfer: s.totals.transfer, status });
  const t = ws.addRow({ name: "الإجمالي", wage: v.totals.wage, earnings: v.totals.earnings, deductions: v.totals.deductions, net: v.totals.net_salary, reimb: v.totals.reimbursements, transfer: v.totals.transfer });
  ws.getRow(1).font = { bold: true }; t.font = { bold: true };
  for (const k of ["basic", "housing", "other", "wage", "earnings", "deductions", "net", "reimb", "transfer"]) ws.getColumn(k).numFmt = "#,##0.00";
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buf as ArrayBuffer), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="elite-payroll-${month}.xlsx"`, "cache-control": "no-store" } });
}
