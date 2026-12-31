import { describe, expect, it } from "vitest";
import { crmLines, dayAmount, kindOf, onPayroll, slipTotals, type Line, paidDays } from "@/lib/payroll";

const line = (kind: Line["kind"], code: string, amount: number, days: number | null = null): Line => ({ kind, code, label: "", amount, days, source: "manual" });

describe("salary slip", () => {
  it("a day is the wage ÷ 30 in every month", () => {
    expect(dayAmount(6000, 1)).toBe(200);
    expect(dayAmount(7000, 3)).toBe(700);
    expect(dayAmount(5000, 1)).toBe(166.67);
  });

  it("keeps reimbursements out of the net salary and adds them to the transfer", () => {
    const t = slipTotals({ salary: 6000, basic: null, housing: 0 }, [line("earning", "bonus", 500), line("deduction", "absence", 200, 1), line("deduction", "advance", 1000),
      line("reimbursement", "expense", 340.5), line("reimbursement", "advertising", 1200)]);
    expect(t).toMatchObject({ wage: 6000, earnings: 500, deductions: 1200, net_salary: 5300, reimbursements: 1540.5, transfer: 6840.5, over_half: false, negative: false });
  });

  it("splits a wage into basic, housing and the rest when the basic is known", () => {
    expect(slipTotals({ salary: 8000, basic: 5000, housing: 1250 }, []).other_allowances).toBe(1750);
    expect(slipTotals({ salary: 8000, basic: null, housing: 0 }, []).other_allowances).toBe(0);
  });

  it("warns when deductions pass half of the month's pay, and when they pass all of it", () => {
    expect(slipTotals({ salary: 4000, basic: null, housing: 0 }, [line("deduction", "advance", 2000)]).over_half).toBe(false); // exactly half is allowed
    expect(slipTotals({ salary: 4000, basic: null, housing: 0 }, [line("deduction", "advance", 2000.01)]).over_half).toBe(true);
    // an extra earning raises the pay, and with it the half
    expect(slipTotals({ salary: 4000, basic: null, housing: 0 }, [line("earning", "bonus", 1000), line("deduction", "advance", 2400)]).over_half).toBe(false);
    expect(slipTotals({ salary: 4000, basic: null, housing: 0 }, [line("deduction", "penalty", 4500)])).toMatchObject({ negative: true, net_salary: -500 });
  });

  it("puts an employee on the month he was hired in and off the month after he left", () => {
    expect(onPayroll({ hired: "2027-01-31", left_on: null }, "2027-01")).toBe(true);
    expect(onPayroll({ hired: "2027-02-01", left_on: null }, "2027-01")).toBe(false);
    expect(onPayroll({ hired: "2025-01-01", left_on: "2027-01-01" }, "2027-01")).toBe(true);
    expect(onPayroll({ hired: "2025-01-01", left_on: "2026-12-31" }, "2027-01")).toBe(false);
  });

  it("knows which part of the slip a line belongs to", () => {
    expect(kindOf("penalty")).toBe("deduction"); expect(kindOf("advertising")).toBe("reimbursement"); expect(kindOf("bonus")).toBe("earning"); expect(kindOf("x")).toBeNull();
  });

  it("prices leave from «الميدان» on this app's wage and names every source once", () => {
    const rows = crmLines({ rep_id: "r1", name: "هند", email: "", unpaid_days: 2, leave: [{ id: "L1", days: 2 }], advances: [{ id: "A1", label: "قسط سلفة 3,000 ر.س", amount: 1000 }],
      expenses: [{ id: "E1", date: "2027-01-07", category: "وقود ومواصلات", amount: 150, note: "" }, { id: "E2", date: "2027-01-09", category: "هدايا ومواد ترويجية", amount: 400, note: "عيادة" }] }, 6000, "2027-01");
    expect(rows.map(r => [r.kind, r.code, r.amount, r.ref])).toEqual([
      ["deduction", "unpaid_leave", 400, "leave:L1:2027-01"], ["deduction", "advance", 1000, "advance:A1:2027-01"],
      ["reimbursement", "expense", 150, "expense:E1"], ["reimbursement", "advertising", 400, "expense:E2"]]);
    expect(rows[0].days).toBe(2);
  });
  it("counts a part month on 30 days, whatever the month's length", () => {
    const d = (hired: string, left_on: string | null, m: string) => paidDays({ hired, left_on }, m);
    expect(d("2030-01-01", null, "2031-02")).toBe(30);
    expect(d("2031-03-01", null, "2031-03")).toBe(30);
    expect(d("2031-03-16", null, "2031-03")).toBe(15);
    expect(d("2031-03-31", null, "2031-03")).toBe(1);
    expect(d("2030-01-01", "2031-02-28", "2031-02")).toBe(30);   // the last day of February is the month's end
    expect(d("2030-01-01", "2031-03-10", "2031-03")).toBe(10);
    expect(d("2031-03-05", "2031-03-10", "2031-03")).toBe(6);
    expect(d("2030-01-01", "2031-02-10", "2031-03")).toBe(0);
    expect(d("2031-04-01", null, "2031-03")).toBe(0);
  });
});
