/**
 * What the pages send when the owner saves, built from the typed text with the shared amount parser. Each builder either gives the
 * request body or an Arabic error naming the field — and then the page sends nothing, so a typo can never reach the server as NaN
 * (null in JSON), 0 or a misread number. Kept pure so the tests can prove it without a browser.
 */
import { isDay, parseAmount } from "@/lib/amount";

export type Built<T> = { ok: true; body: T } | { ok: false; error: string };

/** «مطابقة كشف المورد»: the balance on the supplier's statement (may be negative: a credit with the supplier) and its date. */
export function supplierConfirmBody(name: string, balance: string, date: string): Built<{ name: string; balance: number; date: string }> {
  const b = parseAmount(balance, { label: "الرصيد حسب كشف المورد", allowNegative: true });
  if (!b.ok) return b;
  if (!isDay(date)) return { ok: false, error: "أدخل تاريخ الكشف بصيغة صحيحة." };
  return { ok: true, body: { name, balance: b.value!, date } };
}

/** «هدف الربح»: the year's goal in riyals and, for the seasons the history can't tell, the owner's lift in percent. */
export function goalBody(from: string, total: string, lift: Array<{ season: string; label: string; value: string; learned: boolean }>):
  Built<{ from: string; total: number; lift: Record<string, number> }> {
  const t = parseAmount(total, { label: "هدف صافي الربح" });
  if (!t.ok) return t;
  const out: Record<string, number> = {};
  for (const l of lift) {
    if (l.learned) continue;
    const p = parseAmount(l.value, { label: `زيادة ${l.label} %`, allowNegative: true, min: -50, max: 200, decimals: 1 });
    if (!p.ok) return p;
    out[l.season] = Math.round(p.value! * 10) / 1000;
  }
  return { ok: true, body: { from, total: t.value!, lift: out } };
}
/** The goal preview reads the same way; null while the typed goal can't be read (the preview then keeps the saved plan). */
export const goalPreviewTotal = (total: string) => { const t = parseAmount(total, { label: "هدف صافي الربح" }); return t.ok ? t.value : null; };

/**
 * «الموازنة»: every month of the year with every heading's amount (blank or 0: no budget for that heading). A cell that can't be read
 * stops the save with its month and heading named; nothing is dropped silently, and all twelve months are always sent.
 */
export function budgetBody(months: string[], grid: Record<string, Record<string, string>>, label: (k: string) => string, monthName: (m: string) => string):
  Built<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = {};
  for (const m of months) {
    out[m] = {};
    for (const [k, raw] of Object.entries(grid[m] || {})) {
      const v = parseAmount(raw, { label: `${label(k)} في ${monthName(m)}`, allowBlank: true, max: 1e9 - 0.01 });
      if (!v.ok) return v;
      if (v.value) out[m][k] = v.value;
    }
  }
  return { ok: true, body: out };
}
/** One budget cell for the running totals while editing: 0 when blank or not yet readable (the save itself refuses the latter). */
export const budgetCell = (raw: string) => { const v = parseAmount(raw, { allowBlank: true, max: 1e9 - 0.01 }); return v.ok && v.value ? v.value : 0; };

/** «مطابقة البنك»: the statement's closing balance is optional; when typed it must be readable (may be negative). */
export function bankClosing(raw: string): Built<number | null> {
  const c = parseAmount(raw, { label: "الرصيد الختامي حسب الكشف", allowNegative: true, allowBlank: true });
  return c.ok ? { ok: true, body: c.value } : c;
}

/** «السيولة»: an optional amount field (blank: the default figure); `null` body means blank. */
export function optionalMoney(raw: string, label: string, allowNegative = false): Built<number | null> {
  const v = parseAmount(raw, { label, allowBlank: true, allowNegative });
  return v.ok ? { ok: true, body: v.value } : v;
}
/** «السيولة»: each month's expected sales — blank takes the average shown in the field; text that can't be read stops the save. */
export function forecastSales(months: string[], typed: Record<string, string>, avg: number, monthName: (m: string) => string): Built<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const m of months) {
    const v = parseAmount(typed[m], { label: `مبيعات ${monthName(m)}`, allowBlank: true });
    if (!v.ok) return v;
    out[m] = v.value ?? avg;
  }
  return { ok: true, body: out };
}
