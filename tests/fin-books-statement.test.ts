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
    expect(s.totals.open).toBe(5000); // no fabricated allocation against the invoice
    expect(s.totals.unallocated).toBe(-1000);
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
  it("lists what no payment covers, after tied and untied payments", () => {
    const s = statement("client", [d({ id: 1, no: "A1", total: 1000 }), d({ id: 2, no: "A2", date: "2026-10-05", total: 500 }), d({ id: 3, no: "A3", date: "2026-10-09", total: 300, unpaid: 300, status: 0 })],
      [{ id: 9, date: "2026-10-02", amount: 1000, invoice_id: 1, method: "" }, { id: 10, date: "2026-10-06", amount: 200, invoice_id: null, method: "" }], "2026-10-10");
    expect(s.unbacked).toEqual([{ id: 2, no: "A2", date: "2026-10-05", amount: 300 }]);
    expect(s.totals.unbacked).toBe(300);
    expect(s.totals.balance - s.totals.open).toBe(300);
  });
});

describe("customer statement source reconciliation", () => {
  it("reconciles the five missing movements and prints a verified zero-net full return at both dates", () => {
    // Synthetic identifiers and a compact equivalent of the reported ledger.
    const docs = [
      d({ id: 1, no: "A", total: 1000, unpaid: 0, status: 2 }),
      d({ id: 2, no: "B", total: 100, unpaid: 0, status: 2 }),
      d({ id: 3, no: "C", total: 200, unpaid: 0, status: 2 }),
      d({ id: 4, no: "D", total: 3700, unpaid: 1900, status: 1, refund: 100 }),
      d({ id: 5, no: "E", date: "2026-12-02", total: 250, status: 3 }),
    ];
    const received = [
      { id: 1, date: "2026-10-10", invoice_id: 1, amount: 500, method: "bank" },
      { id: 2, date: "2026-10-10", invoice_id: 4, amount: 1500, method: "bank" },
    ];
    const dates = "2026-12-06";
    expect(statement("client", docs, received, dates).totals.balance).toBe(2900);
    const additions = [
      { id: 3, date: "2026-10-11", invoice_id: 1, amount: 300, method: "bank", ref: "P1" },
      { id: 4, date: "2026-10-12", invoice_id: 2, amount: 100, method: "bank", ref: "P2" },
      { id: 5, date: "2026-10-12", invoice_id: 3, amount: 200, method: "bank", ref: "P3" },
      { id: 6, date: "2026-10-13", invoice_id: 1, amount: 150, method: "bank", ref: "P4" },
    ];
    const returns = [
      { id: 7, no: "R1", date: "2026-10-15", originalId: 4, amount: 100 },
      { id: 8, no: "R2", date: "2026-12-02", originalId: 5, amount: 250 },
      { id: 9, no: "C1", date: "2026-11-01", originalId: null, amount: 250 },
    ];
    const s = statement("client", docs, [...received, ...additions], dates, [...returns, returns[2]]);
    expect(s.totals).toMatchObject({ balance: 1900, open: 1900, unallocated: 0 });
    expect(s.lines.filter(l => l.doc_id === 5).map(l => [l.kind, l.ref, l.debit, l.credit])).toEqual([["invoice","E",250,0], ["refund","R2",0,250]]);
    expect(s.lines.filter(l => l.ref === "C1")).toHaveLength(1);
    expect(s.lines.find(l => l.ref === "R1")?.date).toBe("2026-10-15");
  });

  it("keeps account payments without invoice allocation out of the invoice breakdown", () => {
    const s = statement("client", [d({ total: 1000, unpaid: 1000 })], [{ id: 7, date: "2026-10-30", invoice_id: null, amount: 200, method: "bank" }], "2026-12-06");
    expect(s.totals).toMatchObject({ balance: 800, open: 1000, unallocated: -200 });
  });
});
