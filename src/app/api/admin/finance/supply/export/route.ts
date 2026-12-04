import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getCurrentUser } from "@/lib/session";
import { loadSupply } from "@/lib/supply-data";

/** One supplier's order for the month as an Excel sheet: the approved quantities when the order is approved, else the suggested ones. */
export async function GET(req: Request) {
  const u = await getCurrentUser();
  if (!u || u.role !== "admin" || u.manager) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const supplier = new URL(req.url).searchParams.get("supplier") || "";
  const s = await loadSupply();
  const lines = (s.approved ? s.approved.lines : s.order.lines.filter(l => l.qty > 0)).filter(l => l.supplier === supplier);
  if (!lines.length) return NextResponse.json({ error: "لا توجد أصناف لهذا المورد" }, { status: 404 });
  const wb = new ExcelJS.Workbook(); wb.creator = "Elite Skin";
  const ws = wb.addWorksheet("الطلب", { views: [{ rightToLeft: true }] });
  ws.addRow([`طلب شراء — ${supplier}`]).font = { bold: true, size: 14 };
  ws.addRow([`${s.label}${s.approved ? ` · معتمد ${s.approved.at}` : " · مقترح (غير معتمد بعد)"}`]);
  ws.addRow([]);
  const h = ws.addRow(["الصنف", "الكمية", "سعر الوحدة (قبل الضريبة)", "القيمة"]);
  h.font = { bold: true, color: { argb: "FFFFFFFF" } }; h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF10484F" } };
  for (const l of lines) ws.addRow([l.name, l.qty, l.unit ?? "", l.total]);
  const t = ws.addRow(["الإجمالي", lines.reduce((a, l) => a + l.qty, 0), "", Math.round(lines.reduce((a, l) => a + l.total, 0) * 100) / 100]); t.font = { bold: true };
  ws.getColumn(1).width = 44; ws.getColumn(2).width = 10; ws.getColumn(3).width = 22; ws.getColumn(4).width = 16;
  ws.getColumn(3).numFmt = "#,##0.00"; ws.getColumn(4).numFmt = "#,##0.00";
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(buf as ArrayBuffer, { headers: {
    "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`طلب-${supplier}-${s.month}.xlsx`)}` } });
}
