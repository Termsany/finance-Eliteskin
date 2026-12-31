"use client";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export type PeekTone = "good" | "warn" | "bad" | "plain" | "top";
export const PEEK_CHIP: Record<PeekTone, string> = { good: "bg-emerald-50 text-emerald-800", warn: "bg-orange-50 text-orange-800", bad: "bg-red-50 text-red-800", plain: "bg-[var(--bg)] text-[var(--ink-soft)]", top: "fx-solid" };
/**
 * What a card of «الملخص» opens beside the page: the figure, why it reads so in one line, the few rows behind it, and one main step.
 * `primary` goes to the full section (or does the item's own step); `more` are the quiet steps under it.
 */
export type PeekData = {
  title: string; value: string | null; unit?: string; chip?: [string, PeekTone] | null; why?: string;
  rows?: Array<{ k: string; v: string; note?: string; color?: string }>; extra?: React.ReactNode;
  primary?: { label: string; run?: () => void; href?: string }; more?: Array<{ label: string; run: () => void; title?: string }>;
};

/** The side panel: closes on Escape or a click outside, keeps the keyboard inside it, and gives the focus back to the card that opened it. */
export function Peek({ d, onClose }: { d: PeekData; onClose: () => void }) {
  const box = useRef<HTMLElement>(null), close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  // once per opening: a redraw of the page behind must not move the focus
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>("[data-first]")?.focus();
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") { close.current(); return; }
      if (e.key !== "Tab" || !box.current) return;
      const f = [...box.current.querySelectorAll<HTMLElement>("button, a[href]")], a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", h);
    return () => { document.removeEventListener("keydown", h); from?.focus?.(); };
  }, []);
  if (typeof document === "undefined") return null;
  const main = "flex min-h-12 w-full items-center justify-center rounded-full bg-[var(--navy)] px-5 text-[15px] font-bold text-white";
  return createPortal(<div dir="rtl" className="fx-peek-stage fixed inset-0 z-[80]">
    <button type="button" tabIndex={-1} aria-label="إغلاق التفاصيل" onClick={onClose} className="fx-scrim absolute inset-0 h-full w-full" />
    <aside ref={box} role="dialog" aria-modal="true" aria-label={d.title} className="fx-peek absolute inset-y-0 left-0 flex w-[min(460px,100vw)] flex-col gap-4 overflow-y-auto p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-[var(--muted)]">{d.title}</p>
          {d.value !== null && <p className="mt-1 text-[32px] font-bold leading-tight tabular-nums text-[var(--navy)]"><span dir="ltr">{d.value}</span>{d.unit && <span className="text-[14px] font-medium text-[var(--muted)]"> {d.unit}</span>}</p>}
          {d.chip && <span className={`mt-2 inline-block rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold ${PEEK_CHIP[d.chip[1]]}`}>{d.chip[0]}</span>}
        </div>
        <button type="button" data-first onClick={onClose} aria-label="إغلاق" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--border-strong)] text-[20px] leading-none text-[var(--ink)] hover:bg-[var(--bg)]">×</button>
      </div>
      {d.why && <p className="rounded-xl bg-[var(--bg)] px-3.5 py-3 text-[14.5px] leading-7 text-[var(--ink)]">{d.why}</p>}
      {d.rows && d.rows.length > 0 && <div>{d.rows.map(r => <div key={r.k} className="flex items-baseline justify-between gap-3 border-b border-[var(--border)] py-3">
        <div className="min-w-0"><div className="text-[15px] font-semibold text-[var(--ink)]">{r.k}</div>{r.note && <div className="text-[13px] text-[var(--muted)]">{r.note}</div>}</div>
        <div dir="ltr" className={`whitespace-nowrap text-[15px] font-bold tabular-nums ${r.color || "text-[var(--ink)]"}`}>{r.v}</div></div>)}</div>}
      {d.extra}
      <div className="mt-auto flex flex-col gap-2.5 pt-2">
        {d.primary && (d.primary.href ? <a href={d.primary.href} target="_blank" rel="noreferrer" className={main}>{d.primary.label}</a>
          : <button type="button" onClick={d.primary.run} className={main}>{d.primary.label}</button>)}
        {d.more && d.more.length > 0 && <div className="flex gap-2.5">{d.more.map(x => <button key={x.label} type="button" title={x.title} onClick={x.run}
          className="min-h-12 flex-1 rounded-full border border-[var(--border-strong)] px-4 text-[14.5px] font-semibold text-[var(--ink)] hover:bg-[var(--bg)]">{x.label}</button>)}</div>}
      </div>
    </aside>
  </div>, document.body);
}
