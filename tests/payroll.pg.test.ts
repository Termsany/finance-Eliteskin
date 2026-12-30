// A month of salary slips against a real (test) PostgreSQL with synthetic people. Skipped without TEST_PG_ADMIN_URL.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDb, hasPg } from "./helpers/pg";
import type { CrmRep } from "@/lib/payroll";

type Data = typeof import("@/lib/payroll-data");

describe.skipIf(!hasPg)("salary slips (PostgreSQL)", () => {
  let D: Data, pool: pg.Pool, hend = 0, omar = 0;
  const M = "2031-03";
  const crm = (reps: CrmRep[]) => async () => ({ reps });
  const rep = (over: Partial<CrmRep> = {}): CrmRep => ({ rep_id: "rep-hend", name: "هند  التجريبية", email: "", unpaid_days: 2, leave: [{ id: "L1", days: 2 }],
    advances: [{ id: "A1", label: "قسط سلفة", amount: 500 }], expenses: [{ id: "E1", date: "2031-03-05", category: "وقود ومواصلات", amount: 150, note: "" }], ...over });

  beforeAll(async () => {
    const url = await freshDb("payroll");
    process.env.DATABASE_URL = url;
    D = await import("@/lib/payroll-data");
    pool = new pg.Pool({ connectionString: url, max: 2 });
    await D.saveStaff({ name: "هند التجريبية", job: "مندوبة", salary: 6000, hired: "2030-01-01" });
    await D.saveStaff({ name: "عمر التجريبي", job: "محاسب", salary: 8000, basic: 5000, housing: 1250, hired: "2030-06-01" });
    await D.saveStaff({ name: "من غادر", salary: 4000, hired: "2029-01-01", left_on: "2031-02-10" });
    await D.saveStaff({ name: "من يأتي لاحقًا", salary: 4000, hired: "2031-04-01" });
    const s = await D.staffList(); hend = s.find(x => x.name === "هند التجريبية")!.id; omar = s.find(x => x.name === "عمر التجريبي")!.id;
  }, 120_000);
  afterAll(async () => { await pool?.end(); await (await import("@/lib/db")).pool.end().catch(() => {}); });

  it("refuses a wage whose parts are more than the whole", async () => {
    await expect(D.saveStaff({ name: "خطأ", salary: 5000, basic: 4000, housing: 1500, hired: "2030-01-01" })).rejects.toThrow(/أكبر من الراتب/);
  });

  it("opens a month with a slip for those on the payroll only, at today's wage", async () => {
    expect((await D.monthView(M)).status).toBe("none");
    await D.openMonth(M);
    const v = await D.monthView(M);
    expect(v.status).toBe("draft");
    expect(v.slips.map(s => s.name).sort()).toEqual(["عمر التجريبي", "هند التجريبية"]);
    expect(v.totals).toMatchObject({ wage: 14000, net_salary: 14000, transfer: 14000 });
  });

  it("prices a day of absence at the wage ÷ 30 and keeps typed amounts as typed", async () => {
    await D.addLine(M, omar, { code: "absence", days: 1.5 });
    await D.addLine(M, omar, { code: "bonus", amount: 1000, label: "مكافأة إقفال السنة" });
    await D.addLine(M, omar, { code: "advertising", amount: 2300 });
    await expect(D.addLine(M, omar, { code: "penalty" })).rejects.toThrow(/المبلغ/);
    await expect(D.addLine(M, omar, { code: "absence" })).rejects.toThrow(/الأيام/);
    const s = (await D.monthView(M)).slips.find(x => x.staff_id === omar)!;
    expect(s.totals).toMatchObject({ wage: 8000, other_allowances: 1750, earnings: 1000, deductions: 400, net_salary: 8600, reimbursements: 2300, transfer: 10900 });
  });

  it("copies from «الميدان», links by the same name once, and a second copy changes nothing", async () => {
    const a = await D.pullFromCrm(M, crm([rep(), rep({ rep_id: "rep-x", name: "مندوب بلا موظف", leave: [], advances: [], expenses: [{ id: "E9", date: "2031-03-01", category: "أخرى", amount: 10, note: "" }] })]));
    expect(a).toMatchObject({ added: 3, elsewhere: 0, unlinked: ["مندوب بلا موظف"] });
    expect((await D.staffList()).find(x => x.id === hend)!.crm_rep_id).toBe("rep-hend");
    const t = async () => (await D.monthView(M)).slips.find(x => x.staff_id === hend)!.totals;
    expect(await t()).toMatchObject({ deductions: 900, net_salary: 5100, reimbursements: 150, transfer: 5250 }); // 2 days × 200 + 500
    await D.pullFromCrm(M, crm([rep()]));
    expect(await t()).toMatchObject({ deductions: 900, reimbursements: 150 });
    // what «الميدان» no longer says is gone; what the owner typed stays
    await D.pullFromCrm(M, crm([rep({ leave: [], unpaid_days: 0 })]));
    expect(await t()).toMatchObject({ deductions: 500 });
    expect((await D.monthView(M)).slips.find(x => x.staff_id === omar)!.lines.length).toBe(3);
    await D.pullFromCrm(M, crm([rep()]));
  });

  it("a raise while the month is a draft re-prices its day lines when the month is brought up to date", async () => {
    await D.saveStaff({ id: hend, name: "هند التجريبية", job: "مندوبة", salary: 6600, hired: "2030-01-01", crm_rep_id: "rep-hend" });
    await D.openMonth(M);
    const s = (await D.monthView(M)).slips.find(x => x.staff_id === hend)!;
    expect(s.salary).toBe(6600);
    expect(s.lines.find(l => l.code === "unpaid_leave")!.amount).toBe(440);
  });

  it("will not approve a slip that cannot be paid, and fixes an approved month", async () => {
    await D.addLine(M, hend, { code: "penalty", amount: 7000 });
    await expect(D.approveMonth(M)).rejects.toThrow(/أكبر من الراتب/);
    const id = (await D.monthView(M)).slips.find(x => x.staff_id === hend)!.lines.find(l => l.code === "penalty")!.id;
    await D.deleteLine(id);
    await D.approveMonth(M);
    expect((await D.monthView(M)).status).toBe("approved");
    await expect(D.addLine(M, hend, { code: "bonus", amount: 1 })).rejects.toThrow(/معتمد/);
    await expect(D.openMonth(M)).rejects.toThrow(/معتمد/);
    await expect(D.pullFromCrm(M, crm([]))).rejects.toThrow(/معتمد/);
    // a later raise does not rewrite the approved slip
    await D.saveStaff({ id: hend, name: "هند التجريبية", salary: 9000, hired: "2030-01-01", crm_rep_id: "rep-hend" });
    expect((await D.monthView(M)).slips.find(x => x.staff_id === hend)!.salary).toBe(6600);
  });

  it("never pays one expense on two months", async () => {
    await D.openMonth("2031-04");
    const r = await D.pullFromCrm("2031-04", crm([rep({ leave: [], advances: [], unpaid_days: 0, expenses: [{ id: "E1", date: "2031-03-05", category: "وقود ومواصلات", amount: 150, note: "" }, { id: "E2", date: "2031-04-02", category: "وقود ومواصلات", amount: 90, note: "" }] })]));
    expect(r).toMatchObject({ added: 1, elsewhere: 1 });
    expect((await D.monthView("2031-04")).slips.find(x => x.staff_id === hend)!.totals.reimbursements).toBe(90);
  });

  it("takes back the approval of the newest approved month only", async () => {
    await D.approveMonth("2031-04");
    await expect(D.reopenMonth(M)).rejects.toThrow(/آخر شهر/);
    await D.reopenMonth("2031-04");
    expect((await D.monthView("2031-04")).status).toBe("draft");
  });

  it("a copied line is changed in «الميدان», not here", async () => {
    const id = (await D.monthView("2031-04")).slips.find(x => x.staff_id === hend)!.lines.find(l => l.source === "crm")!.id;
    await expect(D.deleteLine(id)).rejects.toThrow(/الميدان/);
  });
});
