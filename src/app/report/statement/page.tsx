import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/finance";
import { addDays } from "@/lib/fmt";
import { aging, statementPeriod, type StLine } from "@/lib/fin-books";
import { getCompany, loadStatement } from "@/lib/statement-data";
import PrintBar from "../collections/PrintBar";

export const dynamic = "force-dynamic";
const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// quiet palette: soft ink, one accent (the logo's navy) and hairlines
const C = { ink: "#1f2a37", muted: "#7b8794", navy: "#073259", red: "#b42318", line: "#d7dde4", hair: "#eef1f4" };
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
  // a statement from Daftra's journal carries Daftra's own wording for each movement (e.g. «مرتجع مشتريات #000004»)
  const ledger = s.source === "ledger";
  const text = (l: StLine) => ledger || l.note.startsWith("رصيد افتتاحي") ? l.note : l.kind === "invoice" ? (isC ? "فاتورة مبيعات" : "فاتورة مشتريات")
    : l.kind === "refund" ? (l.doc_id ? `مرتجع ${isC ? "مبيعات" : "مشتريات"}` : "إشعار دائن — مرتجع")
    : `${isC ? "سداد" : "دفعة"}${l.note.includes("(") ? ` — ${method(l.note.slice(l.note.indexOf("(") + 1, l.note.lastIndexOf(")")))}` : ""}`;
  const refOf = (l: StLine) => ledger ? (l.note.match(/#\s*([\w-]+)/)?.[1] ?? "") : l.kind === "payment" ? (l.doc_id && noOf.get(l.doc_id) ? noOf.get(l.doc_id)! : "") : l.doc_id ? noOf.get(l.doc_id) || l.ref : "";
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
  const gap = Math.abs(s.totals.unallocated) >= 1;
  const tiles: Array<[string, number]> = [...(from ? [["الرصيد الافتتاحي", p.opening] as [string, number]] : []), [isC ? "إجمالي الفواتير" : "إجمالي المشتريات", p.invoiced], ["المرتجعات", p.refunds], ["المبالغ المسددة", p.paid]];

  return <div dir="rtl" className="report-root">
    <style>{`
      .report-root { background: #eef1f4; min-height: 100vh; padding: 24px 12px; color: ${C.ink}; }
      .sheet { background: #fff; width: 210mm; min-height: 297mm; margin: 0 auto; padding: 16mm 17mm; box-shadow: 0 1px 3px rgba(15,34,56,.06), 0 12px 32px rgba(15,34,56,.06); font-family: 'IBM Plex Sans Arabic', system-ui, sans-serif; font-size: 9.5pt; line-height: 1.6; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .sheet h1 { font-family: 'Alexandria', 'IBM Plex Sans Arabic', sans-serif; margin: 0; font-weight: 600; }
      .sheet table { width: 100%; border-collapse: collapse; font-size: 9pt; }
      .sheet thead { display: table-header-group; }
      .sheet th { color: ${C.muted}; font-weight: 500; font-size: 8pt; text-align: right; padding: 0 6px 7px; border-bottom: 1px solid ${C.line}; }
      .sheet td { padding: 7px 6px; border-bottom: 1px solid ${C.hair}; text-align: right; }
      .sheet tbody tr:last-child td { border-bottom: 0; }
      .sheet tr { break-inside: avoid; }
      .sheet .n { font-variant-numeric: tabular-nums; text-align: left; direction: ltr; white-space: nowrap; }
      .sheet tfoot { display: table-row-group; }
      .sheet tfoot td { font-weight: 600; border-top: 1px solid ${C.line}; border-bottom: 0; padding-top: 9px; }
      .sheet .sec { font-size: 8.5pt; font-weight: 600; color: ${C.muted}; margin: 26px 0 8px; letter-spacing: .02em; }
      .sheet .k { color: ${C.muted}; font-size: 8pt; }
      .sheet .soft { color: ${C.muted}; }
      .opt { max-width: 210mm; margin: 0 auto 12px; background: #fff; border-radius: 14px; padding: 12px 14px; font-size: 13px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      .opt a, .opt button { border: 1px solid #c9d6e2; border-radius: 999px; padding: 6px 13px; font-weight: 700; color: ${C.navy}; background: #fff; font-size: 12.5px; cursor: pointer; text-decoration: none; }
      .opt input { border: 1px solid #c9d6e2; border-radius: 10px; padding: 5px 8px; font-size: 12.5px; }
      .warn { max-width: 210mm; margin: 0 auto 12px; background: #fef6e8; color: #643a03; border-radius: 14px; padding: 10px 14px; font-size: 12.5px; }
      @page { size: A4; margin: 14mm 15mm 16mm;
        @bottom-right { content: "${coName.replace(/["\\]/g, "")} · ${refNo}"; font-family: 'IBM Plex Sans Arabic', sans-serif; font-size: 7pt; color: ${C.muted}; }
        @bottom-left { content: counter(page) " / " counter(pages); font-family: 'IBM Plex Sans Arabic', sans-serif; font-size: 7pt; color: ${C.muted}; } }
      @media print { html, body { background: #fff !important; } .report-root { background: #fff; padding: 0; } .sheet { box-shadow: none; margin: 0; width: auto; min-height: auto; padding: 0; } .no-print { display: none !important; } }
      @media (max-width: 820px) { .sheet { width: 100%; padding: 18px; } }
    `}</style>
    <PrintBar back="/?tab=clients" auto={false} />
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
      <b>لا تُرسل هذا الكشف للمصادقة قبل حسم الفرق (هذا التنبيه لا يُطبع، وقسم مصادقة {isC ? "العميل" : "المورد"} محجوب من المطبوع حتى يُحسم):</b><br />
      رصيد الحركة {m2(s.totals.balance)} ر.س، ومجموع الفواتير المفتوحة في دفترة {m2(s.totals.open)} ر.س — الفرق {m2(Math.abs(s.totals.unallocated))} ر.س.
      {s.totals.unallocated > 0 && s.unbacked.length > 0 && <><br />فواتير تعدّها دفترة مسددة ولا يظهر لها سند قبض في البرنامج (المجموع {m2(s.totals.unbacked)} ر.س):
        <ul style={{ margin: "4px 0", paddingRight: 18 }}>{s.unbacked.map(u => <li key={u.id}>فاتورة <span dir="ltr">{u.no}</span> بتاريخ {dmy(u.date)}: {m2(u.amount)} ر.س</li>)}</ul></>}
      {s.excluded.length > 0 && <>دفعات للعميل في دفترة لم تُحسب في الكشف (غير مكتملة أو تطبيق لرصيده الدائن) — مجموعها {m2(s.excluded.reduce((t, x) => t + x.amount, 0))} ر.س:
        <ul style={{ margin: "4px 0", paddingRight: 18 }}>{s.excluded.map(x => <li key={x.id}>{dmy(x.date)}: {m2(x.amount)} ر.س · الحالة «{x.status || "—"}»{x.method ? ` · ${x.method}` : ""}{x.invoice_no ? ` · على فاتورة ${x.invoice_no}` : ""}</li>)}</ul></>}
      {s.other_cards.length > 0 && <>يوجد في دفترة {s.other_cards.length} بطاقة عميل أخرى بالاسم نفسه ({s.other_cards.map(c => `رقم ${c.id}: ${c.invoices} فاتورة`).join("، ")}) — قد تكون الدفعات مسجّلة عليها.<br /></>}
      <b>العلاج في دفترة:</b> {s.totals.unallocated > 0 ? "سجّل سند القبض الناقص على العميل نفسه واربطه بالفاتورة، أو انقل الدفعة من البطاقة الأخرى، أو ألغِ علامة «مدفوعة» عن الفاتورة إن لم تُدفع فعلاً" : "اربط الدفعة غير المربوطة بالفاتورة المفتوحة"} — ثم «حدّث من دفترة» وأعد فتح الكشف.
    </div>}

    <div className="sheet">
      {/* letterhead: logo, and the company's details in small type */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo-full.png" alt="Elite Skin" style={{ height: "16mm", width: "auto" }} />
        <div style={{ textAlign: "left", fontSize: "7.5pt", color: C.muted, lineHeight: 1.75 }}>
          <div style={{ fontSize: "9pt", fontWeight: 600, color: C.ink }}>{coName}</div>
          {co.name_en && <div dir="ltr">{co.name_en}</div>}
          {co.vat && <div>الرقم الضريبي <span dir="ltr">{co.vat}</span></div>}
          {co.cr && <div>السجل التجاري <span dir="ltr">{co.cr}</span></div>}
          {co.address && <div>{co.address}</div>}
          {(co.phone || co.email) && <div dir="ltr">{[co.phone, co.email].filter(Boolean).join("  ·  ")}</div>}
        </div>
      </div>

      <h1 style={{ fontSize: "18pt", color: C.navy, marginTop: "12mm" }}>كشف حساب</h1>

      {/* to whom, and the statement's details */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 20, marginTop: 14, paddingBottom: 14, borderBottom: `1px solid ${C.line}` }}>
        <div>
          <div className="k">{isC ? "العميل" : "المورد"}</div>
          <div style={{ fontSize: "12pt", fontWeight: 600, marginTop: 1 }}>{name}</div>
          <div className="k">{[cityRow.rows[0]?.city, s.party_ids[0] ? `رقم الحساب ${s.party_ids[0]}` : ""].filter(Boolean).join("  ·  ")}</div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "auto auto", columnGap: 14, rowGap: 2, fontSize: "8.5pt" }}>
          <span className="k">رقم الكشف</span><span dir="ltr" style={{ textAlign: "right" }}>{refNo}</span>
          <span className="k">تاريخ الإصدار</span><span>{dmy(today)}</span>
          <span className="k">الفترة</span><span>{from ? dmy(from) : "من بداية التعامل"} – {dmy(asOf)}</span>
        </div>
      </div>

      {/* the figures: the movement on the right, the balance standing out on the left */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 20, marginTop: 18 }}>
        <div style={{ display: "flex", gap: 28 }}>
          {tiles.map(([l, v]) => <div key={l}><div className="k">{l}</div><div className="n" style={{ fontSize: "10.5pt", textAlign: "right", marginTop: 2 }}>{m2(v)}</div></div>)}
        </div>
        <div style={{ textAlign: "left" }}>
          <div className="k">{closeLabel} حتى {dmy(asOf)}</div>
          <div className="n" style={{ fontSize: "19pt", fontWeight: 600, color: C.navy, lineHeight: 1.25 }}>{m2(Math.abs(closing))} <span style={{ fontSize: "9pt", fontWeight: 400, color: C.muted }}>ر.س</span></div>
        </div>
      </div>

      <div className="sec">حركة الحساب</div>
      <table><thead><tr><th style={{ width: "19mm" }}>التاريخ</th><th>البيان</th><th>المرجع</th><th className="n">مدين</th><th className="n">دائن</th><th className="n">الرصيد</th></tr></thead>
        <tbody>
          {from && <tr><td className="soft">{dmy(from)}</td><td colSpan={4} className="soft">رصيد افتتاحي</td><td className="n">{bal(p.opening)}</td></tr>}
          {p.lines.map((l, i) => <tr key={i}>
            <td className="n soft" style={{ textAlign: "right" }}>{dmy(l.date)}</td><td>{text(l)}</td><td dir="ltr" className="soft" style={{ textAlign: "right" }}>{refOf(l)}</td>
            <td className="n">{l.debit ? m2(l.debit) : ""}</td><td className="n">{l.credit ? m2(l.credit) : ""}</td>
            <td className="n" style={{ fontWeight: 500 }}>{bal(l.balance)}</td></tr>)}
          {!p.lines.length && <tr><td colSpan={6} className="soft" style={{ textAlign: "center", padding: 18 }}>لا توجد حركة خلال الفترة.</td></tr>}
        </tbody>
        <tfoot><tr><td colSpan={3}>الإجمالي <span className="soft" style={{ fontWeight: 400 }}>· {p.lines.length} حركة</span></td><td className="n">{m2(p.debit)}</td><td className="n">{m2(p.credit)}</td><td className="n" style={{ color: C.navy }}>{bal(closing)}</td></tr></tfoot>
      </table>

      {showOpen && <div style={{ breakInside: "avoid-page" }}>
        <div className="sec">الفواتير غير المسددة</div>
        <table><thead><tr><th>رقم الفاتورة</th><th>التاريخ</th><th>الاستحقاق</th><th>الحالة</th><th className="n">المتبقي</th></tr></thead>
          <tbody>{[...s.open].sort((a, b) => a.date.localeCompare(b.date)).map(o => <tr key={o.id}><td dir="ltr" style={{ textAlign: "right" }}>{o.no}</td><td className="soft">{dmy(o.date)}</td><td className="soft">{dmy(o.due)}</td>
            <td style={{ color: o.days_late ? C.red : C.muted }}>{o.days_late ? `متأخرة ${o.days_late} يوماً` : "لم يحن موعدها"}</td><td className="n">{m2(o.unpaid)}</td></tr>)}</tbody>
          <tfoot><tr><td colSpan={4}>الإجمالي <span className="soft" style={{ fontWeight: 400 }}>· {s.open.length} فاتورة</span></td><td className="n">{m2(s.totals.open)}</td></tr></tfoot></table>
        <div style={{ display: "flex", gap: 24, marginTop: 12, fontSize: "8pt" }}>
          {([["لم يحن موعده", ag.current], ["1–30 يوماً", ag.d30], ["31–60 يوماً", ag.d60], ["61–90 يوماً", ag.d90], ["أكثر من 90 يوماً", ag.over]] as Array<[string, number]>).map(([l, v], i) =>
            <div key={l}><div className="k">{l}</div><div className="n" style={{ textAlign: "right", color: v && i >= 3 ? C.red : v ? C.ink : C.muted }}>{v ? m2(v) : "—"}</div></div>)}
        </div>
      </div>}

      <div style={{ breakInside: "avoid-page" }}>
        {isC && owes && (co.iban || co.bank) && <>
          <div className="sec">بيانات السداد</div>
          <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 16, rowGap: 3, fontSize: "9pt" }}>
            <span className="k">اسم الحساب</span><span>{co.account_name || coName}</span>
            {co.bank && <><span className="k">البنك</span><span>{co.bank}</span></>}
            {co.iban && <><span className="k">الآيبان</span><span dir="ltr" style={{ textAlign: "right", letterSpacing: ".05em" }}>{co.iban}</span></>}
          </div></>}

        {!gap && <p style={{ marginTop: 26, fontSize: "8.5pt", color: C.muted, lineHeight: 1.8 }}>
          يُرجى مراجعة هذا الكشف ومطابقته، وإبلاغ الإدارة المالية كتابياً بأي ملاحظة خلال 15 يوماً من تاريخ الإصدار. وبانقضائها دون ملاحظات يُعدّ الرصيد الظاهر أعلاه صحيحاً ومطابقاً.
        </p>}

        {!gap && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 36, marginTop: 30, fontSize: "8.5pt" }}>
          <div style={{ display: "flex", flexDirection: "column", height: "34mm" }}>
            <div style={{ fontWeight: 600 }}>{coName} — الإدارة المالية</div>
            <div className="k" style={{ marginTop: 2 }}>{co.signer || " "}</div>
            <div style={{ borderBottom: `1px solid ${C.line}`, marginTop: "auto" }} />
            <div className="k" style={{ marginTop: 4 }}>التوقيع والختم</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", height: "34mm" }}>
            <div style={{ fontWeight: 600 }}>مصادقة {isC ? "العميل" : "المورد"}</div>
            <div className="k" style={{ marginTop: 2 }}>نصادق على صحة الرصيد البالغ <span dir="ltr" style={{ color: C.ink }}>{m2(Math.abs(closing))}</span> ر.س{side(closing) ? ` (${side(closing)})` : ""} حتى {dmy(asOf)}.</div>
            <div style={{ borderBottom: `1px solid ${C.line}`, marginTop: "auto" }} />
            <div className="k" style={{ marginTop: 4 }}>الاسم والتوقيع والختم</div>
          </div>
        </div>}

        <div style={{ marginTop: 28, fontSize: "7pt", color: C.muted, display: "flex", justifyContent: "space-between", gap: 10 }}>
          <span>المبالغ بالريال السعودي شاملة ضريبة القيمة المضافة</span>
          <span dir="ltr" style={{ whiteSpace: "nowrap" }}>{refNo}</span>
        </div>
      </div>
    </div>
  </div>;
}
