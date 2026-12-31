"use client";
import { send, sendJson } from "@/lib/send-json";
import { LoadFailed, useLoad } from "@/components/useLoad";
import Link from "next/link";
import { useEffect, useState } from "react";
import { MIN_PASSWORD, passwordProblem } from "@/lib/password-policy";
import { useToast } from "@/components/Toast";
import { ThemeToggle } from "@/components/ThemeToggle";

const box = "rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5";
const inp = "w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm";
const btn = "rounded-full bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white disabled:opacity-60";
const lbl = "mb-1 block text-xs font-bold text-[var(--muted)]";

/** What stands in a settings box until its saved values are read: no field and no save button, so blanks are never saved over them. */
const Wait = ({ title, err, retry, wide }: { title: string; err: string; retry: () => void; wide?: boolean }) => <div className={`${box}${wide ? " lg:col-span-2" : ""}`}>
  <div className="mb-2 text-sm font-bold">{title}</div>
  {err ? <LoadFailed error={err} retry={retry} /> : <div className="h-24 animate-pulse rounded-xl bg-[var(--bg)]" />}
</div>;

export default function SettingsClient() {
  return <div className="mt-4 grid max-w-5xl grid-cols-1 gap-4 lg:grid-cols-2">
    <Daftra />
    <Books />
    <Company />
    <Briefing />
    <Password />
    <Backup />
    <Security />
    <div className={`${box} flex items-center justify-between gap-3`}>
      <div><div className="text-sm font-bold">المظهر</div><div className="mt-0.5 text-xs text-[var(--muted)]">الوضع الليلي أريح للعين ليلاً. يُحفظ الاختيار على هذا الجهاز.</div></div>
      <ThemeToggle className="flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--navy)]" />
    </div>
  </div>;
}

function Daftra() {
  const toast = useToast();
  const { d: s, err, load } = useLoad<{ connected: boolean; source: string | null; subdomain: string; domain: string; key_hint: string }>("/api/admin/daftra/connection");
  const [sub, setSub] = useState(""); const [domain, setDomain] = useState("daftra.com"); const [key, setKey] = useState(""); const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { if (s) { setSub(s.subdomain || ""); setDomain(s.domain || "daftra.com"); } }, [s]);
  async function connect(test: boolean) {
    setBusy(test ? "test" : "save");
    const r = await sendJson("/api/admin/daftra/connection", { subdomain: sub, domain, api_key: key, test_only: test });
    const j = await r.json().catch(() => null); setBusy(null);
    if (!r.ok) { toast(j?.error || "تعذر الاتصال", "error"); return; }
    if (test) toast("الاتصال بدفترة يعمل ✓", "success"); else { toast("تم الحفظ — بدأت المزامنة، وستظهر الأرقام خلال دقيقة", "success"); setKey(""); void load(); }
  }
  if (!s) return <Wait title="ربط دفترة" err={err} retry={() => void load()} />;
  return <div className={box}>
    <div className="flex items-center justify-between gap-2"><div className="text-sm font-bold">ربط دفترة</div>
      {s && <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${s.connected ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{s.connected ? `مربوط${s.source === "env" ? " من الخادم" : ""}` : "غير مربوط"}</span>}</div>
    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">يقرأ البرنامج من دفترة فقط ولا يعدّل فيها. يُستخرج المفتاح من دفترة: الإعدادات ← مفاتيح API، ويُحفظ مشفّراً على الخادم ولا يظهر مرة أخرى.</p>
    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
      <label className="sm:col-span-2"><span className={lbl}>اسم الحساب (النطاق الفرعي)</span><input dir="ltr" value={sub} onChange={e => setSub(e.target.value)} placeholder="eliteskin" className={inp} /></label>
      <label><span className={lbl}>الموقع</span><select value={domain} onChange={e => setDomain(e.target.value)} className={inp}><option value="daftra.com">daftra.com</option><option value="daftara.com">daftara.com</option></select></label>
      <label className="sm:col-span-3"><span className={lbl}>مفتاح API {s?.key_hint && <>— المحفوظ {s.key_hint} (اتركه فارغاً للاحتفاظ به)</>}</span><input dir="ltr" type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} className={inp} /></label>
    </div>
    <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={!!busy || !sub} onClick={() => void connect(true)} className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--navy)] disabled:opacity-60">{busy === "test" ? "جارٍ الاختبار…" : "اختبار الاتصال"}</button>
      <button type="button" disabled={!!busy || !sub} onClick={() => void connect(false)} className={btn}>{busy === "save" ? "جارٍ الحفظ…" : "حفظ وبدء المزامنة"}</button></div>
  </div>;
}

