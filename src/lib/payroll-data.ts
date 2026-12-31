import { pool, query } from "@/lib/db";
import { recordId } from "@/lib/request-ids";
import { addMonths, monthLabel, r2 } from "@/lib/fmt";
import { crmConfigured, crmGet } from "@/lib/samples-data";
import { CODES, DAY_CODES, crmLines, dayAmount, kindOf, onPayroll, paidDays, slipTotals, type CrmRep, type Line, type Totals } from "@/lib/payroll";

/**
 * Salary slips in the database: the staff, a month's slips and their lines, and the copy from «الميدان».
 * A month is opened once (the wages are copied onto its slips), filled while it is a draft, then approved; an approved
 * month refuses every change. Nothing here writes to Daftra or to «الميدان».
 */
export class PayrollError extends Error {
  /** `confirm`: not a mistake to correct but a risk to accept: the owner may repeat the approval with `force`. */
  constructor(message: string, public status = 400, public confirm = false) { super(message); }
}
const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/, DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const isMonth = (m: unknown): m is string => typeof m === "string" && MONTH.test(m);

export type Staff = { id: number; name: string; job: string; salary: number; basic: number | null; housing: number; hired: string; left_on: string | null; crm_rep_id: string | null };
export type Slip = { staff_id: number; name: string; job: string; salary: number; basic: number | null; housing: number; /** days paid, on a month of 30 */ paid_days: number; lines: Array<Line & { id: number }>; totals: Totals };
export type MonthView = {
  month: string; status: "none" | "draft" | "approved"; approved_at: string | null; pulled_at: string | null; pull_note: string;
  staff: Staff[]; slips: Slip[]; totals: { wage: number; earnings: number; deductions: number; net_salary: number; reimbursements: number; transfer: number };
  /** On the payroll this month by their dates, but with no slip yet (hired or added after the month was opened). */
  missing: Array<{ id: number; name: string }>;
};

const STAFF = "id, name, job, salary::float8, basic::float8, housing::float8, hired::text, left_on::text, crm_rep_id";
export const staffList = async () => (await query<Staff>(`SELECT ${STAFF} FROM staff_eosb ORDER BY hired, id`)).rows;

export async function monthView(month: string): Promise<MonthView> {
  const [staff, m, slips, lines] = await Promise.all([
    staffList(),
    query<{ status: "draft" | "approved"; approved_at: string | null; pulled_at: string | null; pull_note: string }>("SELECT status, approved_at, pulled_at, pull_note FROM payroll_months WHERE month=$1", [month]),
    query<Omit<Slip, "lines" | "totals">>("SELECT staff_id, name, job, salary::float8, basic::float8, housing::float8, paid_days::int FROM payroll_slips WHERE month=$1 ORDER BY name", [month]),
    query<Line & { id: number; staff_id: number }>("SELECT id, staff_id, kind, code, label, amount::float8, days::float8, source FROM payroll_lines WHERE month=$1 ORDER BY kind, id", [month]),
  ]);
  const out: Slip[] = slips.rows.map(s => { const ls = lines.rows.filter(l => l.staff_id === s.staff_id); return { ...s, lines: ls, totals: slipTotals(s, ls) }; });
  const sum = (f: (t: Totals) => number) => r2(out.reduce((a, s) => a + f(s.totals), 0));
  const has = new Set(out.map(s => s.staff_id));
  return {
    month, status: m.rows[0]?.status ?? "none", approved_at: m.rows[0]?.approved_at ?? null, pulled_at: m.rows[0]?.pulled_at ?? null, pull_note: m.rows[0]?.pull_note ?? "",
    staff: staff, slips: out,
    totals: { wage: sum(t => t.wage), earnings: sum(t => t.earnings), deductions: sum(t => t.deductions), net_salary: sum(t => t.net_salary), reimbursements: sum(t => t.reimbursements), transfer: sum(t => t.transfer) },
    missing: m.rows[0]?.status === "draft" ? staff.filter(e => onPayroll(e, month) && !has.has(e.id)).map(e => ({ id: e.id, name: e.name })) : [],
  };
}

async function draft(month: string) {
  const m = (await query<{ status: string }>("SELECT status FROM payroll_months WHERE month=$1", [month])).rows[0];
  if (!m) throw new PayrollError("افتح الشهر أولًا");
  if (m.status !== "draft") throw new PayrollError("الشهر معتمد ولا يُعدَّل. أي تصحيح يدخل في الشهر التالي.", 409);
}

