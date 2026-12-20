"use client";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { sendJson } from "@/lib/send-json";
import { budgetBody, budgetCell } from "@/lib/input-payloads";
import { CATS, CAT_KEYS, type CatKey } from "@/lib/expenses";
import { KIND_LABEL, monthTotal, yearLabel, type MonthBudget } from "@/lib/opex-budget";
import type { OpexBudgetData } from "@/lib/opex-budget-data";
import { sar, mLabel, Card } from "./kit";

const th = "p-2 text-right font-semibold", td = "p-2 align-top";
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const parse = budgetCell;
type Grid = Record<string, Record<CatKey, string>>;
const toGrid = (months: string[], src: (m: string) => MonthBudget): Grid =>
  Object.fromEntries(months.map(m => [m, Object.fromEntries(CAT_KEYS.map(k => [k, src(m)[k] ? String(Math.round(src(m)[k]!)) : ""])) as Record<CatKey, string>]));

/* ─── «الموازنة»: a budget per heading for each month of the fiscal year, against what Daftra recorded ─── */
export function BudgetSection({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const [from, setFrom] = useState<string | null>(null);
  const [d, setD] = useState<OpexBudgetData | null>(null);
  const [err, setErr] = useState(false);
  const [grid, setGrid] = useState<Grid | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveErr, setSaveErr] = useState("");

  const load = useCallback(async () => {
    setErr(false);
    const j = await fetch(`/api/admin/finance/opex-budget${from ? `?from=${from}` : ""}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (j?.months) setD(j); else setErr(true);
  }, [from]);
  useEffect(() => { setGrid(null); setSaveErr(""); void load(); }, [load]);

  const head = { title: "الموازنة", hint: "موازنة لكل بند من بنود المصروفات في كل شهر من السنة المالية، تُقارن بما سُجّل في دفترة. لا يُكتب شيء في دفترة." };
  if (err) return <Card {...head}><p className="text-sm text-[var(--muted)]">تعذر تحميل الموازنة.</p></Card>;
  if (!d) return <Card {...head}><p className="text-sm text-[var(--muted)]">جارٍ الحساب…</p></Card>;

  const t = d.track, p = d.proposal, months = d.months;
  const has = d.saved || !!d.flat;
  // one request at a time; the grid is kept on any error so nothing typed is lost
  const act = async (call: () => Promise<Response>, ok: string, after: () => void = () => {}) => {
    if (busy) return false;
    setBusy(true); setSaveErr("");
    try {
      const r = await call();
      if (!r.ok) { setSaveErr((await r.json().catch(() => null))?.error || "تعذر الحفظ؛ لم يُغيَّر شيء."); return false; }
      toast(ok, "success"); after(); await load(); onChange(); return true;
    } catch { setSaveErr("تعذر الاتصال بالخادم؛ لم يُحفظ شيء، وبقيت القيم المكتوبة كما هي."); return false; }
    finally { setBusy(false); }
  };
  // the whole year is always sent: a month left out would otherwise lose its saved budget
  const save = (months_: Record<string, MonthBudget>, msg: string) =>
    act(() => sendJson("/api/admin/finance/opex-budget", { from: months[0], months: Object.fromEntries(months.map(m => [m, months_[m] || {}])) }, "PUT"), msg, () => setGrid(null));
  const saveGrid = (g: Grid) => {
    const built = budgetBody(months, g, k => CATS[k as CatKey].label, m => mLabel(m, true));
    if (!built.ok) { setSaveErr(built.error); return; }   // nothing is sent; the saved budget stays as it is
    void save(built.body as Record<string, MonthBudget>, "اعتُمدت الموازنة");
  };
  const remove = async () => {
    if (!confirm(`حذف موازنة سنة ${d.label}؟`)) return;
    await act(() => fetch(`/api/admin/finance/opex-budget?from=${months[0]}`, { method: "DELETE" }), "حُذفت الموازنة");
  };
  const link = (on: boolean) => act(() => sendJson("/api/admin/finance/opex-budget", { link: on }, "PUT"),
    on ? "تُستخدم الموازنة الآن في توقع السيولة ونقطة التعادل وهدف الربح" : "عادت التوقعات إلى متوسط المصروفات المعتاد");
  const startEdit = (src: "saved" | "proposal") => setGrid(toGrid(months, m => src === "proposal" && p ? p.months[m] || {} : d.saved ? d.plan[m] || {} : d.flat || p?.months[m] || {}));
  const proposalTotal = p ? months.reduce((s, m) => s + monthTotal(p.months[m]), 0) : 0;
  const yearTotal = grid ? months.reduce((s, m) => s + CAT_KEYS.reduce((a, k) => a + parse(grid[m][k]), 0), 0) : has ? t.year : proposalTotal;
  const years = d.years.map(y => ({ y, label: yearLabel(Array.from({ length: 12 }, (_, i) => { const [yy, mm] = y.split("-").map(Number); const x = new Date(Date.UTC(yy, mm - 1 + i, 1)); return x.toISOString().slice(0, 7); })) }));
  const paceRows = t.rows.filter(r => r.pace && (r.pace.budget > 0 || r.pace.actual > 0));
  const ck = d.check;

  return <section id="budget" className="scroll-mt-4 min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--card)] px-4 py-4 sm:px-5 sm:py-[18px]">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-[16px] font-bold text-[var(--navy)]">الموازنة · سنة <span dir="ltr">{d.label}</span></h3>
      <div className="flex gap-1 rounded-[10px] bg-[var(--bg)] p-[3px] ring-1 ring-[var(--border)]">{years.map(({ y, label }) =>
        <button key={y} type="button" onClick={() => setFrom(y)} className={`rounded-lg px-3 py-1 text-[12.5px] font-bold ${months[0] === y ? "bg-white text-[var(--navy)] shadow-sm" : "text-[var(--muted)]"}`} dir="ltr">{label}</button>)}</div>
    </div>

    {/* status */}
    <div className={`mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-3 py-2.5 text-[12.5px] ${d.saved ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
      <span className="font-bold">{d.saved ? <>معتمدة{d.approved_at && <> في <span dir="ltr">{d.approved_at}</span></>}</> : d.flat ? "لا توجد موازنة معتمدة لهذه السنة؛ تُقارن الأشهر بالموازنة الشهرية الثابتة السابقة." : "لا توجد موازنة معتمدة لهذه السنة."}</span>
      {d.saved && <label className="flex items-center gap-1.5"><input type="checkbox" checked={d.link} disabled={busy} onChange={e => void link(e.target.checked)} />
        تُستخدم في توقع السيولة ونقطة التعادل وهدف الربح بدلاً من متوسط المصروفات</label>}
      {!d.saved && p && <span>المقترح أدناه من آخر {p.history} {p.history <= 10 ? "أشهر" : "شهراً"} مكتملة.</span>}
      {!d.saved && !p && <span>لا يكفي تاريخ المصروفات لاقتراح موازنة (يلزم ثلاثة أشهر مكتملة)، فاكتبها بنفسك.</span>}
    </div>

    {/* the year in four figures */}
    <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
      <Box label={has || grid ? "موازنة السنة" : "الموازنة المقترحة للسنة"} value={sar(yearTotal)} sub={`${sar(yearTotal / 12)} شهرياً في المتوسط`} />
      {has && t.in_year ? <Box label="المصروف حتى اليوم" value={sar(t.ytd_actual)} sub={`موازنة المدة نفسها ${sar(t.ytd_budget)}`}
        tone={t.ytd_actual > t.ytd_budget * 1.05 ? "bad" : undefined} /> : <Box label="المصروف حتى اليوم" value="—" sub={has ? "السنة لم تبدأ بعد" : "بعد اعتماد الموازنة"} />}
      {has ? <Box label="توقع نهاية السنة" value={sar(t.forecast)} sub={t.forecast - t.year > 0.5 ? `فوق الموازنة بـ${sar(t.forecast - t.year)}` : "ضمن الموازنة"} tone={t.forecast - t.year > 0.5 ? "warn" : undefined} />
        : <Box label="توقع نهاية السنة" value="—" sub="بعد اعتماد الموازنة" />}
      {ck ? <Box label="لهدف الربح بهذه الموازنة" value={sar(ck.needed)} sub={ck.growth === null ? "مبيعات السنة اللازمة" : `مبيعات لازمة: ${ck.growth >= 0 ? `نمو ${ck.growth}%` : `أقل بـ${-ck.growth}%`} عن آخر 12 شهراً`}
        tone={ck.growth !== null && ck.growth > 25 ? "warn" : undefined} />
        : <Box label="هدف الربح" value="—" sub={d.goal?.saved === false ? "لم يُعتمد هدف لهذه السنة" : "لا يُعرف هامش الربح بعد"} />}
    </div>
    {ck && <p className="-mt-2 mb-4 text-[11.5px] leading-5 text-[var(--muted)]">
      هدف ربح {sar(ck.goal)} مع مصروفات {sar(ck.budget)}{ck.extra > 0 ? ` ومصروفات مسجلة في التطبيق ${sar(ck.extra)}` : ""} بهامش مجمل {ck.gm}% يحتاج مبيعات {sar(ck.needed)} في السنة، ومبيعات آخر 12 شهراً {sar(ck.last12)}.
      {ck.room > 0 && ` بمبيعات آخر 12 شهراً يحتمل الهدف مصروفات حتى ${sar(ck.room)} في السنة.`}{ck.room <= 0 && " مبيعات آخر 12 شهراً لا تكفي للهدف ولو بلا مصروفات."}</p>}

    {/* this month's pace */}
    {has && !grid && t.in_year && paceRows.length > 0 && <div className="mb-4">
      <div className="mb-1.5 text-[12px] font-bold text-[var(--muted)]">سير الصرف في {mLabel(d.today.slice(0, 7), true)} حتى يوم {t.day}</div>
      <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">{paceRows.map(r => { const x = r.pace!, max = Math.max(x.budget, x.actual, 1);
        const color = x.state === "over" ? "#b42318" : x.state === "ahead" ? "#c2620e" : "#2e8a5c";
        return <div key={r.cat} className="text-[12px]">
          <div className="flex justify-between gap-2"><b>{CATS[r.cat].label}</b><span className="tabular-nums"><b style={{ color }}>{n0(x.actual)}</b> من {n0(x.budget)}</span></div>
          <div className="relative mt-1 h-2 rounded-full bg-[var(--bg)]">
            <div className="h-full rounded-full" style={{ width: `${Math.min(100, x.actual / max * 100)}%`, background: color }} />
            {x.budget > 0 && <span title={`المعتاد حتى اليوم ${n0(x.expected)}`} className="absolute -top-0.5 h-3 w-0.5 bg-[var(--navy)]" style={{ right: `${Math.min(100, x.expected / max * 100)}%` }} />}
          </div>
          <div className="mt-0.5 text-[10.5px] text-[var(--muted)]">{x.state === "over" ? `تجاوز موازنة الشهر بـ${n0(x.actual - x.budget)}` : x.state === "ahead" ? `يسبق المعتاد حتى اليوم (${n0(x.expected)}) بـ${n0(x.actual - x.expected)}` : `المعتاد حتى اليوم ${n0(x.expected)}`}
            {!x.learned && " · بحسب أيام الشهر"}</div>
        </div>; })}</div>
    </div>}

    {/* the grid */}
    <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[1100px] text-[12px] tabular-nums">
      <thead><tr className="border-b border-[var(--border)] text-[11px] text-[var(--muted)]"><th className={`${th} sticky right-0 bg-[var(--card)]`}>البند</th>
        {months.map(m => <th key={m} className={`${th} ${m === d.today.slice(0, 7) ? "text-[var(--navy)]" : ""}`}>{mLabel(m)}</th>)}<th className={th}>السنة</th></tr></thead>
      <tbody>{CAT_KEYS.map(k => { const r = t.rows.find(x => x.cat === k)!, b = p?.basis[k];
        // outside editing, a heading with no budget and nothing spent is left out
        if (!grid && (has ? !(r.year > 0 || r.months.some(c => (c.actual || 0) > 0)) : !(p && months.some(m => p.months[m]?.[k])))) return null;
        return <tr key={k} className="border-b border-[var(--border)]">
          <td className={`${td} sticky right-0 bg-[var(--card)]`}><b className="whitespace-nowrap">{CATS[k].label}</b>
            {grid && b && (b.monthly > 0 || (b.ratio ?? 0) > 0) && <span className="block whitespace-nowrap text-[10.5px] text-[var(--muted)]">{b.kind === "variable" ? `${b.ratio}% من المبيعات` : `${KIND_LABEL[b.kind].split(":")[0]} ${n0(b.monthly)}`}</span>}
            {grid && <input aria-label={`${CATS[k].label}: كل الأشهر`} placeholder="كل الأشهر" inputMode="decimal" dir="ltr" className="mt-1 w-24 rounded-md border border-[var(--border)] px-1.5 py-0.5 text-[11px]"
              onKeyDown={e => { if (e.key === "Enter") { const v = (e.target as HTMLInputElement).value; setGrid(Object.fromEntries(months.map(m => [m, { ...grid[m], [k]: v }]))); } }}
              onBlur={e => { const v = e.target.value; if (v) setGrid(Object.fromEntries(months.map(m => [m, { ...grid[m], [k]: v }]))); }} />}</td>
          {months.map((m, i) => { const c = r.months[i];
            if (grid) return <td key={m} className={td}><input value={grid[m][k]} onChange={e => { setSaveErr(""); setGrid({ ...grid, [m]: { ...grid[m], [k]: e.target.value } }); }}
              aria-label={`${CATS[k].label} ${mLabel(m, true)}`} inputMode="decimal" dir="ltr" className="w-[72px] rounded-md border border-[var(--border)] px-1.5 py-1 text-[11.5px]" /></td>;
            const bud = has ? c.budget : p?.months[m]?.[k] || 0;
            const bad = has && c.actual !== null && (c.state === "closed" ? c.actual > c.budget + 0.5 : c.state === "current" && r.pace?.state !== "ok");
            return <td key={m} className={`${td} ${c.state === "current" ? "bg-[var(--sky-light)]/40" : ""}`}>
              <div className={has ? "font-bold" : "text-[var(--muted)]"}>{bud ? n0(bud) : "—"}</div>
              {has && c.actual !== null && <div className={`text-[11px] ${bad ? "font-bold text-red-700" : "text-[var(--muted)]"}`}>{n0(c.actual)}</div>}</td>; })}
          <td className={`${td} font-bold`}>{grid ? n0(months.reduce((s, m) => s + parse(grid[m][k]), 0)) : has ? <>{n0(r.year)}<div className={`text-[11px] ${r.over_year > 0.5 ? "text-orange-800" : "font-normal text-[var(--muted)]"}`}>متوقع {n0(r.forecast)}</div></> : n0(months.reduce((s, m) => s + (p?.months[m]?.[k] || 0), 0))}</td>
        </tr>; })}
        <tr className="font-bold"><td className={`${td} sticky right-0 bg-[var(--card)]`}>المجموع</td>
          {months.map((m, i) => { const c = t.totals[i]; const bud = grid ? CAT_KEYS.reduce((s, k) => s + parse(grid[m][k]), 0) : has ? c.budget : monthTotal(p?.months[m]);
            return <td key={m} className={td}>{n0(bud)}{!grid && has && c.actual !== null && <div className="text-[11px] font-normal text-[var(--muted)]">{n0(c.actual)}</div>}</td>; })}
          <td className={td}>{n0(yearTotal)}</td></tr>
      </tbody></table></div>
    {has && !grid && <p className="mt-1 text-[11px] text-[var(--muted)]">في كل خانة: الموازنة بالخط العريض، وتحتها المصروف الفعلي من دفترة؛ بالأحمر ما تجاوز موازنة شهره أو سبق المعتاد في الشهر الجاري.</p>}

    {/* actions */}
    <div className="mt-3 flex flex-wrap gap-2">
      {grid ? <>
        <button type="button" disabled={busy} onClick={() => saveGrid(grid)} className="rounded-lg bg-[var(--navy)] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">احفظ واعتمد</button>
        {p && <button type="button" onClick={() => startEdit("proposal")} className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-bold text-[var(--navy)]">ابدأ من المقترح</button>}
        <button type="button" onClick={() => { setGrid(null); setSaveErr(""); }} className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-bold text-[var(--navy)]">إلغاء</button>
      </> : d.saved ? <>
        <button type="button" onClick={() => startEdit("saved")} className="rounded-lg bg-[var(--navy)] px-3 py-1.5 text-xs font-bold text-white">عدّل الموازنة</button>
        <button type="button" disabled={busy} onClick={() => void remove()} className="rounded-lg border border-red-200 disabled:opacity-50 px-3 py-1.5 text-xs font-bold text-red-700">احذف الموازنة</button>
      </> : <>
        {p && <button type="button" disabled={busy} onClick={() => void save(p.months, "اعتُمدت الموازنة المقترحة")} className="rounded-lg bg-[var(--navy)] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">اعتمد المقترح</button>}
        <button type="button" onClick={() => startEdit("saved")} className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-bold text-[var(--navy)]">{p ? "عدّل قبل الاعتماد" : "اكتب الموازنة"}</button>
      </>}
    </div>
    <p role="alert" aria-live="assertive" className={saveErr ? "mt-2 rounded-xl bg-red-50 px-3 py-2 text-[12.5px] text-red-800" : "sr-only"}>{saveErr}</p>
    {grid && <p className="mt-2 text-[11px] text-[var(--muted)]">اكتب في «كل الأشهر» ثم اضغط Enter لتعبئة الصف كله بالرقم نفسه.</p>}

    <p className="mt-3 text-[11.5px] leading-5 text-[var(--muted)]">
      المقترح: الرواتب والإيجار بمعتادها الشهري (وسيط آخر ستة أشهر)، والرسوم والمصروفات الأخرى بمتوسط آخر 12 شهراً، والتسويق والعينات والشحن والسفر نسبةً من المبيعات المتوقعة،
      فترتفع في أشهر المواسم بالأوزان نفسها التي يوزَّع بها هدف الربح. ويُقاس سير الصرف بما يُصرف عادةً من البند حتى اليوم نفسه من الشهر، لا بعدد الأيام وحده.
    </p>
  </section>;
}

function Box({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "bad" | "warn" }) {
  return <div className={`rounded-xl p-3 ring-1 ${tone === "bad" ? "bg-red-50 ring-red-200" : tone === "warn" ? "bg-amber-50 ring-amber-200" : "bg-[var(--bg)] ring-[var(--border)]"}`}>
    <div className="text-[12px] font-bold text-[var(--muted)]">{label}</div>
    <div className={`mt-1 text-lg font-bold tabular-nums ${tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-900" : "text-[var(--navy)]"}`}>{value}</div>
    <div className="text-[11px] text-[var(--muted)]">{sub}</div>
  </div>;
}
