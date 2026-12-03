"use client";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { ThemeToggle } from "@/components/ThemeToggle";

const box = "rounded-[22px] border border-[var(--border)] bg-[var(--card)] p-5";
const inp = "w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm";
const btn = "rounded-full bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white disabled:opacity-60";
const lbl = "mb-1 block text-xs font-bold text-[var(--muted)]";

export default function SettingsClient() {
  return <div className="mt-4 grid max-w-5xl grid-cols-1 gap-4 lg:grid-cols-2">
    <Daftra />
    <Books />
    <Company />
    <Briefing />
    <Password />
    <Backup />
    <div className={`${box} flex items-center justify-between gap-3`}>
      <div><div className="text-sm font-extrabold">المظهر</div><div className="mt-0.5 text-xs text-[var(--muted)]">الوضع الليلي أريح للعين ليلاً. يُحفظ الاختيار على هذا الجهاز.</div></div>
      <ThemeToggle className="flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--navy)]" />
    </div>
  </div>;
}

function Daftra() {
  const toast = useToast();
  const [s, setS] = useState<{ connected: boolean; source: string | null; subdomain: string; domain: string; key_hint: string } | null>(null);
  const [sub, setSub] = useState(""); const [domain, setDomain] = useState("daftra.com"); const [key, setKey] = useState(""); const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => fetch("/api/admin/daftra/connection", { cache: "no-store" }).then(r => r.json()).then(j => { setS(j); setSub(j.subdomain || ""); setDomain(j.domain || "daftra.com"); }).catch(() => {}), []);
  useEffect(() => { void load(); }, [load]);
  async function send(test: boolean) {
    setBusy(test ? "test" : "save");
    const r = await fetch("/api/admin/daftra/connection", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ subdomain: sub, domain, api_key: key, test_only: test }) });
    const j = await r.json().catch(() => null); setBusy(null);
    if (!r.ok) { toast(j?.error || "تعذر الاتصال", "error"); return; }
    if (test) toast("الاتصال بدفترة يعمل ✓", "success"); else { toast("تم الحفظ — بدأت المزامنة، وستظهر الأرقام خلال دقيقة", "success"); setKey(""); void load(); }
  }
  return <div className={box}>
    <div className="flex items-center justify-between gap-2"><div className="text-sm font-extrabold">ربط دفترة</div>
      {s && <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${s.connected ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{s.connected ? `مربوط${s.source === "env" ? " من الخادم" : ""}` : "غير مربوط"}</span>}</div>
    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">يقرأ البرنامج من دفترة فقط ولا يعدّل فيها. يُستخرج المفتاح من دفترة: الإعدادات ← مفاتيح API، ويُحفظ مشفّراً على الخادم ولا يظهر مرة أخرى.</p>
    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
      <label className="sm:col-span-2"><span className={lbl}>اسم الحساب (النطاق الفرعي)</span><input dir="ltr" value={sub} onChange={e => setSub(e.target.value)} placeholder="eliteskin" className={inp} /></label>
      <label><span className={lbl}>الموقع</span><select value={domain} onChange={e => setDomain(e.target.value)} className={inp}><option value="daftra.com">daftra.com</option><option value="daftara.com">daftara.com</option></select></label>
      <label className="sm:col-span-3"><span className={lbl}>مفتاح API {s?.key_hint && <>— المحفوظ {s.key_hint} (اتركه فارغاً للاحتفاظ به)</>}</span><input dir="ltr" type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} className={inp} /></label>
    </div>
    <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={!!busy || !sub} onClick={() => void send(true)} className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--navy)] disabled:opacity-60">{busy === "test" ? "جارٍ الاختبار…" : "اختبار الاتصال"}</button>
      <button type="button" disabled={!!busy || !sub} onClick={() => void send(false)} className={btn}>{busy === "save" ? "جارٍ الحفظ…" : "حفظ وبدء المزامنة"}</button></div>
  </div>;
}

