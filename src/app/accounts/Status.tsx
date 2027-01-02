"use client";
import "./status.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LoadFailed, useLoad } from "@/components/useLoad";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { send, sendJson } from "@/lib/send-json";
import { CATS, type CatKey } from "@/lib/expenses";
import { MONTHS_AR, whole } from "@/lib/fmt";
import { tiles } from "@/lib/dues";
import { afterDues, BUDGET_KEYS, bankNote, checkPlan, dayOf, duesFirst, explain, headline, leftOf, onTrack, overPace, pct, say, type Focus, type Per, type StatusData } from "@/lib/status-core";
import { Peek } from "./peek";
import { statusArt, type Scene, type StatusArt } from "./status-art";

const SEG = 26, POLL = 60_000, LAND = 1_500, SHOW = 6_000;
const clock = (iso: string | null) => iso ? new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(iso)) : "لم يتم بعد";
const keyOf = (f: Focus) => f.k === "line" ? `l${f.id}` : f.k === "net" || f.k === "bank" ? f.k : null;

/**
 * «Status» (owner's request, 2 Jan 2027): a screen to show. The company's sales in a slow-breathing orb, every line against its
 * target with what is left and its profit, the net profit, and what is left of the year's spending. It reads again every minute,
 * and a new invoice runs to the orb. It changes nothing in Daftra: the only thing saved here is the owner's own targets.
 */
export function Status() {
  const { d, err, load } = useLoad<StatusData>("/api/admin/finance/status");
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void load(); }, POLL), back = () => { if (!document.hidden) void load(); }; document.addEventListener("visibilitychange", back); return () => { clearInterval(t); document.removeEventListener("visibilitychange", back); }; }, [load]);
  if (err) return <LoadFailed error={err} retry={() => void load()} />;
  if (!d) return <div className="h-[560px] animate-pulse rounded-2xl bg-[var(--card)]" aria-label="جارٍ تحميل Status" />;
  return <Screen fresh={d} load={load} />;
}

/** The slow bar of a budget or a due: as many lit pieces as there is left. */
const Bar = ({ on, n }: { on: number; n: number }) => <span className="st-bar" aria-hidden="true">{Array.from({ length: SEG }, (_, i) => <i key={i} className={i < on ? i === on - 1 ? "on hd" : "on" : ""} style={{ animationDelay: `${(-i * .28 - n).toFixed(2)}s` }} />)}</span>;

