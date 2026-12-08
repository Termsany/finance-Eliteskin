import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { riyadhToday } from "@/lib/finance";
import { query } from "@/lib/db";
import { addMonths } from "@/lib/fmt";
import { loadPartnersReport, type PartnersReport } from "@/lib/partners-report-data";
import PrintBar from "./PrintBar";
import Note from "./Note";

export const dynamic = "force-dynamic";
const k = (n: number | null | undefined) => n === null || n === undefined ? "—" : Math.round(n).toLocaleString("en-US");
const C = { ink: "#1a2533", muted: "#5f6b7a", navy: "#09233d", sky: "#80bbd9", red: "#b42318", amber: "#b7791f", green: "#1e7a5a", border: "#e9e5dc", soft: "#f0f7fb" };
const SEL = /^20\d\d-(0[1-9]|1[0-2])$/;

const Delta = ({ d, label, inverse = false }: { d: number | null; label: string; inverse?: boolean }) => d === null ? null
  : <div style={{ fontSize: "8.5pt", color: d === 0 ? C.muted : (d > 0) !== inverse ? C.green : C.red, textAlign: "right" }}>{d > 0 ? "▲" : d < 0 ? "▼" : "="} {Math.abs(d)}% {label}</div>;
const H = ({ children }: { children: React.ReactNode }) => <b style={{ display: "block", fontSize: "12pt", margin: "14px 0 6px", color: C.navy }}>{children}</b>;

/** Six months of sales (bars) and net profit (line), drawn in SVG so it prints sharp. */
function Trend({ rows }: { rows: PartnersReport["trend"] }) {
  const W = 680, Hh = 150, pad = 26, n = Math.max(1, rows.length), bw = (W - pad * 2) / n;
  const max = Math.max(1, ...rows.map(r => r.sales), ...rows.map(r => r.net)), min = Math.min(0, ...rows.map(r => r.net));
  const y = (v: number) => pad + (Hh - pad * 2) * (max - v) / (max - min);
  const pts = rows.map((r, i) => `${W - pad - bw * i - bw / 2},${y(r.net)}`).join(" ");
  return <svg viewBox={`0 0 ${W} ${Hh}`} style={{ width: "100%", height: "auto" }}>
    <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} stroke={C.border} />
    {rows.map((r, i) => { const x = W - pad - bw * (i + 1) + bw * 0.2; return <g key={r.m}>
      <rect x={x} y={y(Math.max(0, r.sales))} width={bw * 0.6} height={Math.max(0, y(0) - y(Math.max(0, r.sales)))} rx={3} fill={C.sky} />
      <text x={x + bw * 0.3} y={Hh - 6} textAnchor="middle" fontSize="10" fill={C.muted}>{r.label.split(" ")[0]}</text>
      <text x={x + bw * 0.3} y={y(Math.max(0, r.sales)) - 4} textAnchor="middle" fontSize="9" fill={C.muted}>{k(r.sales / 1000)}k</text>
    </g>; })}
    <polyline points={pts} fill="none" stroke={C.navy} strokeWidth={2} />
    {rows.map((r, i) => <circle key={r.m} cx={W - pad - bw * i - bw / 2} cy={y(r.net)} r={3.5} fill={r.net < 0 ? C.red : C.navy} />)}
  </svg>;
}

function Lines({ title, rows, empty }: { title: string; rows: Array<{ name: string; profit: number; net: number; why?: string }>; empty: string }) {
  return <div><div style={{ fontSize: "9.5pt", fontWeight: 700, color: C.muted, marginBottom: 2 }}>{title}</div>
    <table><tbody>{rows.length ? rows.map(r => <tr key={r.name}><td>{r.name}</td><td className="n" style={{ color: C.muted }}>{k(r.net)}</td>
      <td className="n" style={{ fontWeight: 700, color: r.profit < 0 ? C.red : C.green }}>{k(r.profit)}</td></tr>)
      : <tr><td style={{ color: C.muted }}>{empty}</td></tr>}</tbody></table></div>;
}