function Books() {
  const toast = useToast();
  const [v, setV] = useState<string | null>(null); const [gm, setGm] = useState(45); const [nm, setNm] = useState(15);
  const [st, setSt] = useState(""); const [pt, setPt] = useState("");
  const [sp, setSp] = useState("3"); const [pp, setPp] = useState("5");
  useEffect(() => { fetch("/api/admin/finance/settings", { cache: "no-store" }).then(r => r.json()).then(j => { setV(j.books_start || ""); if (j.target_gross_margin) setGm(j.target_gross_margin); if (j.target_net_margin !== undefined) setNm(j.target_net_margin); setSt(j.monthly_sales_target != null ? String(j.monthly_sales_target) : ""); setPt(j.monthly_profit_target != null ? String(j.monthly_profit_target) : ""); if (j.sample_pct != null) setSp(String(j.sample_pct)); if (j.promo_pct != null) setPp(String(j.promo_pct)); }).catch(() => {}); }, []);
  async function put(body: object, ok: string) {
    const r = await fetch("/api/admin/finance/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null); if (r.ok) toast(ok, "success"); else toast(j?.error || "تعذر الحفظ", "error");
  }
  return <div className={box}>
    <div className="text-sm font-extrabold">بداية الحسابات والأهداف</div>
    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">تُحتسب الأرباح والمصروفات من هذا التاريخ. اتركه فارغاً لاحتساب جميع الفواتير. وتبقى المديونيات كاملة في جميع الحالات.</p>
    <div className="mt-3 flex flex-wrap items-end gap-2">
      <label className="flex-1"><span className={lbl}>الحسابات من</span><input type="date" value={v ?? ""} onChange={e => setV(e.target.value)} className={inp} /></label>
      <button type="button" onClick={() => void put({ books_start: v || null }, v ? `أصبحت الحسابات تبدأ من ${v}` : "أصبحت الحسابات تبدأ من أول فاتورة")} className={btn}>حفظ</button>
      <button type="button" onClick={() => { setV(""); void put({ books_start: null }, "أصبحت الحسابات تبدأ من أول فاتورة"); }} className="rounded-full px-3 py-2 text-sm font-bold text-[var(--navy)]">من أول فاتورة</button>
    </div>
    <div className="mt-4 grid grid-cols-2 gap-3">
      <label><span className={lbl}>هامش مجمل الربح المستهدف %</span><input type="number" min={5} max={90} value={gm} onChange={e => setGm(Number(e.target.value))} className={inp} /></label>
      <label><span className={lbl}>صافي الربح المستهدف %</span><input type="number" min={0} max={60} value={nm} onChange={e => setNm(Number(e.target.value))} className={inp} /></label>
    </div>
    <button type="button" onClick={() => void put({ target_gross_margin: gm, target_net_margin: nm }, "تم حفظ الأهداف.")} className={`mt-3 ${btn}`}>حفظ الأهداف</button>
    <div className="mt-5 border-t border-[var(--border)] pt-4">
      <div className="text-sm font-extrabold">هدف الشهر</div>
      <p className="mt-1 text-xs leading-5 text-[var(--muted)]">المبيعات وصافي الربح المستهدفان في الشهر. يُظهر الملخص مدى التقدم نحو الهدف بحسب اليوم من الشهر. اتركه فارغاً إن لم ترغب في تحديد هدف.</p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <label><span className={lbl}>مبيعات الشهر المستهدفة (ر.س)</span><input value={st} onChange={e => setSt(e.target.value)} inputMode="decimal" dir="ltr" placeholder="مثلاً 500000" className={inp} /></label>
        <label><span className={lbl}>صافي ربح الشهر المستهدف (ر.س)</span><input value={pt} onChange={e => setPt(e.target.value)} inputMode="decimal" dir="ltr" placeholder="مثلاً 75000" className={inp} /></label>
      </div>
      <button type="button" onClick={() => void put({ monthly_sales_target: st === "" ? null : Number(st.replace(/,/g, "")), monthly_profit_target: pt === "" ? null : Number(pt.replace(/,/g, "")) }, "تم حفظ هدف الشهر")} className={`mt-3 ${btn}`}>حفظ هدف الشهر</button>
    </div>
    <div className="mt-5 border-t border-[var(--border)] pt-4">
      <div className="text-sm font-extrabold">العينات والدعاية</div>
      <p className="mt-1 text-xs leading-5 text-[var(--muted)]">النسبتان العامتان لجميع الأصناف، وتُحسب بهما ميزانية كل صنف تلقائياً بداية كل شهر: العينات = النسبة × الوحدات المبيعة في الشهر السابق، والدعاية = النسبة × صافي مبيعات الشهر السابق. ويمكن تحديد نسبة مختلفة لأي صنف، أو تعديل ميزانيته يدوياً، من «العينات والدعاية» ← «الميزانيات الشهرية».</p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <label><span className={lbl}>نسبة العينات الافتراضية %</span><input type="number" min={0} max={100} step={0.5} value={sp} onChange={e => setSp(e.target.value)} className={inp} /></label>
        <label><span className={lbl}>نسبة الدعاية الافتراضية %</span><input type="number" min={0} max={100} step={0.5} value={pp} onChange={e => setPp(e.target.value)} className={inp} /></label>
      </div>
      <button type="button" onClick={() => void put({ sample_pct: Number(sp), promo_pct: Number(pp) }, "تم حفظ النسب العامة للعينات والدعاية.")} className={`mt-3 ${btn}`}>حفظ</button>
    </div>
  </div>;
}

const CO: Array<[string, string, string, boolean?]> = [["name", "اسم الشركة (عربي)", "مؤسسة / شركة …"], ["name_en", "اسم الشركة (إنجليزي)", "Elite Skin …", true], ["vat", "الرقم الضريبي (15 رقم)", "3xxxxxxxxxxxxx3", true], ["cr", "السجل التجاري", "", true],
  ["address", "العنوان", "المدينة، الحي، الشارع"], ["phone", "الجوال / الهاتف", "+966…", true], ["email", "البريد الإلكتروني", "", true], ["bank", "البنك", "مصرف الراجحي"], ["account_name", "اسم صاحب الحساب", ""], ["iban", "رقم الآيبان", "SA…", true], ["signer", "اسم الموقّع على الكشف", "المدير المالي / المحاسب"]];
/** What gets printed on documents handed to customers (the account statement's letterhead, bank details and signature). */
function Company() {
  const toast = useToast();
  const [v, setV] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  useEffect(() => { fetch("/api/admin/finance/company", { cache: "no-store" }).then(r => r.json()).then(j => setV(j || {})).catch(() => {}); }, []);
  async function save() {
    setBusy(true);
    const r = await fetch("/api/admin/finance/company", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(v) });
    const j = await r.json().catch(() => null); setBusy(false);
    if (r.ok) toast("تم حفظ بيانات الشركة.", "success"); else toast(j?.error || "تعذر الحفظ", "error");
  }
  return <div className={box}>
    <div className="text-sm font-extrabold">بيانات الشركة على المطبوعات</div>
    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">تظهر في رأس كشف الحساب المرسَل إلى العميل (PDF): الاسم والرقم الضريبي والسجل التجاري، وبيانات البنك الذي يحوّل إليه، واسم الموقّع.</p>
    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
      {CO.map(([k, l, ph, ltr]) => <label key={k} className={k === "address" || k === "iban" ? "sm:col-span-2" : ""}><span className={lbl}>{l}</span>
        <input value={v[k] || ""} onChange={e => setV({ ...v, [k]: e.target.value })} placeholder={ph} dir={ltr ? "ltr" : undefined} maxLength={200} className={inp} /></label>)}
    </div>
    <button type="button" disabled={busy} onClick={() => void save()} className={`mt-3 ${btn}`}>حفظ بيانات الشركة</button>
  </div>;
}

