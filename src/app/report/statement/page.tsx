import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/finance";
import { addDays } from "@/lib/fmt";
import { aging, needsStatementReview, statementPeriod, type StLine } from "@/lib/fin-books";
import { getCompany, loadStatement } from "@/lib/statement-data";
import PrintBar from "../collections/PrintBar";

export const dynamic = "force-dynamic";
const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// the logo's own colours: deep navy, sky blue and gold
const C = { ink: "#0f2238", muted: "#5b6b7c", navy: "#073259", sky: "#75bcdd", gold: "#ba8f3d", red: "#b42318", green: "#1e7a5a", border: "#dde5ee", soft: "#f4f8fc", band: "#eaf3fa" };
const m2 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const METHOD: Array<[RegExp, string]> = [[/cash|نقد|كاش/i, "نقداً"], [/bank|transfer|تحويل|بنك/i, "تحويل بنكي"], [/che(que|ck)|شيك/i, "شيك"], [/mada|card|visa|شبكة|مدى/i, "شبكة / بطاقة"], [/tamara|تمارا/i, "تمارا"], [/tabby|تابي/i, "تابي"]];
const method = (v: string) => METHOD.find(([re]) => re.test(v))?.[1] || v.replace(/_/g, " ").trim();

/** Customer-facing account statement (A4, formal wording, company letterhead). "Save as PDF" in the print dialog makes the PDF. */
export default async function StatementReport({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const u = await getCurrentUser(); if (!u || u.role !== "admin" || u.manager) redirect("/login");
  const sp = await searchParams;
  const kind = sp.kind === "supplier" ? "supplier" : "client", id = /^\d{1,15}$/.test(sp.id || "") ? Number(sp.id) : null;
  if (!(sp.name || "").trim() && !id) redirect("/?tab=clients");
  const today = riyadhToday();
  const from = DAY.test(sp.from || "") ? sp.from! : "", to = DAY.test(sp.to || "") && sp.to! < today ? sp.to! : "";
  const [s, co, cityRow] = await Promise.all([loadStatement(kind, (sp.name || "").trim().slice(0, 300), id), getCompany(),
    kind === "client" ? query<{ city: string }>(`SELECT client_city city FROM daftra_invoices WHERE ${id ? "client_id" : "client_name"}=$1 AND client_city<>'' ORDER BY invoice_date DESC LIMIT 1`, [id ?? (sp.name || "").trim()]).catch(() => ({ rows: [] as Array<{ city: string }> })) : Promise.resolve({ rows: [] as Array<{ city: string }> })]);
  const name = s.name, isC = kind === "client", p = statementPeriod(s.lines, from, to), asOf = to || today;
  const noOf = new Map(s.lines.filter(l => l.kind === "invoice" && l.doc_id).map(l => [l.doc_id!, l.ref]));
  const text = (l: StLine) => l.kind === "invoice" ? (isC ? "فاتورة مبيعات" : "فاتورة مشتريات")
    : l.kind === "refund" ? (l.doc_id ? `مرتجع ${isC ? "مبيعات" : "مشتريات"}` : "إشعار دائن — مرتجع")
    : `${isC ? "سداد" : "دفعة"}${l.note.includes("(") ? ` — ${method(l.note.slice(l.note.indexOf("(") + 1, l.note.lastIndexOf(")")))}` : ""}`;
  const refOf = (l: StLine) => {
    const invoice = l.doc_id ? noOf.get(l.doc_id) : undefined;
    if (l.kind === "payment") return [l.ref, invoice && invoice !== l.ref ? `فاتورة ${invoice}` : ""].filter(Boolean).join(" / ");
    if (l.kind === "refund") return [l.ref, invoice && invoice !== l.ref ? `فاتورة ${invoice}` : ""].filter(Boolean).join(" / ");
    return l.ref;
  };
  const showOpen = !to && s.open.length > 0, ag = aging(s.open);
  const refNo = `ES-${isC ? "C" : "S"}${s.party_ids[0] ?? 0}-${today.replace(/-/g, "")}`;
  const coName = co.name || "Elite Skin";
  const closing = p.closing, owes = closing > 0.005;
  // a customer's balance is a debit (they owe), a supplier's a credit (owed to them); formal wording only
  const side = (b: number) => Math.abs(b) < 0.005 ? "" : (isC ? b > 0 : b < 0) ? "مدين" : "دائن";
  const bal = (b: number) => `${m2(Math.abs(b))}${side(b) ? ` ${side(b)}` : ""}`;
  const closeLabel = `الرصيد الختامي${side(closing) ? ` (${side(closing)})` : ""}`;
  const q = (o: Record<string, string>) => `/report/statement?${new URLSearchParams({ kind, name, ...(id ? { id: String(id) } : {}), ...o })}`;
  const y = today.slice(0, 4), quick: Array<[string, string]> = [["كل الحركة", q({})], [`سنة ${y}`, q({ from: `${y}-01-01` })], ["آخر 3 شهور", q({ from: addDays(today, -90) })], ["آخر 6 شهور", q({ from: addDays(today, -180) })]];
  const missing = !co.vat || !co.iban;
  const gap = needsStatementReview(s.totals.unallocated);
  const tiles: Array<[string, number]> = [...(from ? [["الرصيد الافتتاحي", p.opening] as [string, number]] : []), [isC ? "إجمالي الفواتير" : "إجمالي المشتريات", p.invoiced], ["المرتجعات", p.refunds], ["المبالغ المسددة", p.paid]];

  return <div dir="rtl" className={gap ? "report-root statement-unmatched" : "report-root"}>
    <style>{`
      .report-root { background: #e6ebf0; min-height: 100vh; padding: 24px 12px; color: ${C.ink}; }
      .sheet { background: #fff; width: 210mm; min-height: 297mm; margin: 0 auto; padding: 13mm 14mm; box-shadow: 0 10px 40px rgba(0,0,0,.12); font-family: 'IBM Plex Sans Arabic', system-ui, sans-serif; font-size: 10pt; line-height: 1.55; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .sheet h1, .sheet h2 { font-family: 'Alexandria', 'IBM Plex Sans Arabic', sans-serif; margin: 0; }
      .sheet table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
      .sheet thead { display: table-header-group; }
      .sheet th { background: ${C.navy}; color: #fff; font-weight: 600; font-size: 8.5pt; text-align: right; padding: 6px 8px; }
      .sheet td { padding: 5.5px 8px; border-bottom: 1px solid ${C.border}; text-align: right; }
      .sheet tbody tr:nth-child(even) td { background: ${C.soft}; }
      .sheet tr { break-inside: avoid; }
      .sheet .n { font-variant-numeric: tabular-nums; text-align: left; direction: ltr; white-space: nowrap; }
      .sheet tfoot { display: table-row-group; }
      .sheet tfoot td { background: ${C.band}; font-weight: 800; border-top: 2px solid ${C.navy}; border-bottom: 0; }
      .sheet .sec { font-family: 'Alexandria', sans-serif; font-size: 10.5pt; font-weight: 700; color: ${C.navy}; margin: 14px 0 6px; padding-right: 8px; border-right: 3px solid ${C.gold}; }
      .sheet .box { border: 1px solid ${C.border}; border-radius: 8px; padding: 9px 12px; }
      .sheet .k { color: ${C.muted}; font-size: 8.5pt; }
      .opt { max-width: 210mm; margin: 0 auto 12px; background: #fff; border-radius: 14px; padding: 12px 14px; font-size: 13px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      .opt a, .opt button { border: 1px solid #c9d6e2; border-radius: 999px; padding: 6px 13px; font-weight: 700; color: ${C.navy}; background: #fff; font-size: 12.5px; cursor: pointer; text-decoration: none; }
      .opt input { border: 1px solid #c9d6e2; border-radius: 10px; padding: 5px 8px; font-size: 12.5px; }
      .warn { max-width: 210mm; margin: 0 auto 12px; background: #fef6e8; color: #643a03; border-radius: 14px; padding: 10px 14px; font-size: 12.5px; }
      @page { size: A4; margin: 12mm 13mm 15mm;
        @bottom-right { content: "${coName.replace(/["\\]/g, "")} — كشف حساب رقم ${refNo}"; font-family: 'IBM Plex Sans Arabic', sans-serif; font-size: 7.5pt; color: ${C.muted}; }
        @bottom-left { content: "صفحة " counter(page) " من " counter(pages); font-family: 'IBM Plex Sans Arabic', sans-serif; font-size: 7.5pt; color: ${C.muted}; } }
      .print-blocked { display: none; }
      @media print { .statement-unmatched .sheet { display: none !important; } .statement-unmatched .print-blocked { display: block; padding: 24px; } html, body { background: #fff !important; } .report-root { background: #fff; padding: 0; } .sheet { box-shadow: none; margin: 0; width: auto; min-height: auto; padding: 0; } .no-print { display: none !important; } }
      @media (max-width: 820px) { .sheet { width: 100%; padding: 16px; } }
    `}</style>
    {gap ? <><Link className="no-print" href="/?tab=clients">العودة إلى البرنامج</Link><p className="print-blocked">تعذّر إصدار الكشف: الرصيد غير مطابق. راجع بيانات دفترة وأعد التحقق قبل الطباعة.</p></> : <PrintBar back="/?tab=clients" auto={false} />}
    <form className="opt no-print" method="get" action="/report/statement">
      <b style={{ color: C.navy }}>الفترة:</b>
      {quick.map(([l, h]) => <a key={l} href={h}>{l}</a>)}
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="name" value={name} />{id && <input type="hidden" name="id" value={id} />}
      <label>من <input type="date" name="from" defaultValue={from} /></label>
      <label>إلى <input type="date" name="to" defaultValue={to} max={today} /></label>
      <button type="submit" style={{ background: C.navy, color: "#fff", borderColor: C.navy }}>عرض</button>
    </form>
    {missing && <div className="warn no-print">بيانات الشركة ناقصة ({[!co.vat && "الرقم الضريبي", !co.iban && "الحساب البنكي"].filter(Boolean).join(" و")}) — <a href="/settings" style={{ fontWeight: 800, color: C.navy }}>أكملها من الإعدادات ← «بيانات الشركة على المطبوعات»</a> لتظهر على الكشف المرسل إلى العميل.</div>}
    {gap && <div className="warn no-print" style={{ background: "#fdecec", color: "#7a1414", lineHeight: 1.8 }}>
      <b>معاينة داخلية غير مطابقة. تصدير الكشف متوقف حتى حسم الفرق:</b><br />
      رصيد الحركة {m2(s.totals.balance)} ر.س، ومجموع الفواتير المفتوحة في دفترة {m2(s.totals.open)} ر.س — الفرق {m2(Math.abs(s.totals.unallocated))} ر.س.
      {s.totals.unallocated > 0 && s.unbacked.length > 0 && <><br />فواتير تعدّها دفترة مسددة ولا يظهر لها سند قبض في البرنامج (المجموع {m2(s.totals.unbacked)} ر.س):
        <ul style={{ margin: "4px 0", paddingRight: 18 }}>{s.unbacked.map(u => <li key={u.id}>فاتورة <span dir="ltr">{u.no}</span> بتاريخ {dmy(u.date)}: {m2(u.amount)} ر.س</li>)}</ul></>}
      {s.excluded.length > 0 && <>دفعات للعميل في دفترة لم تُحسب في الكشف (غير مكتملة أو تطبيق لرصيده الدائن) — مجموعها {m2(s.excluded.reduce((t, x) => t + x.amount, 0))} ر.س:
        <ul style={{ margin: "4px 0", paddingRight: 18 }}>{s.excluded.map(x => <li key={x.id}>{dmy(x.date)}: {m2(x.amount)} ر.س · الحالة «{x.status || "—"}»{x.method ? ` · ${x.method}` : ""}{x.invoice_no ? ` · على فاتورة ${x.invoice_no}` : ""}</li>)}</ul></>}
      {s.other_cards.length > 0 && <>يوجد في دفترة {s.other_cards.length} بطاقة عميل أخرى بالاسم نفسه ({s.other_cards.map(c => `رقم ${c.id}: ${c.invoices} فاتورة`).join("، ")}) — قد تكون الدفعات مسجّلة عليها.<br /></>}
      <b>المراجعة:</b> طابق الدفعات والإشعارات الموجودة في دفترة بمعرّفاتها، ثم حدّث البيانات وأعد فتح الكشف. لا تُنشئ سنداً ولا تنقل دفعة اعتماداً على الفرق وحده.
    </div>}

    <div className="sheet">
      {/* letterhead */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo-full.png" alt="Elite Skin" style={{ height: "25mm", width: "auto" }} />
        <div style={{ textAlign: "left", fontSize: "8.5pt", color: C.muted, lineHeight: 1.7 }}>
          <div style={{ fontFamily: "'Alexandria', sans-serif", fontSize: "12pt", fontWeight: 800, color: C.navy }}>{coName}</div>
          {co.name_en && <div dir="ltr">{co.name_en}</div>}
          {co.vat && <div>الرقم الضريبي: <span dir="ltr">{co.vat}</span></div>}
          {co.cr && <div>السجل التجاري: <span dir="ltr">{co.cr}</span></div>}
          {co.address && <div>{co.address}</div>}
          {(co.phone || co.email) && <div dir="ltr">{[co.phone, co.email].filter(Boolean).join("  ·  ")}</div>}
        </div>
      </div>
      <div style={{ height: 3, background: `linear-gradient(to left, ${C.navy} 0 70%, ${C.sky} 70% 90%, ${C.gold} 90%)`, margin: "9px 0 12px", borderRadius: 2 }} />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
        <h1 style={{ fontSize: "17pt", fontWeight: 800, color: C.navy }}>كشف حساب {isC ? "عميل" : "مورد"}</h1>
        <div dir="ltr" style={{ fontSize: "9pt", letterSpacing: ".12em", color: C.gold, fontWeight: 700 }}>STATEMENT OF ACCOUNT</div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1.25fr 1fr", gap: 10, marginTop: 10 }}>
        <div className="box" style={{ background: C.soft }}>
          <div className="k">{isC ? "السادة / العميل" : "السادة / المورد"}</div>
          <div style={{ fontSize: "12.5pt", fontWeight: 800 }}>{name}</div>
          <div className="k">{[cityRow.rows[0]?.city, s.party_ids[0] ? `رقم الحساب: ${s.party_ids[0]}` : ""].filter(Boolean).join("  ·  ")}</div>
        </div>
        <div className="box" style={{ display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 12, rowGap: 1, fontSize: "9pt" }}>
          <span className="k">رقم الكشف</span><b dir="ltr" style={{ textAlign: "right" }}>{refNo}</b>
          <span className="k">تاريخ الإصدار</span><b>{dmy(today)}</b>
          <span className="k">الفترة</span><b>{from ? `من ${dmy(from)} ` : "من بداية التعامل "}إلى {dmy(asOf)}</b>
          <span className="k">العملة</span><b>ريال سعودي (شامل ضريبة القيمة المضافة)</b>
        </div>
      </div>

      {/* summary */}
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${tiles.length}, 1fr) 1.35fr`, gap: 8, marginTop: 10 }}>
        {tiles.map(([l, v]) => <div key={l} className="box"><div className="k">{l}</div><div className="n" style={{ fontSize: "11.5pt", fontWeight: 700, textAlign: "right" }}>{m2(v)}</div></div>)}
        <div className="box" style={{ background: C.navy, borderColor: C.navy, color: "#fff" }}>
          <div style={{ fontSize: "8.5pt", opacity: .85 }}>{closeLabel} حتى {dmy(asOf)}</div>
          <div className="n" style={{ fontSize: "14pt", fontWeight: 800, textAlign: "right" }}>{m2(Math.abs(closing))} <span style={{ fontSize: "9pt", fontWeight: 600 }}>ر.س</span></div>
        </div>
      </div>

      <div className="sec">حركة الحساب</div>
      <table><thead><tr><th style={{ width: "17mm" }}>التاريخ</th><th>البيان</th><th>المرجع</th><th className="n">مدين</th><th className="n">دائن</th><th className="n">الرصيد</th></tr></thead>
        <tbody>
          {from && <tr><td>{dmy(from)}</td><td colSpan={4} style={{ fontWeight: 700 }}>رصيد افتتاحي (ما قبل الفترة)</td><td className="n" style={{ fontWeight: 700 }}>{bal(p.opening)}</td></tr>}
          {p.lines.map((l, i) => <tr key={i}>
            <td className="n" style={{ textAlign: "right" }}>{dmy(l.date)}</td><td>{text(l)}</td><td dir="ltr" style={{ textAlign: "right", color: C.muted }}>{refOf(l)}</td>
            <td className="n">{l.debit ? m2(l.debit) : ""}</td><td className="n">{l.credit ? m2(l.credit) : ""}</td>
            <td className="n" style={{ fontWeight: 700 }}>{bal(l.balance)}</td></tr>)}
          {!p.lines.length && <tr><td colSpan={6} style={{ textAlign: "center", color: C.muted, padding: 16 }}>لا توجد حركة خلال الفترة.</td></tr>}
        </tbody>
        <tfoot><tr><td colSpan={3}>الإجمالي{from ? " خلال الفترة" : ""} ({p.lines.length} حركة)</td><td className="n">{m2(p.debit)}</td><td className="n">{m2(p.credit)}</td><td className="n" style={{ color: C.navy }}>{bal(closing)}</td></tr></tfoot>
      </table>

      {showOpen && <div style={{ breakInside: "avoid-page" }}>
        <div className="sec">الفواتير غير المسددة</div>
        <table><thead><tr><th>رقم الفاتورة</th><th>تاريخ الفاتورة</th><th>تاريخ الاستحقاق</th><th>الحالة</th><th className="n">المبلغ المتبقي</th></tr></thead>
          <tbody>{[...s.open].sort((a, b) => a.date.localeCompare(b.date)).map(o => <tr key={o.id}><td dir="ltr" style={{ textAlign: "right", fontWeight: 700 }}>{o.no}</td><td>{dmy(o.date)}</td><td>{dmy(o.due)}</td>
            <td style={{ color: o.days_late ? C.red : C.green, fontWeight: 600 }}>{o.days_late ? `متأخرة ${o.days_late} يوماً` : "لم يحن موعدها"}</td><td className="n" style={{ fontWeight: 700 }}>{m2(o.unpaid)}</td></tr>)}</tbody>
          <tfoot><tr><td colSpan={4}>إجمالي غير المسدد ({s.open.length} فاتورة)</td><td className="n">{m2(s.totals.open)}</td></tr></tfoot></table>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6, marginTop: 8 }}>
          {([["لم يحن موعده", ag.current, C.green], ["1 – 30 يوماً", ag.d30, C.ink], ["31 – 60 يوماً", ag.d60, C.gold], ["61 – 90 يوماً", ag.d90, C.red], ["أكثر من 90 يوماً", ag.over, C.red]] as Array<[string, number, string]>).map(([l, v, c]) =>
            <div key={l} className="box" style={{ padding: "6px 10px" }}><div className="k">{l}</div><div className="n" style={{ fontWeight: 700, textAlign: "right", color: v ? c : C.muted }}>{v ? m2(v) : "—"}</div></div>)}
        </div>
      </div>}

      <div style={{ breakInside: "avoid-page" }}>
        {isC && owes && (co.iban || co.bank) && <>
          <div className="sec">بيانات السداد</div>
          <div className="box" style={{ background: C.soft, display: "grid", gridTemplateColumns: "auto 1fr auto 1fr", columnGap: 12, rowGap: 2, fontSize: "9.5pt" }}>
            <span className="k">اسم الحساب</span><b>{co.account_name || coName}</b><span className="k">البنك</span><b>{co.bank || "—"}</b>
            <span className="k">رقم الآيبان</span><b dir="ltr" style={{ textAlign: "right", gridColumn: "span 3", letterSpacing: ".04em" }}>{co.iban || "—"}</b>
          </div></>}

        {!gap && <div style={{ marginTop: 12, fontSize: "9pt", color: C.ink, background: C.band, borderRadius: 8, padding: "8px 12px" }}>
          يُرجى مراجعة هذا الكشف ومطابقته. في حال وجود أي ملاحظة يُرجى إبلاغ الإدارة المالية كتابياً خلال <b>15 يوماً</b> من تاريخ الإصدار، وبانقضائها دون ملاحظات يُعدّ الرصيد الظاهر أعلاه صحيحاً ومطابقاً.
        </div>}

        {!gap && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 14 }}>
          <div className="box" style={{ minHeight: "30mm" }}>
            <div style={{ fontWeight: 700, color: C.navy }}>{coName} — الإدارة المالية</div>
            <div className="k" style={{ marginTop: 3 }}>الاسم: {co.signer || "...................................."}</div>
            <div className="k" style={{ marginTop: 12 }}>التوقيع والختم:</div>
          </div>
          <div className="box" style={{ minHeight: "30mm" }}>
            <div style={{ fontWeight: 700, color: C.navy }}>مصادقة {isC ? "العميل" : "المورد"}</div>
            <div className="k" style={{ marginTop: 3 }}>نصادق على صحة الرصيد البالغ <b style={{ color: C.ink }} dir="ltr">{m2(Math.abs(closing))}</b> ر.س{side(closing) ? ` (${side(closing)})` : ""} حتى {dmy(asOf)}.</div>
            <div className="k" style={{ marginTop: 6 }}>الاسم: .................................... &nbsp; التوقيع والختم:</div>
          </div>
        </div>}

        <div style={{ marginTop: 10, paddingTop: 6, borderTop: `1px solid ${C.border}`, fontSize: "7.5pt", color: C.muted, display: "flex", justifyContent: "space-between", gap: 10 }}>
          <span>صادر من النظام المحاسبي بتاريخ {dmy(today)} · رقم الكشف <span dir="ltr" style={{ whiteSpace: "nowrap" }}>{refNo}</span></span>
          <span style={{ whiteSpace: "nowrap" }}>المبالغ بالريال السعودي شاملة الضريبة</span>
        </div>
      </div>
    </div>
  </div>;
}
