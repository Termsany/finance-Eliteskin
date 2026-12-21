import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { bucket, computeFinance, monthsBetween, planning, unallocatedCredit, type Doc, type Input } from "@/lib/finance";
import { ageOf } from "@/lib/collections";
import { daysBetween } from "@/lib/fmt";
import { spreadEntries, stockAging } from "@/lib/period-tools";
import { periodOf, tierAt } from "@/lib/commission";
import { vatDue } from "@/lib/forecast";
import { drift } from "@/lib/ledger-data";

/** Item 8: probing tests before approval — boundaries, cross-year periods, repetition. Synthetic figures only. */
const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-12-31", due_days: 0, party_id: 1, party: "عميل", city: "", branch: "", payment_status: 0, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const base = (o: Partial<Input> = {}): Input => ({ sales: [], purchases: [], products: [], payments: [], entries: [], accounts: [], overrides: {}, fixed: [], settings: { target_gross_margin: 40, target_net_margin: 10 }, today: "2027-01-15", ...o });

describe("aging boundaries", () => {
  it("days past due: 0 is current, 30/31, 60/61, 90/91 fall on the right side, in both agings", () => {
    expect([0, 1, 30, 31, 60, 61, 90, 91].map(bucket)).toEqual(["current", "1-30", "1-30", "31-60", "31-60", "61-90", "61-90", "90+"]);
    expect([0, 1, 30, 31, 60, 61, 90, 91].map(ageOf)).toEqual([null, "d30", "d30", "d60", "d60", "d90", "d90", "over"]);
  });
  it("counts days across the year end and a leap day", () => {
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(monthsBetween("2026-11-15", "2027-02-01")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });
  it("an invoice due on 31 December is 15 days late on 15 January", () => {
    const f = computeFinance(base({ sales: [doc({ net: 100, total: 115, unpaid: 115 })] }), "2026-12-01", "2027-01-15");
    expect(f.ar.total).toBe(115); expect(f.ar.buckets["1-30"]).toBe(115);
  });
});

describe("payment allocation", () => {
  it("client ids from Postgres as text match numeric party ids; credit only above what invoices show paid", () => {
    const c = unallocatedCredit([doc({ party_id: 7, total: 100, unpaid: 40 })], [{ amount: 100, client_id: "7" }]);
    expect(c.get("id:7")).toBe(40);
  });
  it("is the same on a second run over the same data (a resync that brings nothing new changes nothing)", () => {
    const inp = base({ sales: [doc({ party_id: 7, total: 100, unpaid: 40 })], payments: [{ date: "2026-12-31", amount: 100, client_id: 7 }] });
    const snap = JSON.stringify(inp);
    const a = computeFinance(inp, "2026-12-01", "2027-01-15"), b = computeFinance(inp, "2026-12-01", "2027-01-15");
    expect(JSON.stringify(inp)).toBe(snap);                           // the input is not changed
    expect(b.kpi).toEqual(a.kpi); expect(b.ar).toEqual(a.ar);
  });
});

describe("adjustments: prepaid spreading across the year end", () => {
  it("keeps month ends and does not change the list it was given", () => {
    const list = [{ id: 5, date: "2026-11-30", amount: 900, tax: 135, note: "" }], snap = JSON.stringify(list);
    expect(spreadEntries(list, { 5: 3 }).map(e => e.date)).toEqual(["2026-11-30", "2026-12-31", "2027-01-31"]);
    expect(JSON.stringify(list)).toBe(snap);
  });
});

describe("month close", () => {
  it("a kept figure that moved by exactly one riyal is reported (floating 16.22 − 15.22 = 0.99999… must not hide it)", () => {
    expect(drift({ sales: 15.22 }, { sales: 16.22 }).map(d => d.diff)).toEqual([1]);
    expect(drift({ sales: 8191.71 }, { sales: 8192.71 }).map(d => d.diff)).toEqual([1]);
    expect(drift({ sales: 1000.4 }, { sales: 999.41 })).toEqual([]);
  });
});

describe("commissions", () => {
  it("a tier starts at its own threshold; quarters follow the fiscal year across the calendar year", () => {
    const tiers = [{ from: 0, rate: 1 }, { from: 100, rate: 2 }] as Parameters<typeof tierAt>[0];
    expect(tierAt(tiers, 99.99).tier).toEqual(tiers[0]); expect(tierAt(tiers, 100).tier).toEqual(tiers[1]);
    expect(tierAt(tiers, null).tier).toBeNull();
    expect(periodOf("2027-01", "quarter", 11)).toEqual({ key: "2026-11~q", months: ["2026-11", "2026-12", "2027-01"] });
  });
});

describe("inventory aging", () => {
  it("puts stock on the bucket boundaries consistently and provides in full at the end of shelf life", () => {
    const at = "2027-01-01", back = (d: number) => new Date(Date.parse(`${at}T00:00:00Z`) - d * 864e5).toISOString().slice(0, 10);
    const a = stockAging([{ key: "k", name: "x", qty: 3, unit: 10 }], [{ key: "k", date: back(182), qty: 1 }, { key: "k", date: back(183), qty: 1 }, { key: "k", date: back(731), qty: 1 }], at, 24);
    expect(a.rows[0].buckets).toEqual([10, 10, 0, 10]);
    expect(a.provision).toBe(10);
  });
});

describe("cash forecast: VAT due month", () => {
  it("December's VAT is due in January of the next year, monthly or quarterly", () => {
    expect(vatDue("2026-12", "monthly")).toBe("2027-01");
    expect(vatDue("2026-12", "quarterly")).toBe("2027-01");
    expect(vatDue("2026-10", "quarterly")).toBe("2027-01");
    expect(vatDue("2026-09", "quarterly")).toBe("2026-10");
  });
});

describe("break-even", () => {
  it("sales to break even = expenses ÷ gross margin; none with a margin of zero or below", () => {
    const s = { target_gross_margin: 40, target_net_margin: 10, usual_opex: 10000 };
    expect(planning({ gm: 0.4, opex: 0, sales: 0 } as never, 0, s).break_even_sales).toBe(25000);
    expect(planning({ gm: 0, opex: 0, sales: 0 } as never, 0, s).break_even_sales).toBeNull();
    expect(planning({ gm: 0.05, opex: 0, sales: 0 } as never, 0, s).target_sales).toBeNull();   // margin below the net target
  });
});