type BLine = { label: string; value: string; tone?: string };
function Briefing() {
  const toast = useToast();
  const [lines, setLines] = useState<BLine[] | null>(null);
  const [webhook, setWebhook] = useState(""); const [hour, setHour] = useState(8); const [last, setLast] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); const [login, setLogin] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/admin/briefing", { cache: "no-store" }).then(r => r.json()).then(j => setLines(j.lines || [])).catch(() => setLines([]));
    fetch("/api/admin/briefing?config=1", { cache: "no-store" }).then(r => r.json()).then(j => { setWebhook(j.webhook || ""); setHour(j.hour ?? 8); setLast(j.last_sent || null); setLogin(j.last_login || null); }).catch(() => {});
  }, []);
  async function save() { setBusy("save"); const r = await fetch("/api/admin/briefing", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ webhook, hour }) }); const j = await r.json().catch(() => null); setBusy(null); if (r.ok) toast("تم الحفظ", "success"); else toast(j?.error || "تعذر الحفظ", "error"); }
  async function test() { setBusy("test"); const r = await fetch("/api/admin/briefing", { method: "POST" }); const j = await r.json().catch(() => null); setBusy(null); if (r.ok) toast("تم الإرسال — راجع القناة التي ربطتها", "success"); else toast(j?.error || "تعذر الإرسال", "error"); }
  const tone = (t?: string) => t === "good" ? "text-emerald-700" : t === "bad" ? "text-red-700" : t === "warn" ? "text-amber-700" : "text-[var(--ink)]";
  return <div className={`${box} lg:col-span-2`}>
    <div className="text-sm font-extrabold">التقرير الصباحي</div>
    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">ملخص يومي سريع للوضع المالي. يمكنك الاطلاع عليه هنا، أو إرساله تلقائياً كل يوم إلى واتساب أو سلاك أو أي خدمة تستقبل Webhook.</p>
    <div className="mt-3 grid gap-4 lg:grid-cols-2">
      <div className="rounded-2xl bg-[var(--sky-light)] p-3">
        <div className="mb-1.5 text-xs font-bold text-[var(--muted)]">ملخص اليوم</div>
        {!lines ? <div className="h-24 animate-pulse rounded-xl bg-[var(--card)]" /> : <div className="space-y-1">{lines.map((l, i) => <div key={i} className="flex justify-between gap-2 text-[13px]"><span className="text-[var(--muted)]">{l.label}</span><b className={`tabular-nums ${tone(l.tone)}`}>{l.value}</b></div>)}</div>}
      </div>
      <div className="space-y-3">
        <label className="block"><span className={lbl}>رابط الإرسال التلقائي (Webhook)</span><input dir="ltr" value={webhook} onChange={e => setWebhook(e.target.value)} placeholder="https://..." className={inp} /></label>
        <label className="block"><span className={lbl}>ساعة الإرسال (بتوقيت الرياض)</span><select value={hour} onChange={e => setHour(Number(e.target.value))} className={inp}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select></label>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy === "save"} onClick={() => void save()} className={btn}>{busy === "save" ? "جارٍ الحفظ…" : "حفظ"}</button>
          <button type="button" disabled={busy === "test" || !webhook} onClick={() => void test()} className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--navy)] disabled:opacity-60">{busy === "test" ? "جارٍ الإرسال…" : "إرسال تجريبي الآن"}</button>
        </div>
        <div className="text-[11px] text-[var(--muted)]">{webhook ? `يُرسَل يومياً الساعة ${String(hour).padStart(2, "0")}:00${last ? ` · آخر إرسال ${last}` : ""}` : "لم يُحدَّد رابط — يظهر التقرير هنا فقط."}{login && ` · آخر دخول ${login}`}</div>
      </div>
    </div>
  </div>;
}