function Books() {
  const toast = useToast();
  const [v, setV] = useState<string | null>(null); const [gm, setGm] = useState(45); const [nm, setNm] = useState(15);
  const [sp, setSp] = useState("3"); const [pp, setPp] = useState("5"); const [mc, setMc] = useState("10");
  const { d: j, err, load } = useLoad<{ books_start?: string | null; target_gross_margin?: number; target_net_margin?: number; sample_pct?: number | null; promo_pct?: number | null; money_cost_pct?: number | null }>("/api/admin/finance/settings");
  useEffect(() => { if (!j) return; setV(j.books_start || ""); if (j.target_gross_margin) setGm(j.target_gross_margin); if (j.target_net_margin !== undefined) setNm(j.target_net_margin); if (j.sample_pct != null) setSp(String(j.sample_pct)); if (j.promo_pct != null) setPp(String(j.promo_pct)); if (j.money_cost_pct != null) setMc(String(j.money_cost_pct)); }, [j]);
  async function put(body: object, ok: string) {
    const r = await sendJson("/api/admin/finance/settings", body);
    const j = await r.json().catch(() => null); if (r.ok) toast(ok, "success"); else toast(j?.error || "تعذر الحفظ", "error");
  }
  if (!j || v === null) return <Wait title="بداية الحسابات والأهداف" err={err} retry={() => void load()} />;
  return <div className={box}>
    <div className="text-sm font-bold">بداية الحسابات والأهداف</div>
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
      <div className="text-sm font-bold">العينات والدعاية</div>
      <p className="mt-1 text-xs leading-5 text-[var(--muted)]">النسبتان العامتان لجميع الأصناف، وتُحسب بهما ميزانية كل صنف تلقائياً بداية كل شهر: العينات = النسبة × الوحدات المبيعة في الشهر السابق، والدعاية = النسبة × صافي مبيعات الشهر السابق. ويمكن تحديد نسبة مختلفة لأي صنف، أو تعديل ميزانيته يدوياً، من «العينات والدعاية» ← «الميزانيات الشهرية».</p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <label><span className={lbl}>نسبة العينات الافتراضية %</span><input type="number" min={0} max={100} step={0.5} value={sp} onChange={e => setSp(e.target.value)} className={inp} /></label>
        <label><span className={lbl}>نسبة الدعاية الافتراضية %</span><input type="number" min={0} max={100} step={0.5} value={pp} onChange={e => setPp(e.target.value)} className={inp} /></label>
      </div>
      <button type="button" onClick={() => void put({ sample_pct: Number(sp), promo_pct: Number(pp) }, "تم حفظ النسب العامة للعينات والدعاية.")} className={`mt-3 ${btn}`}>حفظ</button>
    </div>
    <div className="mt-5 border-t border-[var(--border)] pt-4">
      <div className="text-sm font-bold">تكلفة الأموال</div>
      <p className="mt-1 text-xs leading-5 text-[var(--muted)]">العائد السنوي الذي كان يمكن أن تحققه أموال الشركاء لو لم تُحبس في آجل العملاء. يخصم «الربح الحقيقي» من كل فاتورة هذه النسبة عن كل يوم بين تاريخها وتاريخ تحصيلها، أو حتى اليوم إن لم تُحصَّل بعد.</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="w-48"><span className={lbl}>تكلفة الأموال السنوية %</span><input type="number" min={0} max={100} step={0.5} value={mc} onChange={e => setMc(e.target.value)} className={inp} /></label>
        <button type="button" onClick={() => void put({ money_cost_pct: Number(mc) }, "تم حفظ تكلفة الأموال.")} className={btn}>حفظ</button>
      </div>
    </div>
  </div>;
}

