import { daysBetween, r2 } from "@/lib/fmt";

/**
 * Bank reconciliation, kept pure: the bank's statement (exported as CSV from online banking) against the bank account's
 * movements in the Daftra journal. A movement matches a statement row with the same amount within a few days; what is
 * left on either side is what the accountant has to look at (bank charges not booked, cheques not yet cleared…).
 */
export type StRow = { date: string; description: string; amount: number };   // + money in, − money out
export type BookRow = { date: string; entry_id: number; description: string; amount: number };   // debit − credit on the bank account

const toDate = (s: string): string | null => {
  const t = s.trim().replace(/^"|"$/g, "");
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
};
const toNum = (s: string | undefined): number | null => {
  if (s === undefined) return null;
  const t = s.trim().replace(/^"|"$/g, "").replace(/[,\s]|SAR|ر\.س/gi, "");
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || t.endsWith("-");
  const n = Number(t.replace(/[()]/g, "").replace(/-$/, ""));
  return Number.isFinite(n) ? (neg ? -Math.abs(n) : n) : null;
};
const split = (line: string, sep: string) => {
  const out: string[] = []; let cur = "", q = false;
  for (const ch of line) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ""; } else cur += ch; }
  out.push(cur); return out;
};

/**
 * Reads a statement export: a header row naming the columns (date · description · amount, or debit/withdrawal and
 * credit/deposit), in Arabic or English, separated by commas, semicolons or tabs. Rows without a date or amount are skipped.
 */
export function parseStatement(text: string): { rows: StRow[]; skipped: number; error?: string } {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return { rows: [], skipped: 0, error: "الملف فارغ" };
  const sep = [",", ";", "\t"].sort((a, b) => split(lines[0], b).length - split(lines[0], a).length)[0];
  const head = split(lines[0], sep).map(h => h.trim().toLowerCase());
  const find = (re: RegExp) => head.findIndex(h => re.test(h));
  const iDate = find(/date|تاريخ/), iDesc = find(/desc|narr|detail|بيان|وصف|تفاصيل/);
  const iAmt = find(/^amount$|المبلغ|^مبلغ/), iOut = find(/debit|withdraw|مدين|سحب|مسحوب/), iIn = find(/credit|deposit|دائن|إيداع|ايداع|مودع/);
  if (iDate < 0 || (iAmt < 0 && iOut < 0 && iIn < 0)) return { rows: [], skipped: 0, error: "لم أجد عمود التاريخ وعمود المبلغ (أو المدين والدائن) في الصف الأول" };
  const rows: StRow[] = []; let skipped = 0;
  for (const l of lines.slice(1)) {
    const c = split(l, sep), date = toDate(c[iDate] || "");
    const amount = iAmt >= 0 ? toNum(c[iAmt]) : (toNum(c[iIn]) || 0) - Math.abs(toNum(c[iOut]) || 0);
    if (!date || amount === null || amount === 0) { skipped++; continue; }
    rows.push({ date, description: iDesc >= 0 ? (c[iDesc] || "").trim().replace(/^"|"$/g, "") : "", amount: r2(amount) });
  }
  return { rows, skipped };
}

/** Matches each statement row to one book movement of the same amount within `days`, nearest date first. */
export function matchBank(st: StRow[], book: BookRow[], days = 5) {
  const free = new Set(book.map((_, i) => i));
  const matched: Array<{ st: StRow; book: BookRow; gap: number }> = [], onlyBank: StRow[] = [];
  for (const s of st.slice().sort((a, b) => a.date.localeCompare(b.date))) {
    let best = -1, gap = Infinity;
    for (const i of free) {
      const b = book[i]; if (Math.abs(b.amount - s.amount) >= 0.01) continue;
      const g = Math.abs(daysBetween(b.date, s.date)); if (g <= days && g < gap) { best = i; gap = g; }
    }
    if (best >= 0) { free.delete(best); matched.push({ st: s, book: book[best], gap }); } else onlyBank.push(s);
  }
  const onlyBooks = [...free].map(i => book[i]).sort((a, b) => a.date.localeCompare(b.date));
  const sum = (xs: Array<{ amount: number }>) => r2(xs.reduce((t, x) => t + x.amount, 0));
  return { matched, only_bank: onlyBank, only_books: onlyBooks, totals: { bank: sum(st), books: sum(book), only_bank: sum(onlyBank), only_books: sum(onlyBooks) } };
}
export type BankMatch = ReturnType<typeof matchBank>;