function Backup() {
  return <div className={box}>
    <div className="text-sm font-extrabold">نسخة احتياطية</div>
    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">يأخذ البرنامج نسخة تلقائية يومياً على الخادم (آخر 14 يوماً)، وتشمل البيانات المسجّلة في البرنامج نفسه: المصروفات، والمقاصة والأسعار المتفق عليها، والإعدادات — أما بيانات دفترة فتُستعاد تلقائياً بالمزامنة. ويمكنك أيضاً تنزيل نسخة الآن والاحتفاظ بها لديك.</p>
    <a href="/api/admin/backup" className={`mt-3 inline-block ${btn}`}>تنزيل نسخة احتياطية الآن</a>
  </div>;
}

function Password() {
  const [cur, setCur] = useState(""); const [nw, setNw] = useState(""); const [again, setAgain] = useState(""); const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const mismatch = again.length > 0 && again !== nw;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg(null);
    if (nw.length < 8) return setMsg({ ok: false, text: "يجب ألا تقل كلمة المرور الجديدة عن 8 أحرف" });
    if (nw !== again) return setMsg({ ok: false, text: "تأكيد كلمة المرور غير مطابق" });
    if (nw === cur) return setMsg({ ok: false, text: "يجب أن تختلف كلمة المرور الجديدة عن الحالية" });
    setBusy(true);
    const r = await fetch("/api/account/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ currentPassword: cur, newPassword: nw }) }).catch(() => null);
    const j = await r?.json().catch(() => null); setBusy(false);
    if (!r?.ok) return setMsg({ ok: false, text: j?.error || "تعذر تغيير كلمة المرور" });
    setMsg({ ok: true, text: "تم تغيير كلمة المرور. ستطلب الأجهزة الأخرى المسجَّل دخولها كلمة المرور الجديدة." }); setCur(""); setNw(""); setAgain("");
  }
  const t = show ? "text" : "password";
  return <form onSubmit={submit} className={`${box} space-y-3`}>
    <div className="text-sm font-extrabold">تغيير كلمة المرور</div>
    <label className="block"><span className={lbl}>كلمة المرور الحالية</span><input type={t} autoComplete="current-password" value={cur} onChange={e => setCur(e.target.value)} required className={inp} /></label>
    <label className="block"><span className={lbl}>كلمة المرور الجديدة</span><input type={t} autoComplete="new-password" value={nw} onChange={e => setNw(e.target.value)} required minLength={8} placeholder="8 أحرف على الأقل" className={inp} /></label>
    <label className="block"><span className={lbl}>تأكيد كلمة المرور الجديدة</span><input type={t} autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} required className={inp} />
      {mismatch && <span className="mt-1 block text-xs text-red-700">غير مطابقة لكلمة المرور الجديدة</span>}</label>
    <label className="flex items-center gap-2 text-xs text-[var(--muted)]"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />إظهار كلمات المرور</label>
    {msg && <div className={`rounded-xl p-3 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-900"}`}>{msg.text}</div>}
    <button type="submit" disabled={busy || mismatch} className={btn}>{busy ? "جارٍ الحفظ…" : "تغيير كلمة المرور"}</button>
  </form>;
}
