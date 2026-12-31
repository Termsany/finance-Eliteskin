"use client";
import { Fragment, useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { sendJson } from "@/lib/send-json";
import { isCompanyLine, type CommBasis, type CommPeriod, type CommPeriodRow, type CommRow, type Tier } from "@/lib/commission";
import type { CommData } from "@/lib/commission-data";
import { sar, pct, mLabel, Card, Hint } from "./kit";

const periodLabel = (p: CommPeriodRow) => p.months.length === 1 ? mLabel(p.months[0], true) : `${mLabel(p.months[0])} – ${mLabel(p.months[2], true)}`;
const STATE = { closed: "انتهت", current: "جارية", ahead: "لم تبدأ" } as const;
type Draft = { tiers: Array<{ from: string; rate: string }>; reps: Record<string, Array<{ from: string; rate: string }>>; basis: CommBasis; period: CommPeriod };
const toDraft = (t: Tier[]) => t.map(x => ({ from: String(x.from), rate: String(x.rate) }));

/* ─── the reps' commissions by their targets, in tiers ─── */
export function CommissionsTab() {
  const toast = useToast();
  const [from, setFrom] = useState<string | null>(null);
  const [d, setD] = useState<CommData | null>(null);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/admin/finance/commissions${from ? `?from=${from}` : ""}`, { cache: "no-store" }).catch(() => null);
    const j = r?.ok ? await r.json().catch(() => null) as CommData | null : null;
    if (!j) { setErr("تعذر تحميل العمولات"); return; }
    setErr(""); setD(j); setEdit(!j.settings.tiers.length);
    setDraft({ tiers: j.settings.tiers.length ? toDraft(j.settings.tiers) : [{ from: "", rate: "" }], reps: Object.fromEntries(Object.entries(j.settings.reps).map(([k, t]) => [k, toDraft(t)])), basis: j.settings.basis, period: j.settings.period });
    setOpen(j.periods.find(p => p.state === "current")?.key ?? null);
  }, [from]);
  useEffect(() => { void load(); }, [load]);

  if (err) return <p className="text-sm text-red-700">{err}</p>;
  if (!d || !draft) return <p className="text-sm text-[var(--muted)]">جارٍ التحميل…</p>;
  const cur = d.periods.find(p => p.state === "current"), last = [...d.periods].reverse().find(p => p.state === "closed");
  const noTiers = !d.settings.tiers.length;

  async function save() {
    const num = (rows: Array<{ from: string; rate: string }>) => rows.filter(r => r.from !== "" || r.rate !== "").map(r => ({ from: Number(r.from), rate: Number(r.rate) }));
    const body = { tiers: num(draft!.tiers), reps: Object.fromEntries(Object.entries(draft!.reps).map(([k, t]) => [k, num(t)])), basis: draft!.basis, period: draft!.period };
    if ([body.tiers, ...Object.values(body.reps)].some(t => t.some(x => !Number.isFinite(x.from) || !Number.isFinite(x.rate) || x.from < 0 || x.rate < 0 || x.rate > 50)))
      return toast("كل شريحة: نسبة إنجاز من 0%، وعمولة بين 0% و50%", "error");
    const r = await sendJson("/api/admin/finance/commissions", body, "PUT");
    if (!r.ok) { toast((await r.json().catch(() => null))?.error || "تعذر الحفظ", "error"); return; }
    toast("حُفظت شرائح العمولة", "success"); await load();
  }

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="text-[12.5px] text-[var(--muted)]">
        العمولة {d.settings.period === "month" ? "شهرية" : "ربع سنوية"} على المبيعات {d.settings.basis === "invoiced" ? "المفوترة (صافي المرتجعات، بلا ضريبة)" : "المحصّلة (بلا ضريبة)"} ·
        الأهداف من «الميدان» {d.targets.at ? `(آخر نسخ ناجح ${(d.targets.status?.last_ok || d.targets.at).slice(0, 16).replace("T", " ")})` : ""}
      </div>
      <div className="flex gap-1 rounded-[10px] bg-[var(--bg)] p-[3px] ring-1 ring-[var(--border)]">
        {d.years.map(y => <button key={y} type="button" onClick={() => setFrom(y)} className={`rounded-lg px-3 py-1 text-[12px] font-bold ${d.months[0] === y ? "bg-white text-[var(--navy)] shadow-sm" : "text-[var(--muted)]"}`}>{y.slice(5) === "01" ? y.slice(0, 4) : `${y.slice(0, 4)}/${Number(y.slice(0, 4)) + 1}`}</button>)}
      </div>
    </div>

    {d.targets.status && !d.targets.status.ok && <p className="rounded-xl bg-red-50 px-4 py-3 text-[13px] font-bold text-red-800 ring-1 ring-red-200">
      تعذر نسخ أهداف المناديب من «الميدان» في آخر محاولة ({d.targets.status.at.slice(0, 16).replace("T", " ")}): {d.targets.status.error}. العمولة أدناه محسوبة على آخر نسخة ناجحة
      {d.targets.status.last_ok ? ` (${d.targets.status.last_ok.slice(0, 16).replace("T", " ")})` : ""} وليست محدّثة.</p>}
    {d.targets.status?.ok && (d.targets.status.changes || []).some(x => x.frozen) && <p className="rounded-xl bg-amber-50 px-4 py-3 text-[13px] text-amber-900 ring-1 ring-amber-200">
      تغيّرت أهداف في أشهر مقفلة ولم تُطبَّق تلقائيًا: {(d.targets.status.changes || []).filter(x => x.frozen).slice(0, 6).map(x => `${x.rep} ${x.month}: ${x.before} ← ${x.after}`).join(" · ")}. لتطبيقها افتح الشهر ثم حدّث من «الميدان».</p>}
    {!d.targets.rows && <p className="rounded-xl bg-amber-50 px-4 py-3 text-[13px] text-amber-900 ring-1 ring-amber-200">لم تُنسخ أهداف المناديب من «الميدان» بعد. تُنسخ مع تحديث العينات (تبويب «العينات والدعاية»)، وبدونها لا تُحسب نسبة الإنجاز ولا العمولة.</p>}

    {/* the tiers: one set for every rep, or a rep's own */}
    <Card title="شرائح العمولة" hint="لكل شريحة: من أي نسبة إنجاز للهدف تبدأ، وكم % من مبيعات المندوب تُصرف عندها. تُطبَّق نسبة أعلى شريحة بلغها المندوب على كل مبيعاته في الفترة. دون الشريحة الأولى لا عمولة."
      right={!edit && <button type="button" onClick={() => setEdit(true)} className="text-xs font-bold text-[var(--navy)] hover:underline">عدّل الشرائح</button>}>
      {!edit ? <div className="flex flex-wrap gap-2 text-[12.5px]">
        {d.settings.tiers.map((t, i) => <span key={i} className="rounded-full bg-[var(--bg)] px-3 py-1 ring-1 ring-[var(--border)]">من {t.from}% من الهدف ← <b>{t.rate}%</b> من المبيعات</span>)}
        {Object.keys(d.settings.reps).length > 0 && <span className="text-[var(--muted)]">· شرائح خاصة: {Object.keys(d.settings.reps).join("، ")}</span>}
      </div> : <div className="space-y-4">
        {noTiers && <p className="text-[13px] leading-6">اكتب شرائح العمولة كما تصرفها لمناديبك. مثال للشكل فقط: من 80% من الهدف ← 1% من المبيعات، ومن 100% ← 2%.</p>}
        <TierRows rows={draft.tiers} set={t => setDraft({ ...draft, tiers: t })} />
        <div className="flex flex-wrap gap-4 text-[12.5px]">
          <label><span className="mb-1 block font-semibold">أساس العمولة</span>
            <select value={draft.basis} onChange={e => setDraft({ ...draft, basis: e.target.value as CommBasis })} className="rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2">
              <option value="invoiced">المبيعات المفوترة</option><option value="collected">المحصّل من العملاء</option></select></label>
          <label><span className="mb-1 block font-semibold">الفترة</span>
            <select value={draft.period} onChange={e => setDraft({ ...draft, period: e.target.value as CommPeriod })} className="rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2">
              <option value="month">شهرية</option><option value="quarter">ربع سنوية (من بداية السنة المالية)</option></select></label>
        </div>
        <div>
          <div className="mb-1 text-[12.5px] font-semibold">شرائح خاصة بمندوب<Hint text="اتركها فارغة ليُحاسَب المندوب بالشرائح العامة." /></div>
          <div className="space-y-2">{d.reps.map(r => { const own = draft.reps[r.name];
            return <div key={r.name} className="rounded-xl bg-[var(--bg)] px-3 py-2">
              <label className="flex items-center gap-2 text-[12.5px]"><input type="checkbox" checked={!!own}
                onChange={e => { const reps = { ...draft.reps }; if (e.target.checked) reps[r.name] = draft.tiers.map(x => ({ ...x })); else delete reps[r.name]; setDraft({ ...draft, reps }); }} />{r.name}</label>
              {own && <div className="mt-2"><TierRows rows={own} set={t => setDraft({ ...draft, reps: { ...draft.reps, [r.name]: t } })} /></div>}
            </div>; })}</div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void save()} className="rounded-full bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white">احفظ الشرائح</button>
          {!noTiers && <button type="button" onClick={() => { setEdit(false); void load(); }} className="rounded-full px-3 py-2 text-sm font-bold text-[var(--navy)]">إلغاء</button>}
        </div>
      </div>}
    </Card>

    {!noTiers && <>
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Box k={cur ? `عمولة ${periodLabel(cur)} حتى اليوم` : "الفترة الحالية"} v={cur ? sar(cur.commission) : "—"} sub={cur ? `مبيعات ${sar(cur.sales)} من هدف ${sar(cur.target)}` : undefined} />
        <Box k={last ? `مستحقة عن ${periodLabel(last)}` : "آخر فترة منتهية"} v={last ? sar(last.commission) : "—"} sub={last && last.sales > 0 ? `${pct(last.commission / last.sales * 100)} من مبيعاتها` : undefined} />
        <Box k="عمولات السنة" v={sar(d.total.commission)} sub={d.total.sales > 0 ? `${pct(d.total.commission / d.total.sales * 100)} من المبيعات` : undefined} />
        <Box k="إنجاز السنة" v={d.total.target > 0 ? pct(d.total.sales / d.total.target * 100) : "—"} sub={`مبيعات ${sar(d.total.sales)} من هدف ${sar(d.total.target)}`} />
      </div>

      {cur && cur.rows.length > 0 && <Card title={`${periodLabel(cur)}: أين يقف كل مندوب`} hint="الشريط: المبيعات حتى اليوم مقابل الهدف، والعلامات حدود الشرائح.">
        <div className="space-y-3">{cur.rows.map(r => <RepBar key={r.rep} r={r} tiers={isCompanyLine(r.rep) ? [] : d.reps.find(x => x.name === r.rep)?.tiers ?? d.settings.tiers} />)}</div>
      </Card>}

      <Card title="الفترات">
        <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[640px] text-[12.5px] tabular-nums">
          <thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]">
            <th className="p-2 text-right">الفترة</th><th className="p-2">الهدف</th><th className="p-2">المبيعات</th><th className="p-2">الإنجاز</th><th className="p-2">العمولة</th><th className="p-2">الحالة</th></tr></thead>
          <tbody>{d.periods.filter(p => p.target > 0 || p.sales !== 0).map(p => <Fragment key={p.key}>
            <tr onClick={() => setOpen(open === p.key ? null : p.key)} className="cursor-pointer border-b border-[var(--border)] hover:bg-[var(--bg)]">
              <td className="p-2 text-right font-semibold">{periodLabel(p)}</td><td className="p-2 text-center">{sar(p.target)}</td><td className="p-2 text-center">{p.state === "ahead" ? "—" : sar(p.sales)}</td>
              <td className="p-2 text-center">{p.target > 0 && p.state !== "ahead" ? pct(p.sales / p.target * 100) : "—"}</td><td className="p-2 text-center font-bold">{p.state === "ahead" ? "—" : sar(p.commission)}</td>
              <td className="p-2 text-center text-[var(--muted)]">{STATE[p.state]}</td></tr>
            {open === p.key && p.rows.map(r => <tr key={r.rep} className="border-b border-[var(--border)] bg-[var(--bg)]">
              <td className="p-2 pr-6 text-right">{r.rep}</td><td className="p-2 text-center">{r.target ? sar(r.target) : "بلا هدف"}</td><td className="p-2 text-center">{sar(r.sales)}</td>
              <td className="p-2 text-center">{pct(r.pct)}</td><td className="p-2 text-center">{sar(r.commission)}{r.tier && <span className="text-[var(--muted)]"> ({r.tier.rate}%)</span>}</td>
              <td className="p-2 text-center text-[11.5px] text-[var(--muted)]">{isCompanyLine(r.rep) ? "خط الشركة، بلا عمولة" : r.next && p.state !== "closed" ? <>ينقصه {sar(r.next.need)} لشريحة {r.next.rate}%</> : r.target ? "" : "لا يُحسب إنجاز بلا هدف"}</td></tr>)}
          </Fragment>)}</tbody>
        </table></div>
      </Card>
    </>}
  </div>;
}

function TierRows({ rows, set }: { rows: Array<{ from: string; rate: string }>; set: (r: Array<{ from: string; rate: string }>) => void }) {
  const inp = "w-24 rounded-lg border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-sm tabular-nums";
  return <div className="space-y-2">
    {rows.map((r, i) => <div key={i} className="flex flex-wrap items-center gap-2 text-[12.5px]">
      من <input type="number" value={r.from} onChange={e => set(rows.map((x, j) => j === i ? { ...x, from: e.target.value } : x))} className={inp} />% من الهدف ←
      <input type="number" step="0.1" value={r.rate} onChange={e => set(rows.map((x, j) => j === i ? { ...x, rate: e.target.value } : x))} className={inp} />% من المبيعات
      <button type="button" onClick={() => set(rows.filter((_, j) => j !== i))} className="text-red-700" aria-label="احذف الشريحة">×</button>
    </div>)}
    <button type="button" onClick={() => set([...rows, { from: "", rate: "" }])} className="rounded-lg border border-[var(--border)] px-3 py-1 text-xs font-bold">+ شريحة</button>
  </div>;
}

function RepBar({ r, tiers }: { r: CommRow; tiers: Tier[] }) {
  const top = Math.max(120, ...tiers.map(t => t.from + 10), (r.pct ?? 0) + 5), w = (v: number) => `${Math.min(100, v / top * 100)}%`;
  return <div className="text-[12.5px]">
    <div className="mb-1 flex flex-wrap justify-between gap-2"><b>{r.rep}</b>
      <span className="text-[var(--muted)]">{sar(r.sales)} من {r.target ? sar(r.target) : "بلا هدف"} · {pct(r.pct)} · {isCompanyLine(r.rep) ? "خط الشركة، بلا عمولة" : <>العمولة <b className="text-[var(--ink)]">{sar(r.commission)}</b></>}
        {r.next && <> · ينقصه <b className="text-[var(--ink)]">{sar(r.next.need)}</b> لشريحة {r.next.rate}% (عمولة {sar(r.next.commission)})</>}</span></div>
    <div className="relative h-2.5 rounded-full bg-[var(--bg)] ring-1 ring-[var(--border)]">
      <div className="h-2.5 rounded-full" style={{ width: w(r.pct ?? 0), background: isCompanyLine(r.rep) ? "var(--navy)" : r.tier ? "#2e8a5c" : "#c2620e" }} />
      {tiers.map(t => <span key={t.from} className="absolute top-[-3px] h-4 w-0.5 bg-[var(--navy)]" style={{ right: w(t.from) }} title={`${t.from}% ← ${t.rate}%`} />)}
    </div>
  </div>;
}

function Box({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-3"><div className="text-[12px] text-[var(--muted)]">{k}</div>
    <div className="mt-0.5 text-[17px] font-bold tabular-nums">{v}</div>{sub && <div className="mt-0.5 text-[11px] text-[var(--muted)]">{sub}</div>}</div>;
}