function Screen({ fresh, load }: { fresh: StatusData; load: () => Promise<unknown> }) {
  const toast = useToast(), router = useRouter();
  const [d, setD] = useState(fresh), [per, setPer] = useState<Per>("y"), [at, setAt] = useState<Focus>({ k: "all" }), [show, setShow] = useState(false), [form, setForm] = useState(false), [night, setNight] = useState(false), [busy, setBusy] = useState(false), [all, setAll] = useState(false), [side, setSide] = useState<"due" | "budget">(() => duesFirst(fresh.today) ? "due" : "budget");
  const [note, setNote] = useState<{ n: number; text: string } | null>(null);
  const root = useRef<HTMLElement>(null), cv = useRef<HTMLCanvasElement>(null), orb = useRef<HTMLButtonElement>(null), art = useRef<StatusArt | null>(null), seen = useRef(Math.max(0, ...fresh.fresh.map(f => f.id)));

  // a new invoice runs from its line to the orb, and the figures move when it lands
  useEffect(() => {
    const news = fresh.fresh.filter(f => f.id > seen.current).slice(0, 3);
    if (!news.length) { setD(fresh); return; }
    seen.current = Math.max(...fresh.fresh.map(f => f.id));
    const n = news[0], name = fresh.lines.find(l => l.id === n.line)?.name ?? "أصناف أخرى";
    setNote({ n: n.id, text: news.length > 1 ? `${news.length} فواتير جديدة، ${say(news.reduce((s, x) => s + x.net, 0))} ريال` : `فاتورة جديدة: \u2068${name}\u2069، ${say(n.net)} ريال` }); setAt({ k: "all" });
    for (const x of news) { art.current?.drop(`l${x.line}`); const e = root.current?.querySelector(`[data-card="l${x.line}"]`); e?.classList.remove("hit"); void (e as HTMLElement | null)?.offsetWidth; e?.classList.add("hit"); }
    const t = setTimeout(() => setD(fresh), LAND), t2 = setTimeout(() => setNote(null), 4_100);
    return () => { clearTimeout(t); clearTimeout(t2); setD(fresh); };
  }, [fresh]);

  const T = d.target?.[per] ?? null, s = d.sales[per], line = at.k === "line" ? d.lines.find(l => l.id === at.id) : undefined, bud = at.k === "budget" ? d.budget.find(b => b.id === at.id) : undefined;
  // the month's dues and the year's budget share the panel under the orb; the one being shown comes forward by itself
  const due = d.dues[0], owed = useMemo(() => tiles(d.dues[0]?.rows ?? []), [d.dues]), owe = at.k === "due" ? owed.find(r => r.id === at.id) : undefined, panel = at.k === "due" || at.k === "budget" ? at.k : side, after = afterDues(d);
  const mid = bud ? { cap: bud.t === null ? `صُرف على ${bud.n}` : `باقي ${bud.n}`, v: bud.t === null ? bud.s : bud.t - bud.s, t: bud.t, of: "الميزانية" }
    : owe ? { cap: owe.left > 0 ? `باقي \u2068${owe.n}\u2069` : `سُدد \u2068${owe.n}\u2069`, v: owe.left > 0 ? owe.left : owe.v, t: null, of: "" }
    : line ? { cap: `مبيعات \u2068${line.name}\u2069`, v: line.s[per], t: line.t?.[per] ?? null, of: "الهدف" }
    : at.k === "bank" ? { cap: "رصيد البنك", v: d.bank.v ?? 0, t: null, of: "" }
    : at.k === "net" ? { cap: "صافي الربح", v: d.net[per], t: d.goal?.[per] ?? null, of: "هدف الربح" } : { cap: "المبيعات المحققة", v: s, t: T, of: "الهدف" };
  const midQ = mid.t && mid.t > 0 ? mid.v / mid.t : null;
  const scene: Scene = { dark: night, sel: keyOf(at), gold: at.k === "net" || at.k === "budget" || at.k === "due", q: midQ, value: mid.v, due: at.k === "budget" || at.k === "bank" || at.k === "due" ? null : d.due[per], say, pct,
    cards: [...d.lines.map(l => ({ id: `l${l.id}`, q: l.t ? l.s[per] / l.t[per] : null, ok: !l.t || onTrack(l.s[per], l.t[per], d.due[per]) })), { id: "net", q: d.goal && d.goal[per] > 0 ? d.net[per] / d.goal[per] : null, ok: true, gold: true }] };
  const live = useRef(scene); useLayoutEffect(() => { live.current = scene; });
  useEffect(() => { const a = statusArt(root.current!, cv.current!, orb.current!, () => live.current); art.current = a; return () => a.stop(); }, []);
  const shape = `${d.lines.map(l => l.id).join()}|${d.budget.length}|${owed.length}|${panel}|${per}|${show}`; useEffect(() => { art.current?.measure(); }, [shape]);
  useEffect(() => { const h = document.documentElement, read = () => setNight(h.dataset.theme === "dark"), mo = new MutationObserver(read); read(); mo.observe(h, { attributes: true, attributeFilter: ["data-theme"] }); return () => mo.disconnect(); }, []);

  // the show: the whole screen, and every card in its turn
  const tour = useMemo<Focus[]>(() => [{ k: "all" }, { k: "bank" }, ...d.lines.map(l => ({ k: "line" as const, id: l.id })), { k: "net" }, ...owed.map(r => ({ k: "due" as const, id: r.id })), ...d.budget.map(b => ({ k: "budget" as const, id: b.id }))], [d.lines, d.budget, owed]), stops = useRef(tour);
  useEffect(() => { stops.current = tour; }, [tour]);
  const end = useCallback(() => { setShow(false); setAt({ k: "all" }); if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); }, []);
  useEffect(() => {
    if (!show) return;
    let i = 0; const t = setInterval(() => setAt(stops.current[++i % stops.current.length]), SHOW), key = (e: KeyboardEvent) => { if (e.key === "Escape") end(); }, left = () => { if (!document.fullscreenElement) end(); }, was = document.body.style.overflow;
    document.body.style.overflow = "hidden"; document.addEventListener("keydown", key); document.addEventListener("fullscreenchange", left);
    return () => { clearInterval(t); document.body.style.overflow = was; document.removeEventListener("keydown", key); document.removeEventListener("fullscreenchange", left); };
  }, [show, end]);
  // a screen on the wall must not go to sleep
  useEffect(() => { if (!show || !("wakeLock" in navigator)) return; let lock: { release: () => Promise<void> } | null = null, off = false; navigator.wakeLock.request("screen").then(l => { if (off) void l.release(); else lock = l; }).catch(() => {}); return () => { off = true; void lock?.release().catch(() => {}); }; }, [show]);
  const start = () => { setAt({ k: "all" }); setShow(true); void root.current?.requestFullscreen?.().catch(() => { /* an iPhone has none: the screen still covers the app */ }); };
  async function sync() { setBusy(true); const r = await send("/api/admin/daftra/sync", { method: "POST" }), j = await r.json().catch(() => null); setBusy(false); if (!r.ok) toast(j?.error || "تعذر التحديث من دفترة", "error"); await load(); }

  const pick = (f: Focus) => setAt(keyOf(f) === keyOf(at) && f.k === at.k && (!(f.k === "budget" || f.k === "due") || ("id" in at && f.id === at.id)) ? { k: "all" } : f);
  const facts: Array<[string, string, string?]> = bud ? [["الميزانية", bud.t === null ? "غير مكتوبة" : say(bud.t)], ["صُرف", say(bud.s)], [bud.t !== null && bud.s > bud.t ? "التجاوز" : "الباقي", bud.t === null ? "-" : say(Math.abs(bud.t - bud.s)), overPace(bud, d.gone) ? "no" : "gd"]]
    : owe ? [["المبلغ", say(owe.v)], ["سُدد", say(owe.paid)], ["الباقي", owe.left > 0 ? say(owe.left) : "لا شيء", owe.late > 0 ? "no" : "gd"]]
    : line ? [["الهدف", line.t ? say(line.t[per]) : "غير مكتوب"], ["الباقي", line.t ? leftOf(line.t[per], line.s[per]) : "-", line.t ? onTrack(line.s[per], line.t[per], d.due[per]) ? "ok" : "no" : ""], ["الربح", say(line.g[per]), "gd"]]
    : at.k === "bank" ? [["في البنك", d.bank.v === null ? "غير معروف" : whole(d.bank.v)], ["الحد الآمن", d.bank.floor ? say(d.bank.floor) : "-"]]
    : at.k === "net" ? [["هدف الربح", d.goal ? say(d.goal[per]) : "غير محفوظ"], ["الباقي", d.goal ? leftOf(d.goal[per], d.net[per]) : "-"], ["قبل المصروفات", say(d.gross[per]), "gd"]]
    : [["الهدف", T ? say(T) : "غير مكتوب"], ["الباقي", T ? leftOf(T, s) : "-"], ["صافي الربح", say(d.net[per]), "gd"]];
  const btotal = d.budget.reduce((a, b) => a + (b.t ?? 0), 0), bspent = d.budget.reduce((a, b) => a + b.s, 0), half = Math.ceil(d.lines.length / 2);

  const dial = <span className="st-dial"><svg viewBox="-50 -50 100 100" aria-hidden="true"><circle r="33" fill="var(--c2)" /><path data-t fill="none" stroke="var(--ln)" strokeWidth="3.4" strokeLinecap="round" /><path data-w fill="none" strokeWidth="3.6" strokeLinecap="round" /><circle data-e r="2.6" fill="#c8a56a" /></svg></span>;
  const card = (id: string, f: Focus, name: string, t: number | null, v: number, tone: string, rows: Array<[string, string]>, label: string, big = false) => <button key={id} type="button" data-card={id} className={`st-card ${big ? "st-wide" : ""}`} aria-pressed={keyOf(at) === id} aria-label={label} onClick={() => pick(f)}>
    <span className="st-top"><span className="st-dial">{dial.props.children}<b data-pc className={tone} /></span><span><span className="st-n"><bdi>{name}</bdi></span><small>{t ? "الباقي" : "الهدف"}</small><b className="st-l">{t ? leftOf(t, v) : "غير مكتوب"}</b></span></span>
    <dl>{rows.map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl></button>;
  const cards = [...d.lines.map(l => { const t = l.t?.[per] ?? null, v = l.s[per]; return card(`l${l.id}`, { k: "line", id: l.id }, l.name, t, v, !t ? "" : onTrack(v, t, d.due[per]) ? "ok" : "no", [["المبيعات", say(v)], ["الهدف", t ? say(t) : "-"], ["الربح", `${say(l.g[per])}${l.part ? "*" : ""}`]], `${l.name}: مبيعات ${say(v)} ريال${t ? ` من هدف ${say(t)}، الباقي ${leftOf(t, v)}` : ""}، الربح ${say(l.g[per])}`); })];
  const net = card("net", { k: "net" }, "صافي الربح", d.goal?.[per] || null, d.net[per], "gd", [["الربح", say(d.net[per])], ["الهدف", d.goal ? say(d.goal[per]) : "-"], ["هامشه", s > 0 ? pct(d.net[per] / s) : "-"]], `صافي الربح ${say(d.net[per])} ريال`, true);
  // what is in the bank now: to the riyal, and the first thing beside the orb
  const low = d.bank.v !== null && d.bank.floor !== null && d.bank.v < d.bank.floor;
  const bank = <button type="button" data-card="bank" className="st-card st-wide st-bank" aria-pressed={at.k === "bank"} aria-label={`رصيد البنك: ${d.bank.v === null ? "غير معروف الآن" : `${whole(d.bank.v)} ريال`}`} onClick={() => pick({ k: "bank" })}>
    <span className="st-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 9.5 12 4l9 5.5H3ZM5.5 10v7M10 10v7M14 10v7M18.5 10v7M3.5 20h17" /></svg></span>
    <span><small>في البنك الآن</small><b>{d.bank.v === null ? "غير معروف" : whole(d.bank.v)}{d.bank.v !== null && <i> ريال</i>}</b><small className={low ? "no" : d.bank.floor ? "ok" : ""}>{bankNote(d.bank)}{d.bank.typed ? "، مكتوب يدويًا" : ""}</small></span></button>;

  const max = Math.max(1, ...d.days), ecg = `M600 34${d.days.map((v, i) => { const x = 600 - i * 20, h = v / max * 30; return v > 0 ? `L${x - 6} 34L${x - 8} 37L${x - 10.4} ${34 - h}L${x - 12.8} ${35 + h * .25}L${x - 15} 34L${x - 20} 34` : `L${x - 20} 34`; }).join("")}`;
  return <>
    <section ref={root} dir="rtl" className={`st ${show ? "full" : ""} ${keyOf(at) ? "st-dim" : ""}`} aria-label="Status">
      <canvas ref={cv} aria-hidden="true" />
      <div className="st-in">
        <header className="st-hd"><div><h1>{headline(d, per)}</h1><p><i className={`st-live ${d.sync.ok === false ? "off" : ""}`} />{d.sync.running ? "جارٍ التحديث من دفترة" : d.sync.ok === false ? `آخر تحديث من دفترة لم يكتمل، والأرقام من ${clock(d.sync.at)}` : `آخر تحديث من دفترة: ${clock(d.sync.at)}`}</p></div>
          <div className="st-ctl"><div className="st-seg" role="group" aria-label="الفترة"><button type="button" aria-pressed={per === "y"} onClick={() => setPer("y")}>{`سنة ${d.label}`}</button><button type="button" aria-pressed={per === "m"} onClick={() => setPer("m")}>{d.month.split(" ")[0]}</button></div>
            {!show && <><button type="button" className="st-tb" disabled={busy} onClick={() => void sync()}>{busy ? "جارٍ التحديث" : "حدّث الآن"}</button><button type="button" className="st-tb" onClick={() => setForm(true)}>الأهداف والميزانية</button></>}
            <button type="button" className="st-tb" aria-pressed={show} onClick={show ? end : start}>{show ? "إيقاف العرض" : "تشغيل العرض"}</button></div></header>
        <div className="st-main">
          <div className="st-rack">{bank}{cards.slice(0, half)}</div>
          <div className="st-mid">{note && <div key={note.n} className="st-toast" role="status">{note.text}</div>}
            <button ref={orb} type="button" className="st-orb" onClick={() => { setAt({ k: "all" }); art.current?.poke(); }} aria-label={`${mid.cap}: ${say(mid.v)} ريال`}><span><small>{mid.cap}</small><b data-v /><i>{midQ === null ? "ريال" : `ريال، ${pct(midQ)} من ${mid.of}`}</i></span></button>
            <div className="st-rd"><svg viewBox="0 0 600 44" preserveAspectRatio="none" aria-hidden="true"><path d={ecg} fill="none" stroke="var(--m)" strokeOpacity=".4" strokeWidth="1.8" vectorEffect="non-scaling-stroke" strokeLinejoin="round" /><path className="st-ecg" d={ecg} pathLength={100} fill="none" stroke="var(--ok)" strokeWidth="2.6" strokeLinejoin="round" /></svg>
              <span className="st-cap">آخر 30 يومًا: كل نبضة مبيعات يوم</span>
              <dl className="st-tri">{facts.map(([k, v, c]) => <div key={k}><dt>{k}</dt><dd className={c}>{v}</dd></div>)}</dl>
              <p className="st-say" aria-live={show ? "off" : "polite"}>{explain(d, per, at)}</p></div></div>
          <div className="st-rack">{net}{cards.slice(half)}</div>
        </div>
        <section className="st-bud" aria-label={panel === "due" ? "التزامات الشهر" : "ميزانية السنة"}>
          <div className="st-tabs" role="group" aria-label="التزامات الشهر أو ميزانية السنة">{([["due", `التزامات ${due.label.split(" ")[0]}`, due.left > 0 ? `باقي ${say(due.left)}` : due.rows.length ? "سُددت كلها" : "لا شيء"], ["budget", "ميزانية المصروفات والدعاية", btotal > 0 ? `باقي ${say(btotal - bspent)}` : "غير مكتوبة"]] as const).map(([k, n, v]) =>
            <button key={k} type="button" aria-pressed={panel === k} onClick={() => { setSide(k); if (at.k === "due" || at.k === "budget") setAt({ k: "all" }); }}>{n}<b>{v}</b></button>)}{!show && panel === "due" && due.rows.length > 0 && <button type="button" className="st-more" onClick={() => setAll(true)}>كل التفاصيل والشهر القادم</button>}</div>
          {panel === "due" ? <><p><span>{due.rows.length ? `الباقي للموردين ${say(due.sup)}، وللمصروفات الثابتة ${say(due.fix)} ريال${due.paid > 0 ? `، وسُدد ${say(due.paid)}` : ""}` : "لا فواتير موردين مستحقة ولا مصروفات ثابتة معروفة هذا الشهر"}</span>{after && <b className={after.ok ? "ok" : "no"}>{after.text}</b>}</p>
            {owed.length > 0 && <div className="st-sy">{owed.map((r, n) => { const on = Math.round(r.left / r.v * SEG), late = r.late > 0;
              return <button key={r.id} type="button" className={`st-b ${late ? "late" : ""}`} aria-pressed={at.k === "due" && at.id === r.id} onClick={() => pick({ k: "due", id: r.id })}><small><i>{r.k === "sup" ? "مورد" : "ثابت"}</i> <bdi>{r.n}</bdi></small><Bar on={on} n={n} />
                <span className="st-r"><b className={late ? "no" : r.left > 0 ? "" : "ok"}>{r.left > 0 ? `باقي ${say(r.left)}` : "سُدد"}</b><span>{r.left <= 0 ? say(r.v) : late ? "فات موعده" : r.due ? dayOf(r.due, d.today) : r.paid > 0 ? `من ${say(r.v)}` : "كل شهر"}</span></span></button>; })}</div>}</>
          : <><p><span>{btotal > 0 ? `صُرف ${say(bspent)} من ${say(btotal)} ريال` : `صُرف ${say(bspent)} ريال، ولا ميزانية مكتوبة`}</span><span>الرواتب والإيجار ليست هنا لأنها ثابتة</span></p>
          {d.budget.length > 0 && <div className="st-sy">{d.budget.map((b, n) => { const q = b.t ? Math.max(0, 1 - b.s / b.t) : 0, on = Math.round(q * SEG), late = overPace(b, d.gone);
            return <button key={b.id} type="button" className={`st-b ${late ? "late" : ""}`} aria-pressed={at.k === "budget" && at.id === b.id} onClick={() => pick({ k: "budget", id: b.id })}><small>{b.n}</small><Bar on={on} n={n} />
              <span className="st-r"><b className={late ? "no" : ""}>{b.t === null ? `صُرف ${say(b.s)}` : b.s > b.t ? `تجاوز ${say(b.s - b.t)}` : `باقي ${say(b.t - b.s)}`}</b><span>{b.t === null ? "بلا ميزانية" : `من ${say(b.t)}`}</span></span></button>; })}</div>}</>}</section>
      </div>
    </section>
    {all && <Peek onClose={() => setAll(false)} d={{ title: `التزامات ${due.label}`, value: whole(due.left), unit: "ريال باقية", why: after ? `${after.text}، قبل أي تحصيل جديد من العملاء.` : undefined,
      extra: <div className="st-form">{d.dues.map((m, i) => (["sup", "fix"] as const).map(k => { const rows = m.rows.filter(r => r.k === k); return rows.length > 0 && <fieldset key={m.m + k}><legend>{i ? `${m.label}: ` : ""}{k === "sup" ? "الموردون" : "المصروفات الثابتة"}، {whole(k === "sup" ? m.sup : m.fix)} ريال</legend>
        {rows.map(r => <div key={r.id} className="st-owe"><div><bdi>{r.n}</bdi><p>{[r.left <= 0 ? "سُدد" : "", r.late > 0 ? `${whole(r.late)} فات موعدها` : "", r.due && r.left > r.late ? `أقرب موعد ${dayOf(r.due, d.today)}` : "", r.paid > 0 && r.left > 0 ? `سُدد ${whole(r.paid)} من ${whole(r.v)}` : "", r.note].filter(Boolean).join("، ")}</p></div><b>{whole(r.left > 0 ? r.left : r.v)}</b></div>)}</fieldset>; }))}
        <p>فواتير الموردين والمسدد من دفترة. ضريبة القيمة المضافة والمصروفات المتغيرة ليست هنا.</p></div>,
      primary: { label: "افتح الموردين", run: () => router.push("/?tab=suppliers") }, more: [{ label: "المصروفات", run: () => router.push("/?tab=expenses") }, { label: "الرواتب", run: () => router.push("/?tab=payroll") }] }} />}
    {form && <Targets d={d} onClose={() => setForm(false)} onSaved={async () => { setForm(false); toast("حُفظت الأهداف والميزانية", "success"); await load(); }} />}
  </>;
}

