"use client";
import type { Tab } from "./AccountsHub";
import type { CardId, OverviewCard, Tone } from "@/lib/overview";
import type { OverviewData } from "@/lib/overview-data";

const CHIP: Record<Tone, string> = { good: "bg-emerald-50 text-emerald-800", warn: "bg-orange-50 text-orange-800", bad: "bg-red-50 text-red-800", plain: "bg-[var(--bg)] text-[var(--ink-soft)]" };
/** The section each card opens; coverage lives in «الميدان». */
export const OPENS: Record<Exclude<CardId, "coverage">, Tab> = { sales: "pnl", margin: "pnl", expenses: "expenses", customers: "clients", products: "products", reps: "commissions", samples: "samples" };

/**
 * «نظرة على الشركة»: eight cards, each with its verdict and the line that explains it. A card opens its few details beside the page
 * (`peek`), and the full section is one step from there.
 */
export function Overview({ data, peek }: { data: OverviewData; peek: (c: OverviewCard) => void }) {
  return <section aria-labelledby="overview-title">
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 id="overview-title" className="text-[17px] font-bold text-[var(--navy)]">نظرة على الشركة هذا الشهر</h3>
      <span className="text-[12.5px] text-[var(--muted)]">كل بطاقة تفتح تفاصيلها هنا</span></div>
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
      {data.cards.map(c => <button key={c.id} type="button" onClick={() => peek(c)} className="flex min-w-0 flex-col rounded-2xl border border-[var(--border)] bg-[var(--card)] px-[18px] py-4 text-right">
        <span className="flex w-full items-start justify-between gap-2"><span className="shrink-0 text-[13.5px] font-semibold text-[var(--muted)]">{c.label}</span>
          {c.chip && <span title={c.chip.text} className={`min-w-0 truncate rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${CHIP[c.chip.tone]}`}>{c.chip.text}</span>}</span>
        <span className="mt-1.5 block text-[26px] font-bold leading-tight tabular-nums text-[var(--navy)]"><span dir="ltr">{c.value ?? "—"}</span> {c.value !== null && c.unit && <span className="text-[13px] font-medium text-[var(--muted)]">{c.unit}</span>}</span>
        <span className="mt-1 block min-h-[2.8em] text-[13px] text-[var(--ink-soft)]">{c.sub}</span>
        <Trend values={c.trend} />
        <span className="mt-2 block text-[11.5px] text-[var(--muted)]">{c.source}</span>
      </button>)}
    </div>
  </section>;
}

/** The share of the month's sales target reached so far. */
export function Ring({ pct }: { pct: number }) {
  const C = 2 * Math.PI * 44;
  return <div className="relative h-[92px] w-[92px] shrink-0" role="img" aria-label={`${pct}% من هدف الشهر`}>
    <svg viewBox="0 0 104 104" className="h-full w-full -rotate-90" aria-hidden="true">
      <circle cx="52" cy="52" r="44" fill="none" stroke="var(--border-strong)" strokeWidth="8" />
      {pct > 0 && <circle cx="52" cy="52" r="44" fill="none" stroke="var(--champagne)" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${Math.min(1, pct / 100) * C} ${C}`} />}
    </svg>
    <div className="absolute inset-0 flex flex-col items-center justify-center"><b className="text-[20px] tabular-nums leading-none text-[var(--navy)]">{pct}%</b><span className="mt-1 text-[11px] text-[var(--muted)]">من الهدف</span></div>
  </div>;
}

/** The recent direction, read right to left like the page: the newest point is on the left, marked. */
export function Trend({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="mt-auto block h-[30px]" aria-hidden="true" />;
  const lo = Math.min(...values), hi = Math.max(...values), w = 200, y = (v: number) => hi === lo ? 15 : 26 - (v - lo) / (hi - lo) * 22;
  const pts = values.map((v, i) => [w - 5 - i / (values.length - 1) * (w - 10), y(v)] as const), end = pts[pts.length - 1];
  return <span className="mt-auto block pt-2" aria-hidden="true"><svg width="100%" height="30" viewBox={`0 0 ${w} 30`} preserveAspectRatio="none">
    <polyline points={pts.map(p => p.join(",")).join(" ")} fill="none" stroke="#80bbd9" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    <line x1={end[0]} x2={end[0]} y1={end[1]} y2={end[1]} stroke="var(--navy)" strokeWidth="7" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
  </svg></span>;
}
