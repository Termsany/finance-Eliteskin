/**
 * One way to read an amount typed by the owner (or sent by a page), shared by the pages and the routes.
 *
 * Accepts Western and Arabic-Indic digits, the Arabic decimal mark «٫» and thousands mark «٬», and «,» as a thousands separator
 * only in groups of three (1,234.56). Anything it cannot read without guessing — "1,5", "12,34", "1.2.3", "1.234,56" — is refused
 * with an Arabic message, never turned into NaN, 0 or 15. A blank field is an error unless the field allows it (then `null`:
 * "no value"), so a blank is never mistaken for zero and zero is never mistaken for an error.
 */
export type AmountRule = {
  /** Field name for the message, e.g. «الرصيد». */
  label?: string;
  /** Fraction digits allowed (default 2: halalas). */
  decimals?: number;
  min?: number;
  /** Default 1e10. */
  max?: number;
  allowNegative?: boolean;
  /** Default true. */
  allowZero?: boolean;
  /** Blank means "no value" (null) instead of an error. */
  allowBlank?: boolean;
};
export type AmountResult = { ok: true; value: number | null } | { ok: false; error: string };

const DIGITS: Record<string, string> = {};
"٠١٢٣٤٥٦٧٨٩".split("").forEach((d, i) => { DIGITS[d] = String(i); });
"۰۱۲۳۴۵۶۷۸۹".split("").forEach((d, i) => { DIGITS[d] = String(i); });

/** Arabic-Indic / Persian digits → ASCII, «٫» → ".", «٬» and «،» → ",", the minus sign U+2212 → "-". */
export const normalizeDigits = (s: string) =>
  s.replace(/[٠-٩۰-۹]/g, d => DIGITS[d]).replace(/٫/g, ".").replace(/[٬،]/g, ",").replace(/\u2212/g, "-");

const PLAIN = /^\d+(\.\d+)?$/, GROUPED = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
const fmtBound = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export function parseAmount(raw: unknown, rule: AmountRule = {}): AmountResult {
  const { label, decimals = 2, max = 1e10, allowNegative = false, allowZero = true, allowBlank = false } = rule;
  const min = rule.min ?? (allowNegative ? -max : 0);
  const name = label ? `${label}: ` : "";
  const fail = (m: string): AmountResult => ({ ok: false, error: `${name}${m}` });

  let value: number, frac: number;
  if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
    return allowBlank ? { ok: true, value: null } : fail("أدخل المبلغ.");
  } else if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return fail("قيمة غير صالحة.");
    value = raw;
    const s = Math.abs(raw).toString();
    frac = s.includes("e") ? (Math.abs(raw - Math.round(raw * 10 ** decimals) / 10 ** decimals) < 1e-9 ? 0 : decimals + 1) : (s.split(".")[1] || "").length;
  } else if (typeof raw === "string") {
    let s = normalizeDigits(raw.trim()), neg = false;
    if (s[0] === "-" || s[0] === "+") { neg = s[0] === "-"; s = s.slice(1); }
    if (!PLAIN.test(s) && !GROUPED.test(s))
      return fail("صيغة الرقم غير واضحة؛ اكتب الأرقام فقط، والفاصلة للآلاف كل ثلاث خانات، والنقطة للكسر، مثل 1,234.56 أو ١٬٢٣٤٫٥٦.");
    const plain = s.replace(/,/g, "");
    frac = (plain.split(".")[1] || "").length;
    value = Number(plain) * (neg ? -1 : 1);
    if (!Number.isFinite(value)) return fail("الرقم كبير جداً.");
    if (Object.is(value, -0)) value = 0;
  } else {
    return fail("قيمة غير صالحة.");
  }

  if (frac > decimals) return fail(decimals === 0 ? "أدخل عدداً صحيحاً بلا كسور." : decimals === 1 ? "لا يزيد الكسر عن خانة عشرية واحدة." : `لا يزيد الكسر عن ${decimals === 2 ? "خانتين عشريتين" : `${decimals} خانات عشرية`}.`);
  if (value < 0 && !allowNegative) return fail("لا يُقبل مبلغ سالب هنا.");
  if (value === 0 && !allowZero) return fail("لا يُقبل الصفر هنا.");
  if (value < min) return fail(`أقل قيمة مقبولة ${fmtBound(min)}.`);
  if (value > max) return fail(`أعلى قيمة مقبولة ${fmtBound(max)}.`);
  return { ok: true, value };
}

/** A real calendar day `YYYY-MM-DD` (2026-02-31 is refused). */
export function isDay(s: unknown): s is string {
  if (typeof s !== "string" || !/^20\d\d-\d\d-\d\d$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