const CO: Array<[string, string, string, boolean?]> = [["name", "اسم الشركة (عربي)", "مؤسسة / شركة …"], ["name_en", "اسم الشركة (إنجليزي)", "Elite Skin …", true], ["vat", "الرقم الضريبي (15 رقم)", "3xxxxxxxxxxxxx3", true], ["cr", "السجل التجاري", "", true],
  ["address", "العنوان", "المدينة، الحي، الشارع"], ["phone", "الجوال / الهاتف", "+966…", true], ["email", "البريد الإلكتروني", "", true], ["bank", "البنك", "مصرف الراجحي"], ["account_name", "اسم صاحب الحساب", ""], ["iban", "رقم الآيبان", "SA…", true], ["signer", "اسم الموقّع على الكشف", "المدير المالي / المحاسب"]];
/** What gets printed on documents handed to customers (the account statement's letterhead, bank details and signature). */
function Company() {
  const toast = useToast();
  const { d, err, load } = useLoad<Record<string, string>>("/api/admin/finance/company");
  const [v, setV] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  useEffect(() => { if (d) setV(d); }, [d]);
  async function save() {
    setBusy(true);
    const r = await sendJson("/api/admin/finance/company", v);
    const j = await r.json().catch(() => null); setBusy(false);
    if (r.ok) toast("تم حفظ بيانات الشركة.", "success"); else toast(j?.error || "تعذر الحفظ", "error");
  }
  if (!d) return <Wait title="بيانات الشركة على المطبوعات" err={err} retry={() => void load()} />;
  return <div className={box}>
    <div className="text-sm font-bold">بيانات الشركة على المطبوعات</div>
    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">تظهر في رأس كشف الحساب المرسَل إلى العميل (PDF): الاسم والرقم الضريبي والسجل التجاري، وبيانات البنك الذي يحوّل إليه، واسم الموقّع.</p>
    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
      {CO.map(([k, l, ph, ltr]) => <label key={k} className={k === "address" || k === "iban" ? "sm:col-span-2" : ""}><span className={lbl}>{l}</span>
        <input value={v[k] || ""} onChange={e => setV({ ...v, [k]: e.target.value })} placeholder={ph} dir={ltr ? "ltr" : undefined} maxLength={200} className={inp} /></label>)}
    </div>
    <button type="button" disabled={busy} onClick={() => void save()} className={`mt-3 ${btn}`}>حفظ بيانات الشركة</button>
  </div>;
}

function Briefing() {
  const toast = useToast();
  const [webhook, setWebhook] = useState(""); const [hour, setHour] = useState(8); const [last, setLast] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); const [login, setLogin] = useState<string | null>(null);
  const { d: j, err, load } = useLoad<{ webhook?: string; hour?: number; last_sent?: string | null; last_login?: string | null }>("/api/admin/briefing?config=1");
  useEffect(() => { if (!j) return; setWebhook(j.webhook || ""); setHour(j.hour ?? 8); setLast(j.last_sent || null); setLogin(j.last_login || null); }, [j]);
  async function save() { setBusy("save"); const r = await sendJson("/api/admin/briefing", { webhook, hour }); const j = await r.json().catch(() => null); setBusy(null); if (r.ok) toast("تم الحفظ", "success"); else toast(j?.error || "تعذر الحفظ", "error"); }
  async function test() { setBusy("test"); const r = await send("/api/admin/briefing", { method: "POST" }); const j = await r.json().catch(() => null); setBusy(null); if (r.ok) toast("تم الإرسال — راجع القناة التي ربطتها", "success"); else toast(j?.error || "تعذر الإرسال", "error"); }
  if (!j) return <Wait title="التقرير الصباحي" err={err} retry={() => void load()} wide />;
  return <div className={`${box} lg:col-span-2`}>
    <div className="text-sm font-bold">التقرير الصباحي</div>
    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">نص «الملخص» نفسه — الرصيد والتحصيل والموردين والشهر وقائمة اليوم — يُرسَل تلقائياً كل يوم إلى واتساب أو سلاك أو أي خدمة تستقبل Webhook. <Link href="/" className="font-bold text-[var(--navy)] hover:underline">افتح الملخص ‹</Link></p>
    <div className="mt-3 max-w-xl">
      <div className="space-y-3">
        <label className="block"><span className={lbl}>رابط الإرسال التلقائي (Webhook)</span><input dir="ltr" value={webhook} onChange={e => setWebhook(e.target.value)} placeholder="https://..." className={inp} /></label>
        <label className="block"><span className={lbl}>ساعة الإرسال (بتوقيت الرياض)</span><select value={hour} onChange={e => setHour(Number(e.target.value))} className={inp}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select></label>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy === "save"} onClick={() => void save()} className={btn}>{busy === "save" ? "جارٍ الحفظ…" : "حفظ"}</button>
          <button type="button" disabled={busy === "test" || !webhook} onClick={() => void test()} className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--navy)] disabled:opacity-60">{busy === "test" ? "جارٍ الإرسال…" : "إرسال تجريبي الآن"}</button>
        </div>
        <div className="text-[11px] text-[var(--muted)]">{webhook ? `يُرسَل يومياً الساعة ${String(hour).padStart(2, "0")}:00${last ? ` · آخر إرسال ${last}` : ""}` : "لم يُحدَّد رابط — يظهر الملخص في الصفحة الرئيسية فقط."}{login && ` · آخر دخول ${login}`}</div>
      </div>
    </div>
  </div>;
}

