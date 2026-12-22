"use client";
import { useState } from "react";
import { sendJson } from "@/lib/send-json";
import { useToast } from "@/components/Toast";
import type { AccData } from "./AccountsHub";

/** Documents in a currency Daftra gave no rate for: they stay in their own currency (wrong in riyals) until the owner sets a rate. */
export function FxAlert({ fx, reload }: { fx: NonNullable<AccData["fx"]>; reload: () => void }) {
  const toast = useToast();
  const [v, setV] = useState<Record<string, string>>({});
  async function save() {
    const rates: Record<string, number> = { ...fx.rates };
    for (const [k, x] of Object.entries(v)) if (Number(x) > 0) rates[k] = Number(x);
    const r = await sendJson("/api/admin/finance/settings", { fx_rates: rates });
    if (!r.ok) toast("تعذر الحفظ", "error"); else { toast("حُفظ سعر الصرف", "success"); reload(); }
  }
  return <div className="rounded-xl bg-red-50 p-3 text-xs leading-6 text-red-900 ring-1 ring-red-200">
    <b>مستندات بعملة أجنبية دون سعر صرف:</b> {fx.missing.map(m => `${m.n} بـ${m.currency}`).join("، ")} — لا تدخل في أي رقم بالريال حتى يُدخَل سعر الصرف: مبيعات الفترة ومشترياتها وإقرارها الضريبي، ومتوسط التكلفة وقيمة المخزون، وأرصدة العملاء والموردين المفتوحة (ما لم يكن الرصيد مأخوذاً من حساب الطرف في دفترة). فهذه الأرقام ناقصة بمقدارها إلى أن يُدخَل السعر.
    اكتب سعر الريال لكل وحدة:
    <span className="mr-2 inline-flex flex-wrap items-center gap-2">{fx.missing.map(m => <label key={m.currency} className="flex items-center gap-1">1 {m.currency} =
      <input value={v[m.currency] ?? ""} onChange={e => setV({ ...v, [m.currency]: e.target.value })} inputMode="decimal" dir="ltr" className="w-20 rounded-lg border border-red-200 bg-white px-2 py-0.5 text-left" /> ر.س</label>)}
      <button type="button" onClick={() => void save()} className="rounded-lg bg-red-700 px-3 py-0.5 font-bold text-white">حفظ</button></span>
  </div>;
}