/** The partners' monthly report (two A4 pages): the month at a glance, then where the money is. */
export default async function MonthReport({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await getCurrentUser())) redirect("/login");
  const sp = await searchParams;
  const today = riyadhToday();
  // in the first ten days of a month the report is usually for the month just closed
  const m = SEL.test(sp.m || "") ? sp.m! : Number(today.slice(8, 10)) <= 10 ? addMonths(today.slice(0, 7), -1) : today.slice(0, 7);
  const d = await loadPartnersReport(m);
  const sync = (await query<{ finished_at: string | null }>("SELECT finished_at::text FROM daftra_sync WHERE id=1").catch(() => ({ rows: [] }))).rows[0]?.finished_at;
  const fmt = (x: Date | string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Asia/Riyadh", ...o }).format(new Date(x));
  const g = d.goal, c = d.cash, cu = d.customers;
  const tiles: Array<{ l: string; v: number | null; color: string; sub?: React.ReactNode }> = [
    { l: "صافي المبيعات", v: d.kpi.sales.now, color: C.navy, sub: <><Delta d={d.kpi.sales.d_prev} label={`عن ${d.prev_label}`} /><Delta d={d.kpi.sales.d_year} label={`عن ${d.year_label}`} /></> },
    { l: "صافي الربح", v: d.kpi.net.now, color: d.kpi.net.now < 0 ? C.red : C.green, sub: <><Delta d={d.kpi.net.d_prev} label={`عن ${d.prev_label}`} /><Delta d={d.kpi.net.d_year} label={`عن ${d.year_label}`} /></> },
    { l: "الربح الحقيقي", v: d.kpi.real, color: (d.kpi.real ?? 0) < 0 ? C.red : C.green, sub: <div style={{ fontSize: "8.5pt", color: C.muted }}>ما تركته المبيعات بعد البضاعة والعينات والعمولات والحوافز وتكلفة التأخير، قبل المصروفات العامة</div> },
    { l: "الرصيد في البنك اليوم", v: d.kpi.cash, color: C.navy, sub: <div style={{ fontSize: "8.5pt", color: C.muted }}>الحد الآمن {k(c.floor)}</div> },
  ];
  const ages: Array<[string, number]> = [["1 – 30 يوماً", cu.ages.d30], ["31 – 60", cu.ages.d60], ["61 – 90", cu.ages.d90], ["أكثر من 90", cu.ages.over]];

  const head = (page: number) => <>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16 }}>
      <div>
        <div style={{ fontSize: "10pt", fontWeight: 600, color: C.navy }}>Elite Skin · تقرير الشركاء</div>
        <h1 style={{ fontSize: page === 1 ? "20pt" : "15pt", fontWeight: 800, margin: "4px 0" }}>{page === 1 ? `التقرير الشهري — ${d.label}` : `أين المال — ${d.label}`}</h1>
        {page === 1 && <div style={{ fontSize: "10pt", color: C.muted }}>مقارنةً بـ{d.prev_label}{d.kpi.sales.year !== null ? ` وبـ${d.year_label}` : ""}{d.partial ? ` · حتى ${d.end} (الشهر لم ينتهِ بعد)` : ""}</div>}
      </div>
      <div style={{ fontSize: "9pt", color: C.muted, textAlign: "left" }}>صفحة {page} من 2<br />طُبع في {fmt(new Date(), { dateStyle: "medium", timeStyle: "short" })}</div>
    </div>
    <div style={{ height: 2, background: C.navy, margin: "10px 0 12px" }} />
  </>;

  return <div dir="rtl" className="report-root">
    <style>{`
      .report-root { background: #e9eef0; min-height: 100vh; padding: 24px 12px; color: ${C.ink}; }
      .sheet { background: #fff; width: 210mm; min-height: 297mm; margin: 0 auto 16px; padding: 13mm 15mm; box-shadow: 0 10px 40px rgba(0,0,0,.12); font-family: 'IBM Plex Sans Arabic', system-ui, sans-serif; }
      .sheet table { width: 100%; border-collapse: collapse; font-size: 10pt; }
      .sheet th { background: ${C.soft}; color: ${C.muted}; font-weight: 600; font-size: 8.5pt; text-align: right; padding: 5px 8px; }
      .sheet td { padding: 5px 8px; border-bottom: 1px solid ${C.border}; text-align: right; }
      .sheet .n { font-variant-numeric: tabular-nums; text-align: left; }
      .box { background: ${C.soft}; border: 1px solid ${C.border}; border-radius: 10px; padding: 9px 12px; }
      .print-only { display: none; }
      @page { size: A4; margin: 0; }
      @media print { .report-root { background: #fff; padding: 0; } .sheet { box-shadow: none; margin: 0; width: auto; min-height: auto; break-after: page; } .sheet:last-child { break-after: auto; } .no-print { display: none !important; } .print-only { display: block; } }
      @media (max-width: 820px) { .sheet { width: 100%; padding: 18px; } }
    `}</style>
    <PrintBar back="/" auto={false}>
      <span style={{ display: "flex", gap: 6, fontSize: 12.5, fontWeight: 700 }}>
        <a href={`?m=${addMonths(m, -1)}`} style={{ color: "#09233d" }}>‹ الشهر السابق</a>
        {m < today.slice(0, 7) && <a href={`?m=${addMonths(m, 1)}`} style={{ color: "#09233d" }}>الشهر التالي ›</a>}
      </span>
    </PrintBar>

    <div className="sheet">
      {head(1)}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
        {tiles.map(t => <div key={t.l} className="box">
          <div style={{ fontSize: "9pt", fontWeight: 600, color: C.muted }}>{t.l}</div>
          <div className="n" style={{ fontSize: "15pt", fontWeight: 800, color: t.color, textAlign: "right" }}>{k(t.v)}</div>{t.sub}</div>)}
      </div>

      <H>الهدف</H>
      {g ? <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <div className="box"><div style={{ fontSize: "9pt", color: C.muted }}>ربح {d.label} مقابل هدفه</div>
          <div style={{ fontSize: "13pt", fontWeight: 800 }}><span style={{ color: (g.month.actual ?? 0) >= g.month.target ? C.green : C.red }}>{k(g.month.actual)}</span> <span style={{ fontSize: "10pt", color: C.muted }}>من {k(g.month.target)}</span></div>
          <div style={{ fontSize: "8.5pt", color: C.muted }}>هدف مبيعات الشهر {k(g.month.sales_target)}</div></div>
        <div className="box"><div style={{ fontSize: "9pt", color: C.muted }}>هدف السنة {k(g.total)}</div>
          <div style={{ fontSize: "13pt", fontWeight: 800 }}>تحقق {k(g.ytd.actual)} <span style={{ fontSize: "10pt", color: C.muted }}>{g.ytd.pct !== null ? `(${g.ytd.pct}%)` : ""}</span></div>
          <div style={{ fontSize: "8.5pt", color: g.ytd.actual >= g.ytd.target ? C.green : C.red }}>المفترض حتى نهاية الشهر {k(g.ytd.target)} · المتبقي من السنة {k(g.left)}</div></div>
      </div> : <div style={{ fontSize: "10pt", color: C.muted }}>لا يوجد هدف ربح معتمد لهذا الشهر.</div>}

      <H>آخر ستة أشهر <span style={{ fontSize: "8.5pt", fontWeight: 400, color: C.muted }}>— الأعمدة: صافي المبيعات · الخط: صافي الربح</span></H>
      <Trend rows={d.trend} />

      <H>قائمة الدخل</H>
      <table><thead><tr><th>البند</th><th className="n">{d.label.split(" ")[0]}</th><th className="n">{d.prev_label.split(" ")[0]}</th><th className="n">التغيّر</th></tr></thead>
        <tbody>{d.pnl.map(r => { const bold = r.label === "صافي الربح" || r.label === "مجمل الربح";
          return <tr key={r.label}><td style={{ fontWeight: bold ? 800 : 400 }}>{r.label}</td>
            <td className="n" style={{ fontWeight: bold ? 800 : 600, color: bold && r.now < 0 ? C.red : C.ink }}>{k(r.now)}</td>
            <td className="n" style={{ color: C.muted }}>{k(r.before)}</td>
            <td className="n" style={{ color: !r.d ? C.muted : (r.d > 0) !== r.inverse ? C.green : C.red }}>{r.d === null ? "—" : `${r.d > 0 ? "+" : ""}${r.d}%`}</td></tr>; })}</tbody>
      </table>
      {d.kpi.gross_margin !== null && <div style={{ fontSize: "8.5pt", color: C.muted, marginTop: 4 }}>هامش مجمل الربح {d.kpi.gross_margin}%</div>}

      <H>ملاحظة الإدارة</H>
      <Note m={d.m} initial={d.note} />
    </div>

    <div className="sheet">
      {head(2)}
      <H>السيولة</H>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <table><tbody>
          <tr><td>الرصيد في البنك اليوم</td><td className="n" style={{ fontWeight: 800 }}>{k(c.balance)}</td></tr>
          <tr><td>أدنى رصيد متوقع{c.lowest ? ` (${c.lowest.label})` : ""}</td><td className="n" style={{ fontWeight: 700, color: c.lowest && c.lowest.balance < c.floor ? C.red : C.ink }}>{k(c.lowest?.balance)}</td></tr>
          <tr><td>الحد الآمن</td><td className="n" style={{ color: C.muted }}>{k(c.floor)}</td></tr>
          <tr><td colSpan={2} style={{ color: c.below ? C.red : C.green, fontWeight: 700 }}>{c.below ? `ينزل الرصيد عن الحد الآمن في ${c.below.label}` : "يبقى الرصيد فوق الحد الآمن في أشهر التوقع"}</td></tr>
        </tbody></table>
        <div><table><thead><tr><th>مشتريات خطة الشراء</th><th className="n">القيمة</th></tr></thead><tbody>
          {c.buying.map(b => <tr key={b.label}><td>{b.label}</td><td className="n">{k(b.total)}</td></tr>)}
        </tbody></table>
          {c.season && <div style={{ fontSize: "9pt", color: C.navy, marginTop: 4 }}>{c.season.label} يبدأ {c.season.start}: تطلب الخطة قبله ما قيمته {k(c.season.total)}.</div>}</div>
      </div>

      <H>العملاء</H>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <table><tbody>
          <tr><td>المستحق على العملاء اليوم</td><td className="n" style={{ fontWeight: 800 }}>{k(cu.ar)}</td></tr>
          <tr><td>المحصَّل في {d.label}</td><td className="n" style={{ color: C.green, fontWeight: 700 }}>{k(cu.collected)}</td></tr>
          {cu.required !== null && <tr><td>المطلوب تحصيله هذا الشهر (المتأخر وما يستحق)</td><td className="n">{k(cu.required)}</td></tr>}
          <tr><td>المتأخر منه</td><td className="n" style={{ color: C.red, fontWeight: 700 }}>{k(cu.ages.total)}</td></tr>
          {ages.map(([l, v]) => <tr key={l}><td style={{ paddingRight: 20, color: C.muted }}>{l}</td><td className="n" style={{ color: C.muted }}>{k(v)}</td></tr>)}
        </tbody></table>
        <div><div style={{ fontSize: "9.5pt", fontWeight: 700, color: C.muted, marginBottom: 2 }}>أكبر المتأخرين</div>
          <table><tbody>{cu.late.length ? cu.late.map(x => <tr key={x.party}><td>{x.party}</td><td className="n" style={{ color: C.muted }}>{x.oldest} يوماً</td><td className="n" style={{ fontWeight: 700, color: C.red }}>{k(x.overdue)}</td></tr>)
            : <tr><td style={{ color: C.green }}>لا يوجد متأخر</td></tr>}</tbody></table></div>
      </div>

      <H>الربح الحقيقي في {d.label} <span style={{ fontSize: "8.5pt", fontWeight: 400, color: C.muted }}>— المبيعات، ثم ما تركته بعد التكاليف المرتبطة بالبيع</span></H>
      {d.real ? <>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <Lines title="أعلى العملاء ربحاً" rows={d.real.clients.best} empty="—" />
          <Lines title="أعلى الأصناف ربحاً" rows={d.real.products.best} empty="—" />
          <Lines title="عملاء بخسارة" rows={d.real.clients.loss} empty="لا يوجد" />
          <Lines title="أصناف بخسارة" rows={d.real.products.loss} empty="لا يوجد" />
        </div>
        <div style={{ marginTop: 8 }}><Lines title="المندوبون" rows={d.real.reps} empty="—" /></div>
      </> : <div style={{ fontSize: "10pt", color: C.muted }}>تعذر حساب الربح الحقيقي.</div>}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div><H>العمولات{d.commissions && d.commissions.months > 1 ? " (الربع)" : ""}</H>
          {d.commissions && d.commissions.rows.length ? <table><thead><tr><th>المندوب</th><th className="n">التحقيق</th><th className="n">العمولة</th></tr></thead><tbody>
            {d.commissions.rows.map(r => <tr key={r.rep}><td>{r.rep}</td><td className="n">{r.pct === null ? "—" : `${r.pct}%`}</td><td className="n" style={{ fontWeight: 700 }}>{k(r.commission)}</td></tr>)}
            <tr><td style={{ fontWeight: 800 }}>الإجمالي{d.commissions.state !== "closed" ? " (الفترة لم تُغلق)" : ""}</td><td /><td className="n" style={{ fontWeight: 800 }}>{k(d.commissions.total)}</td></tr>
          </tbody></table> : <div style={{ fontSize: "10pt", color: C.muted }}>لا توجد أهداف أو مبيعات للمندوبين في هذه الفترة.</div>}
          {d.commissions && d.commissions.rows.length > 0 && d.commissions.total === 0 && <div style={{ fontSize: "8.5pt", color: C.muted, marginTop: 4 }}>لم يبلغ أحد أول شريحة، أو لم تُدخل شرائح العمولة بعد.</div>}</div>
        <div><H>المخزون اليوم</H>
          <table><tbody>
            <tr><td>قيمته بالتكلفة</td><td className="n" style={{ fontWeight: 800 }}>{k(d.stock.value)}</td></tr>
            <tr><td>يكفي</td><td className="n">{d.stock.cover === null ? "—" : `${d.stock.cover} شهر`}</td></tr>
            <tr><td>أصناف راكدة (لم تُبَع منذ 60 يوماً)</td><td className="n" style={{ color: d.stock.dead ? C.amber : C.muted }}>{d.stock.dead ? `${d.stock.dead} · ${k(d.stock.dead_value)}` : "لا يوجد"}</td></tr>
          </tbody></table></div>
      </div>

      <div style={{ marginTop: 14, paddingTop: 8, borderTop: `1px solid ${C.border}`, fontSize: "8.5pt", color: C.muted, lineHeight: 1.7 }}>
        الأرقام من دفترة{sync ? ` (آخر مزامنة ${fmt(sync, { dateStyle: "short", timeStyle: "short" })})` : ""} قبل الضريبة، بالريال. أرقام الشهر للشهر نفسه؛ أما السيولة والمستحقات والمخزون وخطة الشراء فكما هي اليوم ({d.today}).
        الربح الحقيقي يطرح من مجمل الربح العينات والعمولات وحوافز العيادات ومصروفات المندوبين وتكلفة تأخر التحصيل؛ أما الرواتب الثابتة والمصروفات العامة فتبقى في صافي الربح.
      </div>
    </div>
  </div>;
}
