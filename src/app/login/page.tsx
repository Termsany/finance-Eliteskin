"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendJson } from "@/lib/send-json";
import { Logo } from "@/components/Logo";

/** Same look as «الميدان»'s sign-in: soft light background, the full logo, one card. */
export default function Login() {
  const router = useRouter();
  const [pw, setPw] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    const r = await sendJson("/api/auth/login", { password: pw }, "POST").catch(() => null);
    const j = await r?.json().catch(() => null);
    setBusy(false);
    // replace the login entry, then refresh so the server components re-render with the new session cookie
    if (r?.ok) { router.replace("/"); router.refresh(); } else setErr(j?.error || "تعذّر تسجيل الدخول.");
  }
  return <div dir="rtl" className="flex min-h-screen items-center justify-center p-4" style={{ background: "radial-gradient(900px 560px at 80% -6%, #d7e7de 0, transparent 70%), radial-gradient(820px 560px at 0% 60%, #d6e3ee 0, transparent 70%), radial-gradient(820px 560px at 70% 110%, #efe6d2 0, transparent 70%), #ecf0f1" }}>
    <div className="w-full max-w-[420px]">
      <div className="mb-6 text-center">
        <Logo variant="full" tone="onLight" markSize={170} className="mb-2 h-auto w-[230px] sm:w-[260px]" />
        <div className="text-[15px] font-bold text-[#a8823f]">المالية</div>
        <div className="mt-0.5 text-xs text-[#5f6b7a]">الحسابات والعملاء والموردين والمصروفات</div>
      </div>
      <form onSubmit={submit} className="fx-glass rounded-[22px] p-6">
        <label className="block text-sm font-bold text-[#1a2533]" htmlFor="pw">كلمة المرور</label>
        <input id="pw" type="password" autoComplete="current-password" autoFocus value={pw} onChange={e => setPw(e.target.value)} required
          className="mt-1.5 w-full rounded-xl border border-[#d9d3c7] bg-white px-4 py-3 text-base text-[#1a2533] outline-none transition focus:border-[#123755] focus:ring-4 focus:ring-[#80bbd9]/25" />
        {err && <div role="alert" className="mt-3 rounded-2xl bg-red-50 p-3 text-sm text-red-800">{err}</div>}
        <button type="submit" disabled={busy || !pw} className="mt-4 w-full rounded-xl bg-[#09233d] py-3 text-sm font-bold text-white transition hover:-translate-y-0.5 disabled:opacity-60">{busy ? "جارٍ الدخول…" : "دخول"}</button>
        <p className="mt-3 text-center text-[11px] text-[#5f6b7a]">نسيت كلمة المرور؟ يُرجى التواصل مع مسؤول الخادم لإعادة تعيينها.</p>
      </form>
    </div>
  </div>;
}
