import { r2 } from "@/lib/fmt";

/**
 * Bank reconciliation, kept pure: the bank's statement (exported as CSV from online banking) against the bank account's
 * movements in the Daftra journal. A movement matches a statement row with the same amount within a few days; what is
 * left on either side is what the accountant has to look at (bank charges not booked, cheques not yet cleared…).
 */
export type StRow = { date: string; description: string; amount: number };   // + money in, − money out
export type BookRow = { date: string; entry_id: number; description: string; amount: number };   // debit − credit on the bank account

/** A real calendar day written YYYY-MM-DD (2026-02-31 and 2026-13-01 are not). */
export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}
/** The matching window in days: 0–30; absent or blank = 5 (0 stays 0: same-day only). null = not a valid window. */
export function parseDays(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return 5;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 30 ? n : null;
}
const toDate = (s: string): string | null => {
  const t = s.trim().replace(/^"|"$/g, "");
  let out: string | null = null;
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); if (m) out = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  else { m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); if (m) out = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
  return out && isRealDate(out) ? out : null;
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
  const OUT = /debit|withdraw|مدين|سحب|مسحوب/, IN = /credit|deposit|دائن|إيداع|ايداع|مودع/;
  const iOut = find(OUT), iIn = find(IN);
  // debit and credit columns win; one signed amount column is taken only without them, and never a debit or credit header
  // itself («المبلغ المدين» is the debit column, not the amount)
  const iAmt = (iOut >= 0 || iIn >= 0) && iOut !== iIn ? -1 : head.findIndex(h => /^amount$|المبلغ|^مبلغ/.test(h) && !OUT.test(h) && !IN.test(h));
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

/**
 * Matches statement rows to book movements of the same amount (to the halala) within `days` days, each movement used once.
 * The result is optimal: the largest number of matches, then among those the least total day difference; ties are broken
 * the same way every time (earlier rows first, input order within a day).
 *
 * Per amount, both sides sorted by date: an optimal matching of points on a line never needs crossing pairs (uncrossing two
 * pairs never lengthens either the total or the longest gap, so it stays within `days`), so a DP over the two sorted lists
 * finds it. Value = matches × 1e6 − total gap, exact in a double for any statement this route accepts (≤ 5000 rows × 30 days).
 */
export function matchBank(st: StRow[], book: BookRow[], days = 5) {
  const cents = (n: number) => Math.round(n * 100);
  const byDate = <T extends { date: string }>(xs: Array<{ x: T; i: number }>) => xs.sort((a, b) => a.x.date.localeCompare(b.x.date) || a.i - b.i);
  const groups = new Map<number, { s: Array<{ x: StRow; i: number }>; b: Array<{ x: BookRow; i: number }> }>();
  const g = (k: number) => groups.get(k) || groups.set(k, { s: [], b: [] }).get(k)!;
  st.forEach((x, i) => g(cents(x.amount)).s.push({ x, i }));
  book.forEach((x, i) => g(cents(x.amount)).b.push({ x, i }));
  const pairOf = new Map<number, { b: number; gap: number }>(), usedB = new Set<number>();
  // within one amount, rows and movements more than `days` apart from everything before them start a new cluster that
  // nothing earlier can pair with: each cluster is solved on its own, keeping the DP tables small
  const clusters: Array<{ s: Array<{ x: StRow; i: number }>; b: Array<{ x: BookRow; i: number }> }> = [];
  for (const { s, b } of groups.values()) {
    if (!s.length || !b.length) continue;
    const all = [...s.map(r => ({ d: r.x.date, side: 0 as const, r })), ...b.map(r => ({ d: r.x.date, side: 1 as const, r }))]
      .sort((p, q) => p.d.localeCompare(q.d) || p.side - q.side || p.r.i - q.r.i);
    let cur = { s: [] as Array<{ x: StRow; i: number }>, b: [] as Array<{ x: BookRow; i: number }> }, last = "";
    for (const e of all) {
      if (last && (Date.parse(`${e.d}T00:00:00Z`) - Date.parse(`${last}T00:00:00Z`)) / 864e5 > days) { clusters.push(cur); cur = { s: [], b: [] }; }
      if (e.side === 0) cur.s.push(e.r as { x: StRow; i: number }); else cur.b.push(e.r as { x: BookRow; i: number });
      last = e.d;
    }
    clusters.push(cur);
  }
  for (const { s, b } of clusters) {
    if (!s.length || !b.length) continue;
    byDate(s); byDate(b);
    const n = s.length, m = b.length, W = m + 1;
    const dn = s.map(r => Date.parse(`${r.x.date}T00:00:00Z`) / 864e5), dm = b.map(r => Date.parse(`${r.x.date}T00:00:00Z`) / 864e5);
    // V = best value of the first i rows against the first j movements (two rolling rows); C = the move taken at every
    // cell (1 skip the row, 2 skip the movement, 3 pair them) — one byte a cell, for the walk back
    let prev = new Float64Array(W), row = new Float64Array(W);
    const C = new Uint8Array((n + 1) * W);
    for (let j = 1; j <= m; j++) C[j] = 2;
    for (let i = 1; i <= n; i++) {
      row[0] = 0; C[i * W] = 1;
      for (let j = 1; j <= m; j++) {
        let best = prev[j], c = 1;
        if (row[j - 1] > best) { best = row[j - 1]; c = 2; }
        const gap = Math.abs(dn[i - 1] - dm[j - 1]);
        if (gap <= days) { const v3 = prev[j - 1] + 1e6 - gap; if (v3 > best) { best = v3; c = 3; } }
        row[j] = best; C[i * W + j] = c;
      }
      [prev, row] = [row, prev];
    }
    for (let i = n, j = m; i > 0 && j > 0;) {
      const c = C[i * W + j];
      if (c === 3) { pairOf.set(s[i - 1].i, { b: b[j - 1].i, gap: Math.round(Math.abs(dn[i - 1] - dm[j - 1])) }); usedB.add(b[j - 1].i); i--; j--; }
      else if (c === 1) i--; else j--;
    }
  }
  const matched: Array<{ st: StRow; book: BookRow; gap: number }> = [], onlyBank: StRow[] = [];
  for (const { x: s, i } of byDate(st.map((x, i) => ({ x, i })))) {
    const p = pairOf.get(i);
    if (p) matched.push({ st: s, book: book[p.b], gap: p.gap }); else onlyBank.push(s);
  }
  const onlyBooks = book.filter((_, i) => !usedB.has(i)).sort((a, b) => a.date.localeCompare(b.date));
  const sum = (xs: Array<{ amount: number }>) => r2(xs.reduce((t, x) => t + x.amount, 0));
  return { matched, only_bank: onlyBank, only_books: onlyBooks, totals: { bank: sum(st), books: sum(book), only_bank: sum(onlyBank), only_books: sum(onlyBooks) } };
}
export type BankMatch = ReturnType<typeof matchBank>;
