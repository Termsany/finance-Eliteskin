/** Small shared helpers used across the CRM — one definition each, safe in the browser and on the server. */
export { riyadhToday } from "@/lib/riyadh-day";


/** YYYY-MM-DD plus n days (calendar days, no time-zone drift). */
export const addDays = (d: string, n: number) => { const t = new Date(`${d.slice(0, 10)}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

/** Whole riyals: 12,400 ر.س (— when empty). */
export const sar = (n: number | null | undefined) => n === null || n === undefined || !Number.isFinite(n) ? "—" : `${Math.round(n).toLocaleString("en-US")} ر.س`;

/** Whole number with thousands separators: 12,400 (for text and messages). */
export const whole = (n: number) => Math.round(n).toLocaleString("en-US");

/** Saudi VAT rate — the one place it is defined. */
export const VAT_RATE = 0.15;

/* ── Rounding ── */
export const r0 = (n: number) => Math.round(n);
export const r1 = (n: number) => Math.round(n * 10) / 10;
export const r2 = (n: number) => Math.round(n * 100) / 100;
/** Rounds parts to halalas so they add up exactly to their rounded sum: largest remainder first, earlier part on a tie. */
export function toHalalas(raw: number[]): number[] {
  const want = Math.round(raw.reduce((t, x) => t + x, 0) * 100);
  const fl = raw.map(x => Math.floor(x * 100 + 1e-7)), left = want - fl.reduce((t, x) => t + x, 0);
  const order = raw.map((x, i) => ({ i, f: x * 100 - fl[i] })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; k < Math.abs(left); k++) fl[order[k % order.length].i] += Math.sign(left);
  return fl.map(c => c / 100);
}
export const r3 = (n: number) => Math.round(n * 1000) / 1000;

/* ── Date arithmetic (YYYY-MM) ── */
export function prevMonth(m: string) { let [y, mo] = m.split("-").map(Number); mo--; if (mo < 1) { mo = 12; y--; } return `${y}-${String(mo).padStart(2, "0")}`; }
export function nextMonth(m: string) { let [y, mo] = m.split("-").map(Number); mo++; if (mo > 12) { mo = 1; y++; } return `${y}-${String(mo).padStart(2, "0")}`; }
export function addMonths(m: string, n: number) { let [y, mo] = m.split("-").map(Number); mo += n; while (mo < 1) { mo += 12; y--; } while (mo > 12) { mo -= 12; y++; } return `${y}-${String(mo).padStart(2, "0")}`; }
/** The last day of a month (YYYY-MM → YYYY-MM-DD). */
export const monthEnd = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
/** Arabic month names, January first. */
export const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
/** «ديسمبر 2026» from YYYY-MM. */
export const monthLabel = (m: string) => `${MONTHS_AR[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

const QN = ["الأول", "الثاني", "الثالث", "الرابع"];
/** The last `n` calendar quarters, oldest first, ending with the one that holds `today` (YYYY-MM-DD). */
export function quarters(today: string, n = 4): Array<{ label: string; from: string; to: string }> {
  let y = +today.slice(0, 4), q = Math.floor((+today.slice(5, 7) - 1) / 3);
  const out: Array<{ label: string; from: string; to: string }> = [];
  for (let i = 0; i < n; i++) {
    const m0 = q * 3 + 1;
    out.unshift({ label: `الربع ${QN[q]} ${y}`, from: `${y}-${String(m0).padStart(2, "0")}-01`, to: monthEnd(`${y}-${String(m0 + 2).padStart(2, "0")}`) });
    if (--q < 0) { q = 3; y--; }
  }
  return out;
}
/** A quarterly filer files and pays the VAT return by the last day of the month after the quarter ends. */
export function vatDeadline(quarterEnd: string): string {
  const y = +quarterEnd.slice(0, 4), m = +quarterEnd.slice(5, 7);
  return monthEnd(m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`);
}
