import { r2 } from "@/lib/fmt";

/**
 * Salary slips: the arithmetic, with no database in it.
 *
 * A slip has three parts. Pay: the monthly wage plus the month's extra earnings (bonus, commission). Deductions: what
 * is taken off that pay (absence, unpaid leave, a penalty, an advance instalment). Reimbursements: company money the
 * employee spent (work expenses, advertising) and gets back with the transfer; they are not pay, so they stand outside
 * the net salary that goes to «مدد».
 *
 *   wage = the monthly wage × paid days ÷ 30 (30 for a whole month)
 *   net salary = wage + earnings − deductions          transfer = net salary + reimbursements
 *
 * A day of absence or unpaid leave is the wage ÷ 30, whatever the month's length: the rule «الميدان» already shows the
 * rep on his leave request.
 */
export type LineKind = "earning" | "reimbursement" | "deduction";
export type Line = { id?: number; kind: LineKind; code: string; label: string; amount: number; days: number | null; source: "manual" | "crm" };

export const CODES: Record<LineKind, Record<string, string>> = {
  earning: { bonus: "مكافأة", commission: "عمولة أو حافز", overtime: "عمل إضافي", other_earning: "استحقاق آخر" },
  reimbursement: { expense: "مصروفات عمل", advertising: "دعاية وتسويق", other_reimbursement: "مبلغ مسترد آخر" },
  deduction: { absence: "غياب", unpaid_leave: "إجازة بدون راتب", penalty: "جزاء", advance: "قسط سلفة", gosi: "تأمينات اجتماعية", other_deduction: "خصم آخر" },
};
/** Lines counted in days: the amount is the wage ÷ 30 for each day. */
export const DAY_CODES = ["absence", "unpaid_leave"];
export const kindOf = (code: string): LineKind | null => (Object.keys(CODES) as LineKind[]).find(k => code in CODES[k]) ?? null;

export const dayAmount = (salary: number, days: number) => r2((salary / 30) * days);

/**
 * The days of `month` an employee is paid for, on a month of 30: 30 for a whole month, fewer when he was hired or left
 * during it. The day he starts and the day he leaves are both paid; the 31st adds nothing and the last day of a short
 * month completes the 30, so a day outside his service costs the same wage ÷ 30 as a day of absence.
 */
export function paidDays(e: { hired: string; left_on: string | null }, month: string) {
  if (!onPayroll(e, month)) return 0;
  const [y, m] = month.split("-").map(Number), end = new Date(Date.UTC(y, m, 0)).getUTCDate(), day = (d: string) => Number(d.slice(8, 10));
  const first = e.hired.slice(0, 7) === month ? Math.min(day(e.hired), 30) : 1;
  const last = e.left_on?.slice(0, 7) === month && day(e.left_on) < end ? Math.min(day(e.left_on), 30) : 30;
  return last - first + 1;
}

export type Totals = {
  /** The wage of the days paid, and its parts (`basic` null: shown as one line). */
  wage: number; basic: number | null; housing: number; other_allowances: number; earnings: number; deductions: number; net_salary: number; reimbursements: number; transfer: number;
  /** Deductions above half of the month's pay (labour law art. 93 caps them there): a warning for the owner, never a block. */
  over_half: boolean;
  /** The deductions are more than the pay: the slip cannot be paid as it stands. */
  negative: boolean;
};

/** A slip's totals. `basic` null means the wage is shown as one line. */
export function slipTotals(s: { salary: number; basic: number | null; housing: number; paid_days?: number }, lines: Line[]): Totals {
  const sum = (k: LineKind) => r2(lines.filter(l => l.kind === k).reduce((a, l) => a + l.amount, 0));
  const earnings = sum("earning"), deductions = sum("deduction"), reimbursements = sum("reimbursement");
  const part = (n: number) => r2(n * (s.paid_days ?? 30) / 30), wage = part(s.salary), basic = s.basic === null ? null : part(s.basic), housing = basic === null ? 0 : part(s.housing);
  const pay = r2(wage + earnings), net = r2(pay - deductions);
  return {
    wage, basic, housing, other_allowances: basic === null ? 0 : r2(Math.max(wage - basic - housing, 0)),
    earnings, deductions, net_salary: net, reimbursements, transfer: r2(net + reimbursements),
    over_half: deductions > pay / 2 + 0.005, negative: net < -0.005,
  };
}

/** Whether an employee is on the payroll in `month` (YYYY-MM): hired by its last day and not gone before its first. */
export function onPayroll(e: { hired: string; left_on: string | null }, month: string) {
  const first = `${month}-01`, [y, m] = month.split("-").map(Number), last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return e.hired <= last && (!e.left_on || e.left_on >= first);
}

/** What «الميدان» sends for one rep in a month (its /api/shared/payroll). */
export type CrmRep = {
  rep_id: string; name: string; email: string; unpaid_days: number;
  leave: Array<{ id: string; days: number }>; advances: Array<{ id: string; label: string; amount: number }>;
  expenses: Array<{ id: string; date: string; category: string; amount: number; note: string }>;
};
const AD = /دعاي|ترويج|هدايا|مؤتمر|فعالي|تسويق/;
const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;

/**
 * The slip lines for what «الميدان» sent. Leave is priced here on the wage this app pays (the days are «الميدان»'s);
 * instalments and expenses keep their own amounts. Each line's `ref` names its source: a leave or an instalment once
 * per month, an expense once ever.
 */
export function crmLines(rep: CrmRep, salary: number, month: string): Array<Line & { ref: string }> {
  const out: Array<Line & { ref: string }> = [];
  for (const l of rep.leave) if (l.days > 0 && salary > 0)
    out.push({ kind: "deduction", code: "unpaid_leave", label: `إجازة بدون راتب ${l.days} يوم`, amount: dayAmount(salary, l.days), days: l.days, source: "crm", ref: `leave:${l.id}:${month}` });
  for (const a of rep.advances) if (a.amount > 0)
    out.push({ kind: "deduction", code: "advance", label: a.label, amount: r2(a.amount), days: null, source: "crm", ref: `advance:${a.id}:${month}` });
  for (const e of rep.expenses) if (e.amount > 0)
    out.push({ kind: "reimbursement", code: AD.test(e.category) ? "advertising" : "expense", label: `${e.category} · ${dm(e.date)}${e.note ? ` · ${e.note.slice(0, 60)}` : ""}`, amount: r2(e.amount), days: null, source: "crm", ref: `expense:${e.id}` });
  return out;
}
