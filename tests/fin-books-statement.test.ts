import { describe, expect, it } from "vitest";
import { aging, statementPeriod, statement, type StDoc } from "@/lib/fin-books";

const d = (o: Partial<Parameters<typeof statement>[1][number]>) => ({ id: 1, no: "1", date: "2026-10-01", due_days: 30, status: 0, total: 0, paid: 0, unpaid: 0, refund: 0, ...o });

describe("party statement", () => {
  it("customer: invoices minus payments and refunds, ending on what is owed", () => {
    const s = statement("client", [d({ id: 1, no: "A1", total: 1150, unpaid: 650, status: 1 }), d({ id: 2, no: "A2", date: "2026-10-05", total: 230, refund: 230, status: 2 })],
      [{ id: 9, date: "2026-10-03", amount: 500, invoice_id: 1, method: "تحويل" }], "2026-11-15");
    expect(s.lines.map(l => l.balance)).toEqual([1150, 650, 880, 650]);
    expect(s.totals).toMatchObject({ invoiced: 1380, refunds: 230, paid: 500, balance: 650, open: 650, overdue: 650, unallocated: 0 });
    expect(s.open[0]).toMatchObject({ no: "A1", due: "2026-10-31", days_late: 15 });
  });
  it("supplier: balance is what you still owe", () => {
    const s = statement("supplier", [d({ total: 1000, unpaid: 400, status: 1 })], [], "2026-10-10");
    expect(s.totals.balance).toBe(400); expect(s.totals.open).toBe(400); expect(s.totals.overdue).toBe(0);
  });
  it("skips refunded-status documents", () => {
    expect(statement("client", [d({ status: 3, total: 500 })], [], "2026-10-10").lines).toHaveLength(0);
  });
});

describe("statement with a sales return not tied to an invoice", () => {
  it("lowers the balance as a return, not as money received", () => {
    const s = statement("client", [d({ id: 1, total: 5000, unpaid: 5000 })], [{ id: 0, date: "2026-10-10", amount: 1000, invoice_id: null, method: "return" }], "2026-11-20");
    expect(s.totals.open).toBe(4000);
    expect(s.totals.paid).toBe(0);
    expect(s.totals.refunds).toBe(1000);
    expect(s.lines.at(-1)).toMatchObject({ kind: "refund", credit: 1000, balance: 4000 });
    expect(s.last_payment).toBeNull();
  });
});

describe("statementPeriod / aging", () => {
  const s = statement("client", [d({ id: 1, no: "A1", date: "2026-08-01", total: 1000, unpaid: 0, status: 2 }), d({ id: 2, no: "A2", date: "2026-10-05", total: 500, unpaid: 500, status: 0 })],
    [{ id: 9, date: "2026-08-20", amount: 600, invoice_id: 1, method: "cash" }, { id: 10, date: "2026-10-08", amount: 400, invoice_id: 1, method: "bank" }], "2026-11-30");
  it("brings the earlier balance forward and ends on the same closing balance as the full statement", () => {
    const p = statementPeriod(s.lines, "2026-10-01", "");
    expect(p.opening).toBe(400);
    expect(p.lines).toHaveLength(2);
    expect([p.invoiced, p.paid, p.closing]).toEqual([500, 400, 500]);
    expect(p.opening + p.debit - p.credit).toBe(p.closing);
    expect(statementPeriod(s.lines, "", "").closing).toBe(s.totals.balance);
  });
  it("stops at the end date, and an empty period keeps the opening balance", () => {
    expect(statementPeriod(s.lines, "", "2026-08-31").closing).toBe(400);
    const e = statementPeriod(s.lines, "2026-09-01", "2026-09-30");
    expect([e.opening, e.lines.length, e.closing]).toEqual([400, 0, 400]);
  });
  it("buckets open invoices by days late", () => {
    expect(aging([{ unpaid: 100, days_late: 0 }, { unpaid: 50, days_late: 30 }, { unpaid: 20, days_late: 31 }, { unpaid: 10, days_late: 90 }, { unpaid: 5, days_late: 200 }]))
      .toEqual({ current: 100, d30: 50, d60: 20, d90: 10, over: 5 });
  });
});

describe("invoices paid in Daftra without a payment on record", () => {
  const d = (o: Partial<StDoc>): StDoc => ({ id: 1, no: "A1", date: "2026-10-01", due_days: 0, status: 2, total: 1000, paid: 0, unpaid: 0, refund: 0, ...o });
  it("deducts what Daftra counts as paid where no payment covers it, so the balance equals the open invoices", () => {
    const s = statement("client", [d({ id: 1, no: "A1", total: 1000 }), d({ id: 2, no: "A2", date: "2026-10-05", total: 500 }), d({ id: 3, no: "A3", date: "2026-10-09", total: 300, unpaid: 300, status: 0 })],
      [{ id: 9, date: "2026-10-02", amount: 1000, invoice_id: 1, method: "" }, { id: 10, date: "2026-10-06", amount: 200, invoice_id: null, method: "" }], "2026-10-10");
    expect(s.unbacked).toEqual([{ id: 2, no: "A2", date: "2026-10-05", amount: 300 }]);
    expect(s.totals.unbacked).toBe(300);
    expect(s.totals).toMatchObject({ balance: 300, open: 300, unallocated: 0, paid: 1500 });
    expect(s.lines.find(l => l.note.includes("حسب دفترة"))).toMatchObject({ date: "2026-10-05", credit: 300, doc_id: 2 });
  });
});
