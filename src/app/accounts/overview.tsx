"use client";
import type { Tab } from "./AccountsHub";
import type { CardId, Headline, OverviewCard, Tone } from "@/lib/overview";
import type { OverviewData } from "@/lib/overview-data";

const CHIP: Record<Tone, string> = { good: "bg-emerald-50 text-emerald-800", warn: "bg-orange-50 text-orange-800", bad: "bg-red-50 text-red-800", plain: "bg-[var(--bg)] text-[var(--ink-soft)]" };
/** The section each card opens; coverage lives in «الميدان». */
const OPENS: Record<Exclude<CardId, "coverage">, Tab> = { sales: "pnl", margin: "pnl", expenses: "expenses", customers: "clients", products: "products", reps: "commissions", samples: "samples" };

/** «نظرة على الشركة»: the month's headline and eight cards, each opening its section. */
export function Overview({ data, go }: { data: OverviewData; go: (t: Tab) => void }) {
  return <section aria-labelledby="overview-title" className="space-y-5">
    <Hero h={data.headline} />
    <div>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 id="overview-title" className="text-[16px] font-bold text-[var(--navy)]">نظرة على الشركة</h3>
        <span className="text-[12.5px] text-[var(--muted)]">كل بطاقة تفتح قسمها</span></div>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {data.cards.map(c => <Card key={c.id} c={c} go={go} href={c.id === "coverage" ? data.coverage_url : null} />)}
      </div>
    </div>
  </section>;
}

function Hero({ h }: { h: Headline }) {
  const C = 2 * Math.PI * 44;
  return <div className="flex flex-wrap items-center gap-x-8 gap-y-5 rounded-[20px] px-6 py-6 text-white sm:px-8" style={{ background: "linear-gradient(135deg, #123755, #09233d)" }}>
    <div className="min-w-0 flex-[1_1_320px]">
      <div className="text-[13px] text-[#80bbd9]">الشهر حتى اليوم: {h.day} من {h.days}</div>
      <p className="mt-1.5 text-[24px] font-bold leading-snug sm:text-[30px]">{h.title}</p>
      {(h.push || h.support) && <div className="mt-3 space-y-1 text-[14px] text-white/90">
        {h.push && <p><span className="font-semibold text-[#80bbd9]">أكبر دافع:</span> {h.push}</p>}
        {h.support && <p><span className="font-semibold text-[#dcc08e]">يحتاج إلى دعم:</span> {h.support}</p>}
      </div>}
      {h.note && <p className="mt-3 text-[12.5px] text-white/75">{h.note}</p>}
    </div>
    {h.pct !== null && <div className="relative h-[116px] w-[116px] shrink-0" role="img" aria-label={`${h.pct}% من هدف الشهر`}>
      <svg viewBox="0 0 104 104" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="52" cy="52" r="44" fill="none" stroke="rgba(255,255,255,.16)" strokeWidth="8" />
        {h.pct > 0 && <circle cx="52" cy="52" r="44" fill="none" stroke="#c8a56a" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${Math.min(1, h.pct / 100) * C} ${C}`} />}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center"><b className="text-[24px] tabular-nums leading-none">{h.pct}%</b><span className="mt-1 text-[11.5px] text-white/80">من الهدف</span></div>
    </div>}
  </div>;
}

function Card({ c, go, href }: { c: OverviewCard; go: (t: Tab) => void; href: string | null }) {
  const box = "flex min-w-0 flex-col rounded-2xl border border-[var(--border)] bg-[var(--card)] px-[18px] py-4 text-right transition";
  const live = `${box} hover:border-[var(--navy)] hover:shadow-[0_4px_16px_rgba(9,35,61,.08)]`;
  const body = <>
    <span className="flex w-full items-start justify-between gap-2"><span className="shrink-0 text-[13px] font-semibold text-[var(--muted)]">{c.label}</span>
      {c.chip && <span title={c.chip.text} className={`min-w-0 truncate rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${CHIP[c.chip.tone]}`}>{c.chip.text}</span>}</span>
    <span className="mt-1.5 block text-[26px] font-bold leading-tight tabular-nums text-[var(--navy)]"><span dir="ltr">{c.value ?? "—"}</span> {c.value !== null && c.unit && <span className="text-[13px] font-medium text-[var(--muted)]">{c.unit}</span>}</span>
    <span className="mt-1 block min-h-[2.8em] text-[12.5px] text-[var(--muted)]">{c.sub}</span>
    <Trend values={c.trend} />
    <span className="mt-2 block text-[11.5px] text-[var(--muted)]">{c.source}</span>
  </>;
  if (c.id === "coverage") return href ? <a href={href} target="_blank" rel="noreferrer" className={live}>{body}</a> : <div className={box}>{body}</div>;
  const tab = OPENS[c.id];
  return <button type="button" onClick={() => go(tab)} className={live}>{body}</button>;
}

/** The recent direction, read right to left like the page: the newest point is on the left, marked. */
function Trend({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="mt-auto block h-[30px]" aria-hidden="true" />;
  const lo = Math.min(...values), hi = Math.max(...values), w = 200, y = (v: number) => hi === lo ? 15 : 26 - (v - lo) / (hi - lo) * 22;
  const pts = values.map((v, i) => [w - 5 - i / (values.length - 1) * (w - 10), y(v)] as const), end = pts[pts.length - 1];
  return <span className="mt-auto block pt-2" aria-hidden="true"><svg width="100%" height="30" viewBox={`0 0 ${w} 30`} preserveAspectRatio="none">
    <polyline points={pts.map(p => p.join(",")).join(" ")} fill="none" stroke="#80bbd9" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    <line x1={end[0]} x2={end[0]} y1={end[1]} y2={end[1]} stroke="var(--navy)" strokeWidth="7" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
  </svg></span>;
}