/** Opens the month, or brings a draft up to date: a slip for everyone on the payroll, at the wage in the staff list today and for his days in the month. */
export async function openMonth(month: string) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const m = (await c.query<{ status: string }>("INSERT INTO payroll_months(month) VALUES($1) ON CONFLICT (month) DO UPDATE SET month=EXCLUDED.month RETURNING status", [month])).rows[0];
    if (m.status !== "draft") throw new PayrollError("الشهر معتمد ولا يُعدَّل.", 409);
    const all = (await c.query<Staff>(`SELECT ${STAFF} FROM staff_eosb`)).rows, staff = all.filter(e => onPayroll(e, month));
    // a slip made before its employee's dates were corrected: no days, so no wage
    for (const e of all) if (!onPayroll(e, month)) await c.query("UPDATE payroll_slips SET paid_days=0 WHERE month=$1 AND staff_id=$2", [month, e.id]);
    for (const e of staff) await c.query(
      `INSERT INTO payroll_slips(month, staff_id, name, job, salary, basic, housing, paid_days) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (month, staff_id) DO UPDATE SET name=EXCLUDED.name, job=EXCLUDED.job, salary=EXCLUDED.salary, basic=EXCLUDED.basic, housing=EXCLUDED.housing, paid_days=EXCLUDED.paid_days`,
      [month, e.id, e.name, e.job, e.salary, e.basic, e.housing, paidDays(e, month)]);
    // a line counted in days follows the wage it is priced on; a late one stays at the wage of its own month
    await c.query(`UPDATE payroll_lines l SET amount = round(s.salary / 30 * l.days, 2) FROM payroll_slips s
      WHERE l.month=$1 AND s.month=l.month AND s.staff_id=l.staff_id AND l.days IS NOT NULL AND l.code = ANY($2::text[]) AND s.salary > 0 AND (l.source_ref IS NULL OR l.source_ref LIKE '%:' || $1)`, [month, DAY_CODES]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

/** Adds a line the owner types. A line in days (absence, unpaid leave) takes its amount from the wage; any other needs an amount. */
export async function addLine(month: string, staffId: number, b: { code?: unknown; label?: unknown; amount?: unknown; days?: unknown }) {
  await draft(month);
  const code = String(b.code || ""), kind = kindOf(code);
  if (!kind) throw new PayrollError("اختر نوع البند");
  const slip = (await query<{ salary: number }>("SELECT salary::float8 FROM payroll_slips WHERE month=$1 AND staff_id=$2", [month, staffId])).rows[0];
  if (!slip) throw new PayrollError("لا قسيمة لهذا الموظف في هذا الشهر");
  const byDays = DAY_CODES.includes(code), days = byDays ? Number(b.days) : null;
  if (byDays && !(days! > 0 && days! <= 31)) throw new PayrollError("أدخل عدد الأيام (من 0.5 إلى 31)");
  const amount = byDays ? dayAmount(slip.salary, days!) : r2(Number(b.amount));
  if (!(amount > 0 && amount <= 1_000_000)) throw new PayrollError(byDays ? "راتب الموظف غير مسجل، فلا يمكن حساب قيمة اليوم" : "أدخل المبلغ");
  const label = String(b.label || "").trim().slice(0, 200) || (byDays ? `${CODES[kind][code]} ${days} يوم` : CODES[kind][code]);
  await query("INSERT INTO payroll_lines(month, staff_id, kind, code, label, amount, days) VALUES($1,$2,$3,$4,$5,$6,$7)", [month, staffId, kind, code, label, amount, days]);
}

export async function deleteLine(id: number) {
  const l = (await query<{ month: string; source: string }>("SELECT month, source FROM payroll_lines WHERE id=$1", [id])).rows[0];
  if (!l) throw new PayrollError("البند غير موجود", 404);
  await draft(l.month);
  if (l.source !== "manual") throw new PayrollError("هذا البند من «الميدان»: عدّله هناك ثم اسحب من جديد.");
  await query("DELETE FROM payroll_lines WHERE id=$1", [id]);
}

/**
 * Copies the month's unpaid leave, advance instalments and approved expenses from «الميدان» onto the slips. Run again at
 * any time while the month is a draft: the month's copied lines are replaced by what «الميدان» says now. An expense
 * already on another month's slip is left there. A leave or an instalment of one of the last LATE_MONTHS approved months
 * that is on no slip (granted after the approval, or never copied) comes with this month, at that month's wage, unless
 * the owner had typed a line of its kind on that slip. A rep with no employee linked to him is reported, never guessed.
 */
const LATE_MONTHS = 3;
type CrmGet = (path: string) => Promise<{ reps: CrmRep[] }>;
export async function pullFromCrm(month: string, get: CrmGet = crmGet) {
  await draft(month);
  const read = async (m: string) => {
    const { reps } = await get(`/api/shared/payroll?month=${m}`);
    if (!Array.isArray(reps)) throw new PayrollError("رد «الميدان» غير مفهوم", 502);
    return reps;
  };
  const closed = (await query<{ month: string }>("SELECT month FROM payroll_months WHERE status='approved' AND month < $1 AND month >= $2 ORDER BY month", [month, addMonths(month, -LATE_MONTHS)])).rows.map(r => r.month);
  const [reps, ...before] = await Promise.all([month, ...closed].map(read));
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const staff = (await c.query<{ id: number; name: string; crm_rep_id: string | null }>("SELECT id, name, crm_rep_id FROM staff_eosb")).rows;
    const slipsOf = async (m: string) => new Map((await c.query<{ staff_id: number; salary: number }>("SELECT staff_id, salary::float8 FROM payroll_slips WHERE month=$1", [m])).rows.map(s => [s.staff_id, s.salary]));
    const slips = await slipsOf(month);
    await c.query("DELETE FROM payroll_lines WHERE month=$1 AND source='crm'", [month]);
    const norm = (s: string) => s.trim().replace(/\s+/g, " ");
    let added = 0, elsewhere = 0, late = 0, typed = 0; const unlinked: string[] = [], noSlip: string[] = [];
    const put = async (staffId: number, l: ReturnType<typeof crmLines>[number], label = l.label) => !!(await c.query("INSERT INTO payroll_lines(month, staff_id, kind, code, label, amount, days, source, source_ref) VALUES($1,$2,$3,$4,$5,$6,$7,'crm',$8) ON CONFLICT (source_ref) WHERE source_ref IS NOT NULL DO NOTHING",
      [month, staffId, l.kind, l.code, label.slice(0, 200), l.amount, l.days, l.ref])).rowCount;
    for (const rep of reps) {
      let e = staff.find(x => x.crm_rep_id === rep.rep_id);
      if (!e) { // first time: the same full name, once, links the two for good
        const same = staff.filter(x => !x.crm_rep_id && norm(x.name) === norm(rep.name));
        if (same.length === 1) { e = same[0]; e.crm_rep_id = rep.rep_id; await c.query("UPDATE staff_eosb SET crm_rep_id=$2 WHERE id=$1", [e.id, rep.rep_id]); }
      }
      if (!e) { unlinked.push(rep.name); continue; }
      if (!slips.has(e.id)) { noSlip.push(rep.name); continue; }
      for (const l of crmLines(rep, slips.get(e.id)!, month)) {
        if (await put(e.id, l)) added++; else elsewhere++;
      }
    }
    for (const [i, m] of closed.entries()) {
      const then = await slipsOf(m);
      const byHand = new Set((await c.query<{ k: string }>("SELECT DISTINCT staff_id || ':' || code k FROM payroll_lines WHERE month=$1 AND source='manual'", [m])).rows.map(r => r.k));
      for (const rep of before[i]) {
        const e = staff.find(x => x.crm_rep_id === rep.rep_id);
        if (!e || !slips.has(e.id) || !then.has(e.id)) continue;
        for (const l of crmLines({ ...rep, expenses: [] }, then.get(e.id)!, m)) {
          if ((await c.query("SELECT 1 FROM payroll_lines WHERE source_ref=$1", [l.ref])).rowCount) continue;
          if (byHand.has(`${e.id}:${l.code}`)) { typed++; continue; }
          if (await put(e.id, l, `${l.label} · متأخر من ${monthLabel(m)}`)) { added++; late++; }
        }
      }
    }
    const note = [`${added} بند`, late ? `منها ${late} خصم متأخر من شهر معتمد` : "", typed ? `${typed} خصم من شهر سابق لم يُضف لأن خصمًا من نوعه كُتب يدويًا في ذلك الشهر` : "", elsewhere ? `${elsewhere} بند سبق إدراجه في شهر آخر` : "", unlinked.length ? `غير مربوطين بموظف: ${unlinked.join("، ")}` : "", noSlip.length ? `بلا قسيمة هذا الشهر: ${noSlip.join("، ")}` : ""].filter(Boolean).join(" · ");
    await c.query("UPDATE payroll_months SET pulled_at=now(), pull_note=$2 WHERE month=$1", [month, note]);
    await c.query("COMMIT");
    return { added, late, elsewhere, unlinked, no_slip: noSlip, reps: reps.map(r => ({ rep_id: r.rep_id, name: r.name })) };
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

/**
 * Approves a draft whose every slip can be paid; from then on the month is fixed. With «الميدان» linked, its lines are
 * copied again first: if that changes a slip the month stays a draft for the owner to read, and if it cannot be done, or a
 * rep there has no employee here, he is asked (`confirm`) and repeats with `force`.
 */
export async function approveMonth(month: string, o: { force?: boolean; get?: CrmGet } = {}) {
  await draft(month);
  let v = await monthView(month);
  if (!v.slips.length) throw new PayrollError("لا قسائم في هذا الشهر");
  const dated = v.slips.filter(s => { const e = v.staff.find(x => x.id === s.staff_id); return e && paidDays(e, month) !== s.paid_days; }).map(s => s.name);
  if (dated.length) throw new PayrollError(`أيام العمل في القسيمة لا تطابق تاريخ التعيين أو ترك العمل عند: ${dated.join("، ")}. اضغط «حدّث من سجل الموظفين» ثم راجع القسائم.`, 409);
  if (!o.force && (o.get || crmConfigured())) {
    const sig = (x: MonthView) => JSON.stringify(x.slips.map(s => [s.staff_id, s.lines.filter(l => l.source === "crm").map(l => [l.kind, l.code, l.label, l.amount].join("|")).sort()]));
    const was = sig(v);
    let p: Awaited<ReturnType<typeof pullFromCrm>>;
    try { p = await pullFromCrm(month, o.get); }
    catch (e) { console.error("payroll approve: pull", e); throw new PayrollError("تعذر السحب من «الميدان»، فقد تنقص القسائم أقساط سلف أو إجازات بدون راتب أو مصروفات.", 409, true); }
    v = await monthView(month);
    if (sig(v) !== was) throw new PayrollError("سُحبت بيانات جديدة من «الميدان» وتغيّرت القسائم، ولم يُعتمد الشهر. راجعها ثم اعتمد.", 409);
    const out = [...p.unlinked, ...p.no_slip];
    if (out.length) throw new PayrollError(`لهؤلاء بنود في «الميدان» لم تدخل أي قسيمة: ${out.join("، ")}. اربطهم من «سجل الموظفين» إن كانوا على الرواتب.`, 409, true);
  }
  const bad = v.slips.filter(s => s.totals.negative).map(s => s.name);
  if (bad.length) throw new PayrollError(`الخصومات أكبر من الراتب عند: ${bad.join("، ")}. صحّحها أولًا.`);
  await query("UPDATE payroll_months SET status='approved', approved_at=now() WHERE month=$1 AND status='draft'", [month]);
}

/** Takes back an approval, only of the newest approved month: an older one may already be the base of later slips. */
export async function reopenMonth(month: string) {
  const last = (await query<{ month: string }>("SELECT max(month) AS month FROM payroll_months WHERE status='approved'")).rows[0]?.month;
  if (last !== month) throw new PayrollError("يُلغى اعتماد آخر شهر معتمد فقط.", 409);
  await query("UPDATE payroll_months SET status='draft', approved_at=NULL WHERE month=$1", [month]);
}

/** Adds or edits an employee. `salary` is the whole monthly wage; `basic` and `housing` only say how the slip shows it. */
export async function saveStaff(b: Record<string, unknown>) {
  const id = b.id ? recordId(b.id) : null, name = String(b.name || "").trim().replace(/\s+/g, " ").slice(0, 200), job = String(b.job || "").trim().slice(0, 100);
  const salary = r2(Number(b.salary)), basic = b.basic === null || b.basic === undefined || b.basic === "" ? null : r2(Number(b.basic)), housing = r2(Number(b.housing || 0));
  const hired = String(b.hired || ""), left = String(b.left_on || "") || null, rep = String(b.crm_rep_id || "").trim().slice(0, 64) || null;
  if (!name) throw new PayrollError("أدخل اسم الموظف");
  if (b.id && id === null) throw new PayrollError("طلب غير صحيح");
  if (!(salary > 0 && salary <= 1_000_000)) throw new PayrollError("أدخل الراتب الشهري الكامل");
  if (!DAY.test(hired)) throw new PayrollError("أدخل تاريخ التعيين");
  if (left && (!DAY.test(left) || left < hired)) throw new PayrollError("تاريخ ترك العمل غير صحيح");
  if (basic !== null && !(basic >= 0)) throw new PayrollError("الراتب الأساسي غير صحيح");
  if (!(housing >= 0)) throw new PayrollError("بدل السكن غير صحيح");
  if (basic !== null && basic + housing > salary + 0.005) throw new PayrollError("الأساسي مع السكن أكبر من الراتب الشهري الكامل");
  if (basic === null && housing > 0) throw new PayrollError("أدخل الراتب الأساسي مع بدل السكن، أو اتركهما فارغين ليظهر الراتب سطرًا واحدًا");
  if (rep && (await query("SELECT 1 FROM staff_eosb WHERE crm_rep_id=$1 AND id IS DISTINCT FROM $2", [rep, id])).rowCount) throw new PayrollError("هذا المندوب مربوط بموظف آخر");
  const vals = [name, job, salary, basic, housing, hired, left, rep];
  if (id) { if (!(await query("UPDATE staff_eosb SET name=$2, job=$3, salary=$4, basic=$5, housing=$6, hired=$7, left_on=$8, crm_rep_id=$9 WHERE id=$1", [id, ...vals])).rowCount) throw new PayrollError("الموظف غير موجود", 404); }
  else await query("INSERT INTO staff_eosb(name, job, salary, basic, housing, hired, left_on, crm_rep_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)", vals);
}