type BackupStatus = { last_success: { at: string; file: string; bytes: number; rows: number } | null; last_failure: { at: string; stage: string; message: string } | null; files: number; newest: string | null };
const STAGE: Record<string, string> = { prepare: "تجهيز المجلد", read: "قراءة البيانات", write: "كتابة الملف", verify: "التحقق من الملف", rename: "حفظ الملف", prune: "حذف النسخ القديمة" };
const when = (iso: string) => new Date(iso).toLocaleString("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" });

function Backup() {
  const [st, setSt] = useState<BackupStatus | null>(null); const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/admin/backup/status", { cache: "no-store" }).then(r => r.ok ? r.json() : Promise.reject(new Error(String(r.status))))
      .then(j => { if (live) setSt(j); }).catch(() => { if (live) setErr(true); });
    return () => { live = false; };
  }, []);
  const failedLast = !!st?.last_failure && (!st.last_success || st.last_failure.at > st.last_success.at);
  return <div className={box}>
    <div className="text-sm font-bold">نسخة احتياطية</div>
    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">يأخذ البرنامج نسخة كاملة تلقائياً كل يوم على الخادم (آخر 14 نسخة)، وتشمل البيانات المسجّلة في البرنامج نفسه: المصروفات، والمقاصة والأسعار المتفق عليها، والإعدادات — وهي النسخة التي تُستعاد منها البيانات كاملة. أما بيانات دفترة فتُستعاد تلقائياً بالمزامنة. ويمكنك أيضاً تنزيل نسخة الآن والاحتفاظ بها لديك؛ وهذه النسخة المنزَّلة لا تتضمن كلمة المرور ولا مفاتيح الربط.</p>
    <div className="mt-2 text-xs leading-5" role="status" aria-live="polite">
      {err && <span className="text-[var(--muted)]">تعذّرت قراءة حالة النسخ الاحتياطي.</span>}
      {st && <>
        <div>{st.last_success ? `آخر نسخة ناجحة: ${when(st.last_success.at)} · ${st.last_success.rows.toLocaleString("en")} سجلاً · ${(st.last_success.bytes / 1024).toFixed(0)} ك.ب` : "لم تُسجَّل نسخة يومية ناجحة بعد."}{` · النسخ المحفوظة: ${st.files}`}</div>
        {st.last_failure && <div className={failedLast ? "font-bold text-[var(--danger)]" : "text-[var(--muted)]"}>{`آخر محاولة فاشلة: ${when(st.last_failure.at)} عند ${STAGE[st.last_failure.stage] || st.last_failure.stage}`}{failedLast ? " — النسخة اليومية الأخيرة لم تكتمل، وبقيت النسخ السابقة كما هي." : ""}</div>}
      </>}
    </div>
    <a href="/api/admin/backup" className={`mt-3 inline-block ${btn}`}>تنزيل نسخة احتياطية الآن</a>
  </div>;
}

const EVENT: Record<string, string> = { login_ok: "تسجيل دخول", login_failed: "كلمة مرور خاطئة", login_blocked: "إيقاف مؤقت بعد محاولات خاطئة", logout: "تسجيل خروج",
  password_changed: "تغيير كلمة المرور", password_change_failed: "محاولة تغيير كلمة المرور بكلمة حالية خاطئة", password_change_blocked: "إيقاف محاولات تغيير كلمة المرور",
  daftra_key_changed: "تغيير مفتاح دفترة", backup_download: "تنزيل نسخة احتياطية", export: "تصدير Excel" };
