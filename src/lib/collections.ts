import { addMonths, monthEnd, monthLabel, r2, whole as k } from "@/lib/fmt";
/**
 * What has to be collected from customers (or paid to suppliers) in a month: everything already overdue
 * plus everything falling due before the month ends. Pure — the API feeds it the open documents.
 */
export type OpenDoc = { id: number; no: string; date: string; party: string; party_id?: number | null; unpaid: number; due: string };
export type Status = "overdue" | "week" | "month";
export type Row = OpenDoc & { status: Status; days: number };
export type Group = { key: string; party: string; party_id: number | null; total: number; overdue: number; due: number; oldest: number; next_due: string | null; rows: Row[] };

const DAY = 864e5;
/** One customer = one Daftra id (the name only when Daftra gave none), so two customers sharing a name never merge. */
const keyOf = (d: Pick<OpenDoc, "party" | "party_id">) => d.party_id != null ? `id:${Number(d.party_id)}` : `n:${d.party}`;
/** How late the overdue money is: 1–30, 31–60, 61–90 and over 90 days. */
export type Age = { d30: number; d60: number; d90: number; over: number };
export const AGES: Array<[keyof Age, string]> = [["d30", "1 – 30 يوم"], ["d60", "31 – 60 يوم"], ["d90", "61 – 90 يوم"], ["over", "أكثر من 90 يوم"]];
export const ageOf = (days: number): keyof Age | null => days <= 0 ? null : days <= 30 ? "d30" : days <= 60 ? "d60" : days <= 90 ? "d90" : "over";
const noAge = (): Age => ({ d30: 0, d60: 0, d90: 0, over: 0 });
const roundAge = (a: Age): Age => ({ d30: r2(a.d30), d60: r2(a.d60), d90: r2(a.d90), over: r2(a.over) });
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * `month` is YYYY-MM. Overdue = due before today (always included, whatever the month).
 * Due = from max(today, month start) to the month's last day; "week" = within the next 7 days.
 * A past month shows only what is still overdue.
 */
export function collectionPlan(docs: OpenDoc[], month: string, today: string) {
  const start = `${month}-01`, end = monthEnd(month), from = start > today ? start : today, week = iso(t(today) + 6 * DAY);
  const rows: Row[] = [];
  for (const d of docs) {
    if (!(d.unpaid > 0)) continue;
    const days = Math.round((t(today) - t(d.due)) / DAY); // > 0 late, <= 0 days left
    if (d.due < today) rows.push({ ...d, status: "overdue", days });
    else if (d.due >= from && d.due <= end) rows.push({ ...d, status: d.due <= week ? "week" : "month", days });
  }
  rows.sort((a, b) => a.due.localeCompare(b.due) || b.unpaid - a.unpaid);
  const sum = (s?: Status) => r2(rows.filter(r => !s || r.status === s).reduce((a, r) => a + r.unpaid, 0));
  const by = new Map<string, Group>();
  for (const r of rows) {
    const k = keyOf(r);
    const g = by.get(k) || { key: k, party: r.party, party_id: r.party_id ?? null, total: 0, overdue: 0, due: 0, oldest: 0, next_due: null, rows: [] };
    g.total += r.unpaid; g.rows.push(r);
    if (r.status === "overdue") { g.overdue += r.unpaid; g.oldest = Math.max(g.oldest, r.days); }
    else { g.due += r.unpaid; if (!g.next_due || r.due < g.next_due) g.next_due = r.due; }
    by.set(k, g);
  }
  // most urgent first: overdue money, then the oldest, then the biggest
  const groups = [...by.values()].map(g => ({ ...g, total: r2(g.total), overdue: r2(g.overdue), due: r2(g.due) }))
    .sort((a, b) => (b.overdue > 0 ? 1 : 0) - (a.overdue > 0 ? 1 : 0) || b.oldest - a.oldest || b.total - a.total);
  return {
    month, today, from, end, week_end: week,
    totals: { required: sum(), overdue: sum("overdue"), week: sum("week"), month: sum("month"), due: r2(sum("week") + sum("month")),
      parties: groups.length, overdue_parties: groups.filter(g => g.overdue > 0).length, invoices: rows.length },
    rows, groups,
  };
}

/** Money received in [from, to] (customer payments). */
export const receivedIn = (payments: Array<{ date: string; amount: number }>, from: string, to: string) =>
  r2(payments.filter(p => p.date >= from && p.date <= to).reduce((s, p) => s + p.amount, 0));

/** A ready WhatsApp reminder for one customer's open invoices. */
export function reminderText(g: Pick<Group, "party" | "total" | "overdue" | "rows">) {
  const lines = g.rows.slice(0, 8).map(r => `• فاتورة ${r.no} بتاريخ ${r.date}: ${k(r.unpaid)} ر.س${r.status === "overdue" ? ` (متأخرة ${r.days} يوم)` : ` (تستحق ${r.due})`}`);
  return `السلام عليكم ${g.party}،\nنودّ تذكيركم بالمستحق لنا لديكم ${k(g.total)} ر.س${g.overdue ? `، منه ${k(g.overdue)} ر.س تجاوز موعد استحقاقه` : ""}:\n${lines.join("\n")}\nنرجو تأكيد موعد السداد. شكراً لكم.`;
}

