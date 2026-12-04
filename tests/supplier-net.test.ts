import { describe, expect, it } from "vitest";
import { netSuppliers, supplierAlerts } from "@/lib/supplier-net";
import type { PartyLine } from "@/lib/collections";
import type { OffsetRow } from "@/lib/offsets";

const party = (key: string, party: string, id: number | null, total: number, overdue = 0): PartyLine => ({ key, party, party_id: id, dup: false,
  age: { d30: overdue, d60: 0, d90: 0, over: 0 }, total, overdue, selected: 0, after: 0, oldest: overdue ? 10 : 0, next_due: null, rows: [] });
let n = 0;
const row = (supplier: string, supplier_id: number | null, open: number, p: Partial<OffsetRow> = {}): OffsetRow => ({ id: ++n, supplier, supplier_id, client: "عيادة",
  order_date: "2026-11-01", ref: "", status: "printed", collected_at: null, settled_at: null, settled_amount: null, short_closed: false, note: "", items: [],
  amount: open, open, short: 0, age: 5, late: false, ...p });

describe("suppliers after offsets", () => {
  const parties = [party("id:1", "مورد أ", 1, 50000, 20000), party("id:2", "مورد ب", 2, 3000)];

  it("subtracts each supplier's open offsets from its Daftra balance", () => {
    const rows = [
      row("مورد أ القديم", 1, 4000, { status: "collected" }),      // linked by number, though the typed name differs
      row("مورد أ", null, 1000),                                    // not linked, but the name matches a Daftra supplier
      row("مورد ب", 2, 5000),                                       // more than owed: the supplier owes us
      row("مورد ج", null, 700),                                     // no Daftra balance at all
      row("مورد أ", 1, 0, { status: "settled" }),                   // settled: already in Daftra's balance
    ];
    const r = netSuppliers(parties, rows);
    expect(r.lines["id:1"]).toMatchObject({ daftra: 50000, offset: 5000, collected: 4000, net: 45000, orders: 2 });
    expect(r.lines["id:2"].net).toBe(-2000);
    expect(r.only_offset.map(l => l.supplier)).toEqual(["مورد ج"]);
    expect(r.totals).toMatchObject({ daftra: 53000, offset: 10700, net: 45000, owes_us: 2700, collected: 4000 });
  });

  it("says what to act on: unlinked names first, then asking for a deduction before paying", () => {
    const r = netSuppliers(parties, [row("مورد أ", 1, 4000, { status: "collected", late: true }), row("مورد ب", 2, 5000)]);
    const a = supplierAlerts(Object.values(r.lines), ["مورد س"]);
    expect(a[0].kind).toBe("unlinked");
    expect(a.find(x => x.kind === "ask")?.title).toContain("4,000");
    expect(a.find(x => x.kind === "ask")?.text).toContain("46,000");
    expect(a.find(x => x.kind === "late")?.key).toBe("id:1");
    expect(a.find(x => x.kind === "owes")?.amount).toBe(2000);
  });
});
