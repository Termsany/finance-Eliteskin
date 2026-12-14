import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { riyadhToday } from "@/lib/finance";
import { summarize, supplierLetter, lineAmount, type OffsetRow } from "@/lib/offsets";
import { loadOrders } from "@/lib/offsets-data";
import { getCompany } from "@/lib/statement-data";
import PrintBar from "../../collections/PrintBar";

export const dynamic = "force-dynamic";
const C = { ink: "#1f2a37", muted: "#7b8794", navy: "#073259", line: "#d7dde4", hair: "#eef1f4", soft: "#f6f8fa" };
const m2 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** One group of orders, each followed by its items. */
function Orders({ list, title, note, earlier }: { list: OffsetRow[]; title: string; note: string; earlier?: boolean }) {
  return !list.length ? null : <>
  <div className="sec">{title}</div>
  <div className="k" style={{ marginTop: -4, marginBottom: 6 }}>{note}</div>
  <table>
    <thead><tr><th style={{ width: "17%" }}>التاريخ</th><th>العميل</th><th style={{ width: "18%" }}>فاتورتكم</th><th className="n" style={{ width: "18%" }}>{earlier ? "المتبقي" : "الفرق المستحق"}</th></tr></thead>
    <tbody>{list.map(r => [
      <tr key={r.id} className="o"><td>{dmy(r.order_date)}</td><td style={{ fontWeight: 600 }}>{r.client}</td><td dir="ltr" style={{ textAlign: "right" }}>{r.ref || "—"}</td>
        <td className="n" style={{ fontWeight: 600 }}>{m2(r.open)}</td></tr>,
      <tr key={`${r.id}i`} className="it"><td colSpan={4}>
        <table><tbody>{r.items.map((it, j) => <tr key={j}>
          <td>{it.item}</td>
          <td className="n" style={{ width: "34%" }}>{it.qty} × ({m2(it.client_price)} − {m2(it.my_price)})</td>
          <td className="n" style={{ width: "18%" }}>{m2(lineAmount(it))}</td></tr>)}
          {earlier && <tr><td className="soft">خُصم سابقاً {m2(r.settled_amount ?? 0)} من أصل {m2(r.amount)}{r.settled_at ? ` بتاريخ ${dmy(r.settled_at)}` : ""}</td><td /><td /></tr>}
        </tbody></table></td></tr>,
    ]).flat()}</tbody>
  </table>
</>;
}