/* ───────── month by month ───────── */
/** `overdue` = the part of the amount that is already late (only the current month carries it). */
export type Bucket = { key: string; label: string; amount: number; overdue: number; invoices: number; parties: number };
export type PartyLine = { key: string; party: string; party_id: number | null; dup: boolean; age: Age; total: number; overdue: number; selected: number; after: number; oldest: number; next_due: string | null; rows: Row[] };


/** Which month an open document has to be collected in: overdue always goes to the current month; past the horizon = "later". */
export function bucketOf(due: string, today: string, horizon: string) {
  if (due < today) return today.slice(0, 7);
  const m = due.slice(0, 7);
  return m <= horizon ? m : "later";
}

/**
 * The open documents split into this month and the next `ahead` months, then "later". Overdue money is always
 * collected in the current month (and shown as overdue there); a future month holds only what falls due in it.
 * `sel` picks one bucket; every party gets its full open balance, the overdue part, the selected part and what comes after.
 */
export function monthlyPlan(docs: OpenDoc[], today: string, sel: string, ahead = 5) {
  const cur = today.slice(0, 7), horizon = addMonths(cur, ahead);
  const keys = [...Array.from({ length: ahead + 1 }, (_, i) => addMonths(cur, i)), "later"];
  const rows: Row[] = docs.filter(d => d.unpaid > 0).map(d => {
    const days = Math.round((t(today) - t(d.due)) / DAY);
    const status: Status = d.due < today ? "overdue" : days > -7 ? "week" : "month";
    return { ...d, status, days };
  }).sort((a, b) => a.due.localeCompare(b.due) || b.unpaid - a.unpaid);
  const monthOf = (r: Row) => bucketOf(r.due, today, horizon);
  const add = (rs: Row[]) => r2(rs.reduce((s, r) => s + r.unpaid, 0));
  const buckets: Bucket[] = keys.map(k => { const rs = rows.filter(r => monthOf(r) === k);
    return { key: k, label: k === "later" ? "لاحقًا" : monthLabel(k), amount: add(rs), overdue: add(rs.filter(r => r.status === "overdue")), invoices: rs.length, parties: new Set(rs.map(keyOf)).size }; });
  const selKey = keys.includes(sel) ? sel : cur;
  const isAfter = (r: Row) => selKey !== "later" && (monthOf(r) === "later" || monthOf(r) > selKey);
  const by = new Map<string, PartyLine>();
  for (const r of rows) {
    const k = keyOf(r);
    const p = by.get(k) || { key: k, party: r.party, party_id: r.party_id ?? null, dup: false, age: noAge(), total: 0, overdue: 0, selected: 0, after: 0, oldest: 0, next_due: null, rows: [] };
    p.total += r.unpaid; p.rows.push(r);
    if (r.status === "overdue") { p.overdue += r.unpaid; p.oldest = Math.max(p.oldest, r.days); p.age[ageOf(r.days)!] += r.unpaid; } else if (!p.next_due || r.due < p.next_due) p.next_due = r.due;
    if (monthOf(r) === selKey) p.selected += r.unpaid; else if (isAfter(r)) p.after += r.unpaid;
    by.set(k, p);
  }
  // the name on the customer's newest invoice (a customer renamed in Daftra shows under the new name)
  for (const p of by.values()) p.party = p.rows.reduce((a, r) => r.date >= a.date ? r : a).party;
  const names = new Map<string, number>(); for (const p of by.values()) names.set(p.party, (names.get(p.party) || 0) + 1);
  const parties = [...by.values()].map(p => ({ ...p, dup: (names.get(p.party) || 0) > 1, age: roundAge(p.age), total: r2(p.total), overdue: r2(p.overdue), selected: r2(p.selected), after: r2(p.after) }))
    .sort((a, b) => b.selected - a.selected || b.total - a.total);
  const sum = (f: (p: PartyLine) => number) => r2(parties.reduce((s, p) => s + f(p), 0));
  const b = buckets.find(x => x.key === selKey)!;
  return {
    today, current: cur, sel: selKey, label: b.label, buckets, parties,
    totals: { open: sum(p => p.total), overdue: sum(p => p.overdue), selected: b.amount, selected_overdue: b.overdue, selected_due: r2(b.amount - b.overdue),
      parties_selected: parties.filter(p => p.selected > 0).length,
      age: roundAge(rows.filter(r => r.status === "overdue").reduce((a, r) => { a[ageOf(r.days)!] += r.unpaid; return a; }, noAge())),
      // what has to come in by the end of the selected month: the current month (with the overdue) + every month up to it
      by_end: selKey === "later" ? sum(p => p.total) : r2(buckets.filter(x => x.key !== "later" && x.key <= selKey).reduce((s, x) => s + x.amount, 0)) },
  };
}

/** The payment schedule by week: overdue, this week (the next 7 days), next week, the week after, later. */
export const WEEKS = [["late", "متأخر"], ["w1", "هذا الأسبوع"], ["w2", "الأسبوع القادم"], ["w3", "بعد أسبوعين"], ["later", "لاحقاً"]] as const;
export type WeekKey = typeof WEEKS[number][0];
export function weekOf(due: string, today: string): WeekKey {
  if (due < today) return "late";
  const plus = (n: number) => { const t = new Date(`${today}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  return due <= plus(7) ? "w1" : due <= plus(14) ? "w2" : due <= plus(21) ? "w3" : "later";
}