const BAD_EVENT = new Set(["login_failed", "login_blocked", "password_change_failed", "password_change_blocked"]);

/** Sign-ins, wrong passwords and blocks, so the owner can see an attempt that was not theirs. */
function Security() {
  const { d, err, load } = useLoad<{ events: { at: string; kind: string; ip: string; detail: string }[]; suspicious_24h: number }>("/api/admin/security");
  return <div className={box}>
    <div className="text-sm font-bold">الدخول والأمان</div>
    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">آخر عمليات الدخول ومحاولات كلمة المرور. إذا ظهر دخول لم تقم به فغيّر كلمة المرور فورًا، وستُغلق بقية الأجهزة.</p>
    {err && <div className="mt-2"><LoadFailed error={err} retry={() => void load()} /></div>}
    {d && d.suspicious_24h > 0 && <div role="status" className="mt-2 text-xs font-bold text-[var(--danger)]">{`محاولات غير ناجحة خلال آخر 24 ساعة: ${d.suspicious_24h}`}</div>}
    {d && (d.events.length ? <ul className="mt-2 max-h-56 divide-y divide-[var(--border)] overflow-y-auto text-xs leading-5">
      {d.events.map((e, i) => <li key={i} className="flex flex-wrap justify-between gap-x-3 py-1.5"><span className={BAD_EVENT.has(e.kind) ? "font-bold text-[var(--danger)]" : ""}>{EVENT[e.kind] || e.kind}{e.detail ? ` — ${e.detail}` : ""}</span>
        <span className="text-[var(--muted)]">{when(e.at)}{e.ip ? <> · <bdi dir="ltr">{e.ip}</bdi></> : null}</span></li>)}
    </ul> : <div className="mt-2 text-xs text-[var(--muted)]">لا توجد أحداث مسجَّلة بعد.</div>)}
  </div>;
}

function Password() {
  const [cur, setCur] = useState(""); const [nw, setNw] = useState(""); const [again, setAgain] = useState(""); const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const mismatch = again.length > 0 && again !== nw;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg(null);
    { const weak = passwordProblem(nw); if (weak) return setMsg({ ok: false, text: weak }); }
    if (nw !== again) return setMsg({ ok: false, text: "تأكيد كلمة المرور غير مطابق" });
    if (nw === cur) return setMsg({ ok: false, text: "يجب أن تختلف كلمة المرور الجديدة عن الحالية" });
    setBusy(true);
    const r = await sendJson("/api/account/password", { currentPassword: cur, newPassword: nw }, "POST").catch(() => null);
    const j = await r?.json().catch(() => null); setBusy(false);
    if (!r?.ok) return setMsg({ ok: false, text: j?.error || "تعذر تغيير كلمة المرور" });
    setMsg({ ok: true, text: "تم تغيير كلمة المرور. ستطلب الأجهزة الأخرى المسجَّل دخولها كلمة المرور الجديدة." }); setCur(""); setNw(""); setAgain("");
  }
  const t = show ? "text" : "password";
  return <form onSubmit={submit} className={`${box} space-y-3`}>
    <div className="text-sm font-bold">تغيير كلمة المرور</div>
    <label className="block"><span className={lbl}>كلمة المرور الحالية</span><input type={t} autoComplete="current-password" value={cur} onChange={e => setCur(e.target.value)} required className={inp} /></label>
    <label className="block"><span className={lbl}>كلمة المرور الجديدة</span><input type={t} autoComplete="new-password" value={nw} onChange={e => setNw(e.target.value)} required minLength={MIN_PASSWORD} placeholder={`${MIN_PASSWORD} حرفًا على الأقل`} className={inp} /></label>
    <label className="block"><span className={lbl}>تأكيد كلمة المرور الجديدة</span><input type={t} autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} required className={inp} />
      {mismatch && <span className="mt-1 block text-xs text-red-700">غير مطابقة لكلمة المرور الجديدة</span>}</label>
    <label className="flex items-center gap-2 text-xs text-[var(--muted)]"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />إظهار كلمات المرور</label>
    {msg && <div className={`rounded-xl p-3 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-900"}`}>{msg.text}</div>}
    <button type="submit" disabled={busy || mismatch} className={btn}>{busy ? "جارٍ الحفظ…" : "تغيير كلمة المرور"}</button>
  </form>;
}
