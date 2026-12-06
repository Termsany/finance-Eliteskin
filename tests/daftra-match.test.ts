import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { accountEntity, mapParty } from "@/lib/daftra";
import { appBalances, partyMatch, type MAccount } from "@/lib/daftra-match";
import { statement } from "@/lib/fin-books";
import { computeFinance, type Doc, type Input } from "@/lib/finance";

const acc = (o: Partial<MAccount>): MAccount => ({ id: 1, name: "", balance: null, entity_type: "", entity_id: null, journal: null, line: null, ...o });

describe("Daftra records", () => {
  it("reads a party's name, opening balance and reported balance", () => {
    expect(mapParty({ id: "12", business_name: " عيادة ", starting_balance: "1500.5", starting_balance_date: "01/02/2026" }))
      .toEqual({ id: 12, name: "عيادة", opening: 1500.5, opening_date: "2026-02-01", balance: null });
    expect(mapParty({ id: 3, first_name: "سارة", last_name: "علي", balance: "-20" })).toMatchObject({ name: "سارة علي", opening: 0, balance: -20 });
  });
  it("reads which party an account belongs to", () => {
    expect(accountEntity({ entity_type: "client", entity_id: "44" })).toEqual({ entity_type: "client", entity_id: 44 });
    expect(accountEntity({})).toEqual({ entity_type: "", entity_id: null });
  });
});

describe("each party against Daftra", () => {
  const app = new Map([[1, { name: "عيادة أ", amount: 1000 }], [2, { name: "عيادة ب", amount: 500 }], [3, { name: "عيادة ج", amount: 200 }], [4, { name: "عيادة د", amount: 50 }]]);
  const accounts = [acc({ id: 10, entity_type: "Client", entity_id: 1, journal: 1000 }), acc({ id: 11, entity_type: "client", entity_id: 2, journal: 650 }),
    acc({ id: 12, name: "عيادة  ج", line: "receivables", journal: 200 })];
  const m = partyMatch("client", app, [{ id: 5, name: "عيادة هـ", opening: 300, balance: 300 }], accounts);
  it("takes Daftra's figure from the party's account, its record, or an account of the same name", () => {
    const by = new Map(m.rows.map(r => [r.id, r]));
    expect(by.get(1)).toMatchObject({ daftra: 1000, diff: 0, source: "account" });
    expect(by.get(2)).toMatchObject({ daftra: 650, diff: -150, source: "account" });
    expect(by.get(3)).toMatchObject({ daftra: 200, diff: 0, source: "name" });
    expect(by.get(4)).toMatchObject({ daftra: null, diff: null, source: null });
    expect(by.get(5)).toMatchObject({ app: 0, daftra: 300, diff: -300, source: "record", opening: 300 });
  });
  it("counts and orders the differences first", () => {
    expect(m.totals).toMatchObject({ parties: 5, matched: 2, off: 2, unknown: 1, diff: -450 });
    expect(m.rows[0].id).toBe(5);
  });
  it("lists accounts under customers that belong to no customer", () => {
    const x = partyMatch("client", new Map([[1, { name: "أ", amount: 100 }]]), [],
      [acc({ id: 10, entity_type: "client", entity_id: 1, journal: 100, line: "receivables" }), acc({ id: 11, name: "أوراق قبض", line: "receivables", journal: 700 }), acc({ id: 12, name: "فارغ", line: "receivables", journal: 0 })]);
    expect(x.others).toEqual([{ id: 11, name: "أوراق قبض", amount: 700 }]);
  });
  it("reads a supplier's account as what is owed to them", () => {
    const s = partyMatch("supplier", new Map([[7, { name: "مورد", amount: 900 }]]), [], [acc({ entity_type: "supplier", entity_id: 7, journal: -900 })]);
    expect(s.rows[0]).toMatchObject({ daftra: 900, diff: 0 });
  });
  it("shows a party in credit with a negative balance", () => {
    const b = appBalances([{ id: 1, name: "أ", unpaid: 300 }], [{ key: "id:2", amount: 120 }], new Map([[2, "ب"]]));
    expect([...b]).toEqual([[1, { name: "أ", amount: 300 }], [2, { name: "ب", amount: -120 }]]);
  });
});

describe("opening balances", () => {
  const sd = (o: Partial<Parameters<typeof statement>[1][number]>) => ({ id: 1, no: "1", date: "2026-10-01", due_days: 30, status: 0, total: 0, paid: 0, unpaid: 0, refund: 0, ...o });
  it("puts an opening balance first in the statement and settles it before the invoices", () => {
    const s = statement("client", [sd({ id: 0, no: "رصيد افتتاحي", date: "2026-01-01", due_days: 0, total: 400, unpaid: 400 }), sd({ id: 1, total: 1000, unpaid: 1000 })],
      [{ id: 9, date: "2026-10-05", amount: 400, invoice_id: null, method: "" }], "2026-10-10");
    expect(s.lines[0]).toMatchObject({ note: "رصيد افتتاحي", debit: 400, doc_id: null });
    expect(s.totals).toMatchObject({ balance: 1000, open: 1000, unallocated: 0 });
    expect(s.open.map(o => o.id)).toEqual([1]);
  });
  it("counts a customer's opening balance in what customers owe, and a credit opening against their invoices", () => {
    const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-09-10", due_days: 30, party_id: 1, party: "عميل", city: "", branch: "", payment_status: 0, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
    const inp: Input = { sales: [doc({ id: 1, party_id: 1, total: 1000, unpaid: 1000 }), doc({ id: 2, party_id: 2, total: 800, unpaid: 800 })], purchases: [], products: [], payments: [], entries: [], accounts: [],
      overrides: {}, fixed: [], settings: { target_gross_margin: 45, target_net_margin: 15 }, today: "2026-10-31",
      openings: [{ id: 1, name: "عميل", amount: 250, date: "2026-01-01" }, { id: 2, name: "عميل 2", amount: -300, date: "2026-01-01" }] };
    const ar = computeFinance(inp, "2026-10-01", "2026-10-31").ar;
    expect(ar.total).toBe(1750);
    expect(ar.open.find(o => o.id === -1)).toMatchObject({ no: "رصيد افتتاحي", unpaid: 250 });
  });
});
