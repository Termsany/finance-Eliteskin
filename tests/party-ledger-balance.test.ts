import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { computeFinance, type Input, type Doc } from "@/lib/finance";
import { alignToBalance, ledgerStatement, statement, NO_DOC, type LedgerLine } from "@/lib/fin-books";
import { netSuppliers } from "@/lib/supplier-net";
import { monthlyPlan } from "@/lib/collections";

const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-09-10", due_days: 30, party_id: 1, party: "طرف", city: "", branch: "", payment_status: 0, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const base = (o: Partial<Input> = {}): Input => ({ sales: [], purchases: [], products: [], payments: [], entries: [], accounts: [], overrides: {}, fixed: [],
  settings: { target_gross_margin: 45, target_net_margin: 15 }, today: "2026-12-20", ...o });
const O = (no: string, date: string, unpaid: number) => ({ no, date, due: date, unpaid });

describe("alignToBalance", () => {
  it("takes what the account holds beyond the open invoices off the oldest first", () => {
    expect(alignToBalance([O("B", "2026-02-01", 500), O("A", "2026-01-01", 400)], 700, a => O(NO_DOC, "2026-01-01", a)))
      .toEqual([O("A", "2026-01-01", 200), O("B", "2026-02-01", 500)]);
  });
  it("adds one line for a balance beyond every open invoice, and leaves nothing open at or below zero", () => {
    expect(alignToBalance([O("A", "2026-01-01", 400)], 650, a => O(NO_DOC, "2026-01-01", a))).toEqual([O("A", "2026-01-01", 400), O(NO_DOC, "2026-01-01", 250)]);
    expect(alignToBalance([O("A", "2026-01-01", 400)], -50, a => O(NO_DOC, "2026-01-01", a))).toEqual([]);
    expect(alignToBalance([O("A", "2026-01-01", 400)], 400, a => O(NO_DOC, "2026-01-01", a))).toEqual([O("A", "2026-01-01", 400)]);
  });
});

describe("party balances follow the party's own account in Daftra", () => {
  const purchases = [doc({ id: 1, no: "P1", date: "2026-10-01", party_id: 2, party: "مورد أ", total: 1000, unpaid: 1000 }),
    doc({ id: 2, no: "P2", date: "2026-11-01", party_id: 2, party: "مورد أ", total: 600, unpaid: 600 }),
    doc({ id: 3, no: "P3", date: "2026-11-05", party_id: 3, party: "مورد ب", total: 300, unpaid: 300 }),
    doc({ id: 4, no: "P4", date: "2026-11-05", party_id: 4, party: "مورد ج", total: 200, unpaid: 200 })];
  const ledger = [
    { kind: "supplier" as const, entity_id: 2, name: "مورد أ", net: -1100 },   // a debit note of 500 not applied to an invoice
    { kind: "supplier" as const, entity_id: 3, name: "مورد ب", net: -450 },    // an opening balance of 150 with no invoice
    { kind: "supplier" as const, entity_id: 5, name: "مورد د", net: -80 },     // a balance with no open invoice at all
  ];

  it("brings every supplier's open purchases to its account balance (unchanged without an account)", () => {
    const f = computeFinance(base({ purchases, ledger }), "2026-12-01", "2026-12-20");
    const by = Object.fromEntries(f.ap.parties.map(p => [p.name, p.unpaid]));
    expect(by).toEqual({ "مورد أ": 1100, "مورد ب": 450, "مورد ج": 200, "مورد د": 80 });
    expect(f.ap.total).toBe(1830);
    expect(f.ap.open.filter(o => o.party === "مورد أ").map(o => [o.no, o.unpaid]).sort()).toEqual([["P1", 500], ["P2", 600]]);
    expect(f.ap.open.find(o => o.party === "مورد ب" && o.no === NO_DOC)?.unpaid).toBe(150);
  });

  it("keeps the documents when the journal mirror is empty", () => {
    expect(computeFinance(base({ purchases }), "2026-12-01", "2026-12-20").ap.total).toBe(2100);
  });

  it("matches an unlinked account by the party's exact name, and shows a customer's credit balance as credit", () => {
    const sales = [doc({ id: 7, no: "S1", party_id: 9, party: "عميل  هـ", total: 900, unpaid: 900 })];
    const f = computeFinance(base({ sales, ledger: [{ kind: null, entity_id: null, name: "عميل هـ", net: -100 }] }), "2026-12-01", "2026-12-20");
    expect(f.ar.total).toBe(0);
    expect(f.ar.credit_left).toEqual([{ key: "id:9", amount: 100 }]);
  });

  it("nets offsets from the corrected balance, so an offset settled in Daftra is not deducted twice", () => {
    const f = computeFinance(base({ purchases, ledger }), "2026-12-01", "2026-12-20");
    const plan = monthlyPlan(f.ap.open.map(o => ({ ...o })), "2026-12-20", "2026-12");
    const net = netSuppliers(plan.parties, [{ id: 1, supplier: "مورد أ", supplier_id: 2, client: "عميل", order_date: "2026-12-01", ref: "", status: "collected",
      collected_at: null, settled_at: null, settled_amount: null, short_closed: false, note: "", items: [], amount: 100, open: 100, short: 0, age: 19, late: false }]);
    expect(net.lines["id:2"]).toMatchObject({ daftra: 1100, offset: 100, net: 1000 });
  });
});

describe("statement balance", () => {
  it("shows the account's closing balance as the open amount, with a line for a balance no invoice carries", () => {
    const docs = [{ id: 1, no: "P1", date: "2026-11-01", due_days: 0, status: 0, total: 300, paid: 0, unpaid: 300, refund: 0 }];
    const L = (date: string, id: number, d: number, c: number, description = ""): LedgerLine => ({ date, entry_id: id, entry_no: String(id), entity_type: "", description, debit: d, credit: c });
    const st = ledgerStatement("supplier", [L("2026-01-01", 1, 0, 150, "رصيد افتتاحي"), L("2026-11-01", 2, 0, 300)], statement("supplier", docs, [], "2026-12-20"), "2026-12-20");
    expect(st.totals).toMatchObject({ balance: 450, open: 450, unallocated: 0 });
    expect(st.open.find(o => o.no === NO_DOC)).toMatchObject({ unpaid: 150, date: "2026-01-01", due: "2026-12-20", days_late: 0 });
  });
});
