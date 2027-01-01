"use client";
import "./fin-tree.css";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LoadFailed, useLoad } from "@/components/useLoad";
import { useToast } from "@/components/Toast";
import { MONTHS_AR, monthLabel } from "@/lib/fmt";
import { TABS, amount, buildTrees, done, explain, findIn, margin, nodeAt, notYet, onPlan, pctText, plan, planWord, ratio, treeTitle, yearTarget, type Lens, type Tab, type TreeData, type TreeNode } from "@/lib/fin-tree-core";
import type { Open, Tab as Section } from "./AccountsHub";
import { treeArt, type Look, type Scene, type TreeArt } from "./fin-tree-draw";

/** What the tree is showing: the view, the chosen node's path, the open branch, a month, the year's end or not, and the what-if pace. */
type View = { t: Tab; s: string; o: string | null; m: number | null; f: boolean; x: number };
const START: View = { t: "profit", s: "r", o: null, m: null, f: false, x: 1 };
const first = (path: string) => path === "r" ? null : path.split("/")[0];
const OPENS: Record<Tab, [Section, string]> = { profit: ["pnl", "افتح «الأرباح والسيولة»"], clients: ["clients", "افتح «العملاء والتحصيل»"], products: ["products", "افتح «المنتجات»"], expenses: ["expenses", "افتح «المصروفات»"] };
/** The width the heart, two columns of cards and the details need side by side. */
const WIDE = 1000;
const yearOf = (months: string[]) => months[0].slice(0, 4) === months[11].slice(0, 4) ? months[0].slice(0, 4) : `${months[0].slice(0, 4)}/${months[11].slice(0, 4)}`;

/**
 * The home as a tree (owner's request, 1 Jan 2027, as on the home of «الميدان»): the year's net profit as a heart, what makes it
 * and what takes from it, then customers, products and expenses, month by month against the year's goal. Pressing a card or a
 * month explains it beside the tree. It only reads: the figures are the books', from Daftra.
 */
export function FinTree({ go, open, stamp }: { go: (t: Section) => void; open: Open; stamp: string }) {
  const [from, setFrom] = useState<string | null>(null);
  const { d, err, load } = useLoad<TreeData>(`/api/admin/finance/tree${from ? `?from=${from}` : ""}`), seen = useRef(stamp);
  // a sync brought new figures
  useEffect(() => { if (seen.current !== stamp) { seen.current = stamp; void load(); } }, [load, stamp]);
  if (err) return <LoadFailed error={err} retry={() => void load()} />;
  if (!d) return <div className="h-[420px] animate-pulse rounded-2xl bg-[var(--card)]" aria-label="جارٍ تحميل شجرة السنة" />;
  return <Tree key={d.months[0]} data={d} go={go} open={open} onYear={setFrom} />;
}