/** Supplier-facing letter (A4, company letterhead): the price differences one supplier should deduct from our account. */
export default async function SupplierOffsetLetter({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const u = await getCurrentUser(); if (!u || u.role !== "admin" || u.manager) redirect("/login");
  const sp = await searchParams;
  const id = /^\d{1,15}$/.test(sp.id || "") ? Number(sp.id) : null, asked = (sp.name || "").trim().slice(0, 300);
  if (!id && !asked) redirect("/?tab=suppliers");
  const today = riyadhToday();
  const [orders, co] = await Promise.all([loadOrders(), getCompany()]);
  const { rows } = summarize(orders, today);
  // a linked order carries Daftra's current name, so prefer it over the name in the link
  const name = (id && rows.find(r => r.supplier_id === id)?.supplier) || asked;
  const l = supplierLetter(rows, { id, name });
  const coName = co.name || "Elite Skin";
  const refNo = `ES-O${id ?? 0}-${today.replace(/-/g, "")}`;

  return <div dir="rtl" className="report-root">
    <style>{`
      .report-root { background: #e9eef0; min-height: 100vh; padding: 24px 12px; color: ${C.ink}; }
      .sheet { background: #fff; width: 210mm; min-height: 297mm; margin: 0 auto; padding: 14mm 15mm 16mm; box-shadow: 0 10px 40px rgba(0,0,0,.12); font-family: 'IBM Plex Sans Arabic', system-ui, sans-serif; font-size: 9pt; line-height: 1.6; }
      .sheet table { width: 100%; border-collapse: collapse; }
      .sheet th { color: ${C.muted}; font-weight: 600; font-size: 8pt; text-align: right; padding: 5px 6px; border-bottom: 1px solid ${C.line}; }
      .sheet td { padding: 6px 6px; text-align: right; vertical-align: top; }
      .sheet tr.o td { border-top: 1px solid ${C.hair}; padding-top: 8px; }
      .sheet tr.it > td { padding: 0 6px 6px; }
      .sheet tr.it td td { padding: 1px 6px; font-size: 8pt; color: ${C.muted}; }
      .sheet tr { break-inside: avoid; }
      .sheet .n { font-variant-numeric: tabular-nums; text-align: left; direction: ltr; white-space: nowrap; }
      .sheet .sec { font-size: 9.5pt; font-weight: 700; color: ${C.navy}; margin: 22px 0 8px; }
      .sheet .k { color: ${C.muted}; font-size: 8pt; }
      .sheet .soft { color: ${C.muted}; }
      @page { size: A4; margin: 14mm 15mm 16mm;
        @bottom-right { content: "${coName.replace(/["\\]/g, "")} · ${refNo}"; font-family: 'IBM Plex Sans Arabic', sans-serif; font-size: 7pt; color: ${C.muted}; }
        @bottom-left { content: counter(page) " / " counter(pages); font-family: 'IBM Plex Sans Arabic', sans-serif; font-size: 7pt; color: ${C.muted}; } }
      @media print { html, body { background: #fff !important; } .report-root { background: #fff; padding: 0; } .sheet { box-shadow: none; margin: 0; width: auto; min-height: auto; padding: 0; } .no-print { display: none !important; } }
      @media (max-width: 820px) { .sheet { width: 100%; padding: 18px; } }
    `}</style>
    <PrintBar back="/?tab=suppliers" auto={false} />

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

      <h1 style={{ fontSize: "17pt", color: C.navy, marginTop: "12mm", marginBottom: 0 }}>طلب خصم فروق الأسعار</h1>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 20, marginTop: 14, paddingBottom: 14, borderBottom: `1px solid ${C.line}` }}>
        <div>
          <div className="k">إلى السادة</div>
          <div style={{ fontSize: "12pt", fontWeight: 600, marginTop: 1 }}>{name || "—"}</div>
          {id && <div className="k">رقم الحساب {id}</div>}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "auto auto", columnGap: 14, rowGap: 2, fontSize: "8.5pt" }}>
          <span className="k">رقم الطلب</span><span dir="ltr" style={{ textAlign: "right" }}>{refNo}</span>
          <span className="k">تاريخ الإصدار</span><span>{dmy(today)}</span>
        </div>
      </div>

      {!l.totals.all ? <p style={{ marginTop: 24 }}>لا توجد فروق أسعار مستحقة لنا لديكم حتى تاريخه.</p> : <>
        <p style={{ marginTop: 16 }}>
          تحية طيبة، وبعد،<br />
          نفيدكم بأن المبالغ الواردة أدناه تمثل فروق الأسعار المستحقة لنا عن فواتيركم لعملائنا، وهي الفرق بين سعر البيع للعميل والسعر المتفق عليه معنا لكل صنف.
          {l.totals.now > 0 && " ونرجو التكرم بخصم المبلغ المطلوب خصمه الآن من رصيد حسابنا لديكم، وموافاتنا بما يفيد ذلك."}
        </p>

        {/* the totals first: what to deduct now, and what follows once collected */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 14 }}>
          {([["المطلوب خصمه الآن", l.totals.now, true], ["يُستحق بعد تحصيلكم من العملاء", l.totals.later, false], ["الإجمالي", l.totals.all, false]] as Array<[string, number, boolean]>).map(([t, v, main]) =>
            <div key={t} style={{ border: `1px solid ${main ? C.navy : C.line}`, background: main ? C.soft : "#fff", borderRadius: 8, padding: "8px 10px" }}>
              <div className="k">{t}</div>
              <div className="n" style={{ textAlign: "right", fontSize: main ? "13pt" : "11pt", fontWeight: 700, color: main ? C.navy : C.ink }}>{m2(v)} <span style={{ fontSize: "8pt", fontWeight: 400 }}>ر.س</span></div>
            </div>)}
        </div>

        <Orders list={l.collected} title={`فواتير حصّلتموها من العملاء — المطلوب خصمه: ${m2(l.totals.collected)} ر.س`} note="الفرق لكل صنف = الكمية × (سعر العميل − السعر المتفق عليه معنا)" />
        <Orders earlier list={l.earlier} title={`متبقٍّ من مقاصات سابقة: ${m2(l.totals.earlier)} ر.س`} note="مقاصات خُصم منها أقل من المستحق، والمتبقي مطلوب خصمه الآن" />
        <Orders list={l.printed} title={`فواتير لم تُحصَّل بعد — للعلم: ${m2(l.totals.later)} ر.س`} note="تُخصم بعد تحصيلكم قيمتها من العملاء" />

        <div style={{ breakInside: "avoid-page" }}>
          <p style={{ marginTop: 24, fontSize: "8.5pt", color: C.muted, lineHeight: 1.8 }}>
            يُرجى مراجعة هذا البيان وإبلاغنا كتابياً بأي ملاحظة خلال 15 يوماً من تاريخ الإصدار.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 36, marginTop: 24, fontSize: "8.5pt" }}>
            <div style={{ display: "flex", flexDirection: "column", height: "34mm" }}>
              <div style={{ fontWeight: 600 }}>{coName} — الإدارة المالية</div>
              <div className="k" style={{ marginTop: 2 }}>{co.signer || " "}</div>
              <div style={{ borderBottom: `1px solid ${C.line}`, marginTop: "auto" }} />
              <div className="k" style={{ marginTop: 4 }}>التوقيع والختم</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", height: "34mm" }}>
              <div style={{ fontWeight: 600 }}>إقرار المورد</div>
              <div className="k" style={{ marginTop: 2 }}>نقرّ بخصم مبلغ <span dir="ltr" style={{ color: C.ink }}>{m2(l.totals.now)}</span> ر.س من حساب {coName} لدينا.</div>
              <div style={{ borderBottom: `1px solid ${C.line}`, marginTop: "auto" }} />
              <div className="k" style={{ marginTop: 4 }}>الاسم والتوقيع والختم</div>
            </div>
          </div>
        </div>
      </>}

      <div style={{ marginTop: 28, fontSize: "7pt", color: C.muted, display: "flex", justifyContent: "space-between", gap: 10 }}>
        <span>المبالغ بالريال السعودي</span>
        <span dir="ltr" style={{ whiteSpace: "nowrap" }}>{refNo}</span>
      </div>
    </div>
  </div>;
}