/** The owner's targets for this fiscal year: the company's, each line's, the spending budget, the months' split, and which product is of which line. */
function Targets({ d, onClose, onSaved }: { d: StatusData; onClose: () => void; onSaved: () => Promise<void> }) {
  const txt = (n: number | null | undefined) => n === null || n === undefined ? "" : whole(n) === String(n) || Number.isInteger(n) ? whole(n) : String(n);
  const [f, setF] = useState(() => ({ sales: txt(d.plan.sales), lines: d.plan.lines.map(l => ({ id: l.id, name: l.name, target: txt(l.target) })), budget: Object.fromEntries(BUDGET_KEYS.map(k => [k, txt(d.plan.budget[k])])) as Record<CatKey, string>, split: d.plan.split.map(String), assign: { ...d.plan.assign } }));
  const [err, setErr] = useState(""), [busy, setBusy] = useState(false), first = useRef(JSON.stringify(f));
  const body = { ...f }, c = checkPlan(body), added = c.ok ? c.plan.lines.reduce((s, l) => s + (l.target ?? d.crm[l.id] ?? 0), 0) : 0, splitSum = f.split.reduce((s, x) => s + (Number(x) || 0), 0), spend = c.ok ? BUDGET_KEYS.reduce((s, k) => s + (c.plan.budget[k] ?? d.approved[k] ?? 0), 0) : 0;
  const close = () => { if (JSON.stringify(f) === first.current || confirm("لم تحفظ ما كتبته. تغلق بدون حفظ؟")) onClose(); };
  const line = (i: number, v: Partial<(typeof f.lines)[number]>) => setF({ ...f, lines: f.lines.map((l, j) => j === i ? { ...l, ...v } : l) });
  async function save() {
    if (busy) return; if (!c.ok) { setErr(c.error); return; }
    setBusy(true); setErr(""); const r = await sendJson("/api/admin/finance/status", { first: d.first, plan: body }), j = await r.json().catch(() => null); setBusy(false);
    if (r.ok) await onSaved(); else setErr(j?.error || "تعذر الحفظ؛ لم يُغيَّر شيء.");
  }
  const money = (label: string, value: string, set: (v: string) => void, hint = "") => <input inputMode="decimal" dir="ltr" aria-label={label} placeholder={hint} value={value} onChange={e => set(e.target.value)} />;
  return <Peek onClose={close} d={{ title: `الأهداف والميزانية، سنة ${d.label}`, value: null,
    extra: <div className="st-form">
      <fieldset><legend>هدف مبيعات الشركة</legend><div className="st-row two"><span>هدف السنة بالريال، قبل الضريبة</span>{money("هدف الشركة", f.sales, v => setF({ ...f, sales: v }), added ? whole(added) : "")}</div><p>{added ? `مجموع أهداف الأصناف ${whole(added)}. لو تركت الخانة فارغة يكون هو هدف الشركة.` : "لو تركتها فارغة يكون الهدف مجموع أهداف الأصناف."}</p></fieldset>
      <fieldset><legend>هدف كل صنف في السنة</legend>
        {f.lines.map((l, i) => <div key={l.id} className="st-row"><input aria-label={`اسم الصنف ${i + 1}`} value={l.name} maxLength={40} onChange={e => line(i, { name: e.target.value })} />{money(`هدف ${l.name}`, l.target, v => line(i, { target: v }), d.crm[l.id] ? whole(d.crm[l.id]) : "")}<button type="button" className="x" aria-label={`احذف ${l.name}`} onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== i) })}>×</button></div>)}
        {Object.keys(d.crm).length > 0 && <p>الرقم الباهت هدف الصنف في «الميدان»، ويُستخدم إن تركت الخانة فارغة.</p>}
        {f.lines.length < 12 && <button type="button" className="min-h-11 justify-self-start rounded-full border border-[var(--border-strong)] px-4 text-[14.5px] font-semibold" onClick={() => setF({ ...f, lines: [...f.lines, { id: `n${Date.now().toString(36)}`, name: "", target: "" }] })}>أضف صنفًا</button>}</fieldset>
      <fieldset><legend>ميزانية السنة للمصروفات والدعاية</legend>
        {BUDGET_KEYS.map(k => <div key={k} className="st-row two"><span>{CATS[k].label}</span>{money(`ميزانية ${CATS[k].label}`, f.budget[k], v => setF({ ...f, budget: { ...f.budget, [k]: v } }), d.approved[k] ? whole(d.approved[k]!) : "")}</div>)}
        <p>المجموع {whole(spend)} ريال. الرواتب والإيجار ثابتة فليست هنا.{Object.keys(d.approved).length > 0 ? " الرقم الباهت من «الموازنة» المعتمدة، ويُستخدم إن تركت الخانة فارغة." : ""}</p></fieldset>
      <details><summary>نسبة كل شهر من هدف السنة</summary><div className="st-mon mt-2">{f.split.map((v, i) => <label key={i}>{MONTHS_AR[i]} %<input inputMode="decimal" dir="ltr" value={v} onChange={e => setF({ ...f, split: f.split.map((x, j) => j === i ? e.target.value : x) })} /></label>)}</div><p className="mt-2">المجموع {Math.round(splitSum * 100) / 100}%، ويجب أن يكون 100%.</p></details>
      <details><summary>منتجات دفترة تحت أي صنف</summary><p className="my-2">البرنامج يعرف الصنف من اسم المنتج. غيّر ما ليس في مكانه.</p>{d.products.map(p => <div key={p.key} className="st-row two mb-2"><bdi className="min-w-0 break-words">{p.name}</bdi><select aria-label={`صنف ${p.name}`} value={f.assign[p.key] ?? p.line} onChange={e => setF({ ...f, assign: { ...f.assign, [p.key]: e.target.value } })}><option value="">أصناف أخرى</option>{f.lines.filter(l => l.name.trim()).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>)}</details>
      <p>هدف صافي الربح يُكتب من «هدف السنة» في صفحة «الملخص».</p>
      {err && <p role="alert" className="!text-[14.5px] font-semibold !text-[#8f5216]">{err}</p>}
    </div>, primary: { label: busy ? "جارٍ الحفظ" : "احفظ", run: () => void save() } }} />;
}