function Tree({ data, go, open: openParty, onYear }: { data: TreeData; go: (t: Section) => void; open: Open; onYear: (first: string) => void }) {
  const toast = useToast();
  const box = useRef<HTMLElement>(null), stage = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), core = useRef<HTMLButtonElement>(null), pan = useRef<HTMLElement>(null), art = useRef<TreeArt | null>(null), tools = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(START);
  const [q, setQ] = useState(""); const [wide, setWide] = useState(true); const [panSeen, setPanSeen] = useState(true); const [turn, setTurn] = useState(0); const [night, setNight] = useState(false);
  const trees = useMemo(() => buildTrees(data, view.x), [data, view.x]);
  const root = trees[view.t], fc = trees.fc, lens: Lens = useMemo(() => ({ m: view.m, f: view.f && fc, td: data.td, frac: data.frac }), [view.m, view.f, fc, data.td, data.frac]);
  const openKid = root.kids.find(k => k.id === (view.o ?? first(view.s))) ?? root.kids.find(k => k.kids.length > 0) ?? root.kids[0], open = openKid?.id ?? "";
  const node = nodeAt(root, view.s), sel = node === root ? "r" : view.s;
  const year = yearOf(data.months), over = data.td === 11 && data.frac === 1, before = (i: number) => i < data.b0;

  /** net profit ÷ sales of what is shown, for a year with no goal */
  const net = margin(root, lens);
  const look = (n: TreeNode, parent: TreeNode | null): Look => {
    const p = ratio(n, lens), v = notYet(lens) ? 0 : done(n, lens), all = parent ? done(parent, lens) : 0;
    // with no target of its own, a customer, product or account shows its share of what is above it
    const share = p === null && !notYet(lens) && parent && !parent.mix && all > 0 && v > 0 ? v / all : null;
    // what makes the profit and what takes from it are drawn against the largest of them
    const size = p === null && parent?.mix && !notYet(lens) ? Math.abs(v) / Math.max(1, ...parent.kids.map(k => Math.abs(done(k, lens)))) : null;
    return { ok: onPlan(n, lens), p, v, bar: p !== null ? p / 1.3 : share ?? size, muted: p === null, alt: share !== null ? `${Math.round(share * 100)}% حصته` : size !== null ? "" : "-", say: x => notYet(lens) ? "-" : amount(x) };
  };
  const scene: Scene = {
    dark: night, stacked: !wide, today: data.td, mark: over || data.td < 0 ? -1 : data.td + data.frac, forecast: lens.f, day: lens.m, sel, open, picked: lens.m ?? -1,
    // with no goal, a month of the profit view is good when it made a profit
    ring: data.months.map((_, i) => { const l = { ...lens, m: i }; return before(i) || (i > data.td && !lens.f) ? null : ratio(root, l) !== null ? onPlan(root, l) : root.mix && margin(root, l) !== null ? done(root, l) >= 0 : null; }),
    root: { ...look(root, null), say: x => notYet(lens) ? "لم يأتِ بعد" : `${amount(x)} ريال`, ...(net !== null && ratio(root, lens) === null ? { alt: pctText(net), muted: false, ok: net >= 0, fill: Math.max(0, Math.min(1.3, net / .5 * 1.3)) } : { alt: "-" }) },
    look: path => { const n = nodeAt(root, path); return look(n, path.includes("/") ? nodeAt(root, first(path)!) : root); },
  };
  const live = useRef(scene); useLayoutEffect(() => { live.current = scene; });

  useEffect(() => { const ro = new ResizeObserver(e => setWide(e[0].contentRect.width >= WIDE)); ro.observe(box.current!); return () => ro.disconnect(); }, []);
  useEffect(() => { const h = document.documentElement, read = () => setNight(h.dataset.theme === "dark"), mo = new MutationObserver(read); read(); mo.observe(h, { attributes: true, attributeFilter: ["data-theme"] }); return () => mo.disconnect(); }, []);
  useEffect(() => { const a = treeArt(stage.current!, canvas.current!, core.current!, () => live.current); art.current = a; return () => a.stop(); }, []);
  useEffect(() => { art.current?.replay(); }, [view.t, wide, turn]);
  useEffect(() => { art.current?.branch(); }, [open]);
  const shape = root.kids.map(k => k.id).join() + openKid?.kids.map(k => k.id).join();
  useEffect(() => { art.current?.measure(); }, [shape]);
  useEffect(() => { const io = new IntersectionObserver(e => setPanSeen(e[0].isIntersecting || e[0].boundingClientRect.top < 0), { threshold: .1 }); io.observe(pan.current!); return () => io.disconnect(); }, []);
  useEffect(() => {
    if (!q) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setQ(""); }, away = (e: MouseEvent) => { if (!tools.current?.contains(e.target as Node)) setQ(""); };
    document.addEventListener("keydown", key); document.addEventListener("mousedown", away); return () => { document.removeEventListener("keydown", key); document.removeEventListener("mousedown", away); };
  }, [q]);
  useEffect(() => () => { if ("speechSynthesis" in window) speechSynthesis.cancel(); }, []);

  const pick = (path: string) => setView({ ...view, s: path, o: first(path) ?? view.o });
  const pickMonth = (i: number | null) => setView({ ...view, m: i });
  const goTab = (t: Tab, path = "r") => setView({ ...view, t, s: path, o: first(path), m: null });
  const pressCore = (e: React.MouseEvent) => {
    const i = e.detail ? art.current?.ringAt(e.clientX, e.clientY) ?? null : null;
    if (i === null) return setView({ ...view, s: "r", m: null });
    setView({ ...view, s: "r", m: view.m === i ? null : i });
  };
  // the app's own theme, kept on this device as the menu's switch keeps it
  const flipNight = () => { const h = document.documentElement; if (night) delete h.dataset.theme; else h.dataset.theme = "dark"; try { localStorage.setItem("es-theme", night ? "light" : "dark"); } catch { /* private mode */ } };
  const speak = () => {
    if (!("speechSynthesis" in window)) return toast("المتصفح لا يدعم القراءة الصوتية", "error");
    speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(said); u.lang = "ar-SA"; speechSynthesis.speak(u);
  };

  const monthName = (i: number) => monthLabel(data.months[i]);
  const when = lens.m !== null ? `${monthName(lens.m)}${lens.m === data.td && !over ? lens.f ? "، متوقع آخره" : "، حتى اليوم" : lens.m > data.td && lens.f ? "، متوقع" : ""}` : lens.f ? `متوقع آخر ${year}` : over ? `سنة ${year} كلها` : data.td < 0 ? `قبل بداية ${year}` : "من أول السنة حتى اليوم";
  const title = treeTitle(root, lens), said = explain(node, lens), word = planWord(node);
  const measure = (n: TreeNode) => (lens.f || over) && lens.m === null ? `من ${planWord(n) === "الهدف" ? "هدف" : "ميزانية"} السنة` : lens.m !== null ? `من ${planWord(n) === "الهدف" ? "هدف" : "ميزانية"} الشهر` : `من ${planWord(n)} حتى اليوم`;
  const rootSays = ratio(root, lens) !== null ? measure(root) : notYet(lens) || data.td < 0 ? "لم يبدأ بعد" : net !== null ? "هامش صافي الربح" : root.low ? "لا ميزانية مسجلة" : "لا هدف مسجل";
  const p = ratio(node, lens), a = done(node, lens), b = plan(node, lens), own = node === root && p === null ? net : null, tone = p !== null ? onPlan(node, lens) ? "ok" : "no" : own !== null ? own >= 0 ? "ok" : "no" : "mu";
  const end = { ...lens, m: null, f: true }, endP = ratio(node, end), soFar = done(node, { ...lens, m: null, f: false });
  const diff = a - b, good = node.low ? diff <= 0 : diff >= 0;
  const parentOf = sel.includes("/") ? nodeAt(root, first(sel)!) : sel === "r" ? null : root, share = parentOf && Math.abs(done(parentOf, lens)) > 1 ? a / done(parentOf, lens) : null;
  const facts: Array<[string, string, string?]> = [[lens.f ? "المتوقع" : "الفعلي", notYet(lens) ? "-" : amount(a)], [lens.f && lens.m === null ? `${word === "الهدف" ? "هدف" : "ميزانية"} السنة` : word, b < 1e-6 ? "لا يوجد" : amount(b)],
    p === null ? own !== null ? ["الهامش الصافي", pctText(own), own >= 0 ? "ok" : "no"] : ["حصته مما فوقه", share === null || notYet(lens) || parentOf?.mix ? "-" : `${Math.round(share * 100)}%`] : ["الفرق", `${diff > .5 ? "\u200e+" : ""}${amount(diff)}`, Math.abs(diff) < .5 ? "" : good ? "ok" : "no"],
    fc ? lens.f ? ["حتى اليوم", amount(soFar)] : ["المتوقع آخر السنة", amount(done(node, end)), endP === null ? "" : onPlan(node, end) ? "ok" : "no"] : [`${word === "الهدف" ? "هدف" : "ميزانية"} السنة`, yearTarget(node) > 0 ? amount(yearTarget(node)) : "لا يوجد"]];
  const where = sel === "r" ? "الشركة كلها" : sel.includes("/") ? nodeAt(root, first(sel)!).n : root.n;
  const bars = node.am.map((v, i) => i < data.td ? v : i === data.td ? v + (lens.f ? node.fu[i] : 0) : lens.f ? node.fu[i] : 0), top = Math.max(.01, ...bars.map(Math.abs), ...node.pm);
  const lit = Math.round(Math.max(0, Math.min(1.3, p ?? (own ?? 0) / .5 * 1.3)) / 1.3 * 39), hits = q ? findIn(trees, q) : [];
  const noGoal = !data.plan && view.t !== "expenses", party = sel !== "r" && !sel.includes("/") ? node.party : undefined;

  const card = (n: TreeNode, path: string, i: number, kid = false) => <button key={path} type="button" data-path={path} aria-pressed={sel === path} onClick={() => pick(sel === path ? "r" : path)}
    aria-label={`${n.n}: ${notYet(lens) ? "لم يأتِ بعد" : `${amount(done(n, lens))} ريال`}${ratio(n, lens) === null ? "" : `، ${pctText(ratio(n, lens))} ${measure(n)}`}`}
    className={`ht-cd ht-gl ${sel === path ? "sel on" : !kid && path === open && sel !== "r" ? "on" : ""}`} style={{ "--d": `${(kid ? i * .07 : .35 + i * .08).toFixed(2)}s` } as React.CSSProperties}>
    <span><bdi>{n.n}</bdi></span><div><b data-v /><em className={`n ${ratio(n, lens) === null ? "mu" : onPlan(n, lens) ? "ok" : "no"}`} data-p /></div><i className="ht-tr"><i data-f className={ratio(n, lens) === null ? "mu" : onPlan(n, lens) ? "ok" : "no"} /></i></button>;
  const kids = openKid?.kids.map((n, j) => card(n, `${open}/${n.id}`, j, true)) ?? [];
  const stageKey = `${view.t}-${turn}`; // another view, or «إعادة العرض»: the cards come in again

  return <section ref={box} className={`ht ${wide ? "wide" : ""}`} aria-label="شجرة السنة">
    <header className="ht-top">
      <div className="ht-hd" aria-live="polite"><p>سنة {year}، من دفاتر دفترة{data.auto ? `. السنة الجديدة لم يُسجَّل فيها شيء بعد، فهذه ${year}` : ""}</p><h2>{title}</h2></div>
      <div className="ht-tools" ref={tools}>
        <input className="ht-q ht-gl" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث في الشجرة" aria-label="ابحث في الشجرة" autoComplete="off" />
        {q.trim() && <div className="ht-hits">{hits.map(h => <button key={`${h.t}${h.path}`} type="button" onClick={() => { setQ(""); goTab(h.t, h.path); }}><bdi>{h.n}</bdi><small>{h.where}</small></button>)}{!hits.length && <p>لا شيء بهذا الاسم</p>}</div>}
        <button type="button" className="ht-tb ht-gl max-sm:!hidden" onClick={() => setTurn(x => x + 1)}>إعادة العرض</button>
        <button type="button" className="ht-tb ht-gl" aria-pressed={night} onClick={flipNight}>{night ? "نهاري" : "ليلي"}</button>
      </div>
    </header>
    <div className="ht-bar">
      <div className="ht-tabs ht-gl" role="tablist" aria-label="زاوية العرض">{TABS.map(([t, label]) => <button key={t} type="button" role="tab" aria-selected={t === view.t} onClick={() => { if (t !== view.t) goTab(t); }}>{label}</button>)}</div>
      {data.years.length > 1 && <div className="ht-tabs ht-gl" role="group" aria-label="السنة">{data.years.map(y => <button key={y} type="button" aria-pressed={y === data.months[0]} onClick={() => { if (y !== data.months[0]) onYear(y); }}><span className="n">{y.endsWith("-01") ? y.slice(0, 4) : `${y.slice(0, 4)}/${Number(y.slice(2, 4)) + 1}`}</span></button>)}</div>}
      {fc && <><div className="ht-tabs ht-gl" role="group" aria-label="الفترة">{([[false, "حتى اليوم"], [true, "متوقع آخر السنة"]] as const).map(([f, label]) => <button key={label} type="button" aria-pressed={view.f === f} onClick={() => setView({ ...view, f })}>{label}</button>)}</div>
        <div className="ht-pace"><label htmlFor="ht-x">لو تغيّرت المبيعات القادمة</label><input id="ht-x" type="range" min={70} max={140} value={Math.round(view.x * 100)} onChange={e => setView({ ...view, x: Number(e.target.value) / 100, f: true })} /><b className="n">{view.x > 1 ? "+" : view.x < 1 ? "−" : ""}{Math.abs(Math.round(view.x * 100) - 100)}%</b></div></>}
    </div>

    <section ref={stage} className="ht-stage" aria-label="الشجرة">
      <canvas ref={canvas} aria-hidden="true" />
      <button ref={core} type="button" className="ht-core" onClick={pressCore} aria-label={`${root.n} ${pctText(ratio(root, lens))} ${rootSays}. اضغط شهرًا في الحلقة لتراه`}>
        <span><b data-cp className="n" /><i>{rootSays}</i></span><span className="ht-cap"><b data-cv /><span>{root.n}، والحلقة شهور السنة</span></span></button>
      <div key={stageKey} className={`ht-col ${wide && root.kids.length > 6 ? "tight" : ""}`}>{root.kids.map((n, i) => <Fragment key={n.id}>{card(n, n.id, i)}{!wide && n.id === open && kids.length > 0 && <div className="ht-kid" key={`k-${open}`}>{kids}</div>}</Fragment>)}</div>
      {wide && <div key={`${stageKey}-${open}`} className={`ht-col ht-kid ${kids.length > 6 ? "tight" : ""}`}>{kids}</div>}
      <aside ref={pan} className="ht-pan" aria-label="تفاصيل المختار">
        <div aria-live="polite"><p className="ht-cr">{where}، {when}</p><h3><bdi>{node.n}</bdi></h3></div>
        <div className="ht-big"><b className="n">{pctText(p ?? own)}</b><span className="ht-cr">{p !== null ? measure(node) : own !== null ? "هامش صافي الربح" : "لا شيء للمقارنة"}</span></div>
        <div className="ht-mt" aria-hidden="true">{Array.from({ length: 39 }, (_, i) => <i key={i} className={i === 30 && p !== null ? "g" : i < lit ? tone : ""} />)}</div>
        <dl className="ht-fc">{facts.map(([k, v, c]) => <div key={k}><dt>{k}</dt><dd className={c}>{v}</dd></div>)}</dl>
        <div className="ht-row"><span>شهرًا بشهر</span><span>{yearTarget(node) > 0 ? `الخط الذهبي هو ${word}` : ""}</span></div>
        <div key={view.t + sel} className={`ht-ch ${lens.m !== null ? "pick" : ""}`}>{data.months.map((m, i) => { const ahead = i > data.td, okBar = node.pm[i] < 1e-6 ? node.mix && !before(i) ? "ok" : "mu" : (node.low ? bars[i] <= node.pm[i] * 1.01 : bars[i] >= node.pm[i] * .99) ? "ok" : "no";
          const label = `${monthName(i)}: ${before(i) ? "قبل بداية الحسابات" : ahead && !lens.f ? "لم يأتِ بعد" : `${amount(bars[i])} ريال${ahead ? " متوقع" : ""}`}${node.pm[i] > 0 ? `، و${word} ${amount(node.pm[i])}` : ""}`;
          return <button key={m} type="button" aria-pressed={lens.m === i} aria-label={label} title={label} onClick={() => pickMonth(lens.m === i ? null : i)}><u><i className={`${bars[i] < 0 ? "no" : okBar} ${ahead || (i === data.td && lens.f && !over) ? "f" : ""}`} style={{ height: Math.abs(bars[i]) / top * 104 }} />{node.pm[i] > 0 && <s style={{ bottom: node.pm[i] / top * 104 }} />}</u><small title={MONTHS_AR[Number(m.slice(5, 7)) - 1]}>{Number(m.slice(5, 7))}</small></button>; })}</div>
        <p className="ht-say">{said}</p>
        <div className="ht-act">
          {noGoal && !over ? <button type="button" className="ht-go" onClick={() => document.getElementById("goal")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })}>سجّل هدف السنة</button>
            : party ? <button type="button" className="ht-go" onClick={() => openParty("client", party)}>كشف حساب العميل</button>
            : <button type="button" className="ht-go" onClick={() => go(OPENS[view.t][0])}>{OPENS[view.t][1]}</button>}
          <button type="button" className="ht-gl" onClick={speak}>اسمعها</button>
        </div>
      </aside>
    </section>
    {!panSeen && (sel !== "r" || lens.m !== null) && <button type="button" className="ht-mini" onClick={() => pan.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })}><span><b>{node.n}</b><small>{notYet(lens) ? "-" : `${amount(a)} ريال`}</small></span><b className={`n ${tone} !text-[20px]`}>{p === null && own === null ? "" : pctText(p ?? own)}</b><small>التفاصيل</small></button>}
  </section>;
}
