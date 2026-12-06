import { describe, it, expect } from "vitest";
import { statement, ledgerStatement, ledgerKind, type LedgerLine } from "@/lib/fin-books";

const L = (date: string, entry_id: number, entity_type: string, debit: number, credit: number, description = ""): LedgerLine =>
  ({ date, entry_id, entry_no: String(entry_id), entity_type, description, debit, credit });

describe("ledgerKind", () => {
  it("classifies Daftra's entry sources", () => {
    expect(ledgerKind("purchase_order", "")).toBe("invoice");
    expect(ledgerKind("purchase_refund", "")).toBe("refund");
    expect(ledgerKind("", "اشعار مدين المشتريات #00001")).toBe("refund");
    expect(ledgerKind("purchase_order_payment", "")).toBe("payment");
    expect(ledgerKind("", "رصيد افتتاحي")).toBe("opening");
  });
});

describe("ledgerStatement", () => {
  it("follows the supplier's account, including a return not applied to any purchase", () => {
    // two purchases 1000 + 500, a payment of 600 on the first, and a return of 200 Daftra has not applied to an invoice
    const docs = [
      { id: 1, no: "P1", date: "2026-01-01", due_days: 0, status: 1, total: 1000, paid: 600, unpaid: 400, refund: 0 },
      { id: 2, no: "P2", date: "2026-02-01", due_days: 0, status: 0, total: 500, paid: 0, unpaid: 500, refund: 0 },
    ];
    const base = statement("supplier", docs, [], "2026-03-01");
    expect(base.totals.balance).toBe(900);   // the documents alone miss the return
    const st = ledgerStatement("supplier", [
      L("2026-01-01", 10, "purchase_order", 0, 1000),
      L("2026-01-15", 11, "purchase_order_payment", 600, 0, "تحويل بنكي"),
      L("2026-02-01", 12, "purchase_order", 0, 500),
      L("2026-02-20", 13, "purchase_refund", 200, 0),
    ], base, "2026-03-01");
    expect(st.source).toBe("ledger");
    expect(st.totals).toMatchObject({ invoiced: 1500, paid: 600, refunds: 200, balance: 700, open: 700, unallocated: 0 });
    expect(st.lines.map(l => l.balance)).toEqual([1000, 400, 900, 700]);
    expect(st.lines[1].note).toBe("تحويل بنكي");
    // the unapplied return settles the oldest open purchase first
    expect(st.open.find(o => o.no === "P1")?.unpaid).toBe(200);
    expect(st.open.find(o => o.no === "P2")?.unpaid).toBe(500);
  });

  it("nets several lines of one entry and keeps a customer's opening balance", () => {
    const base = statement("client", [], [], "2026-03-01");
    const st = ledgerStatement("client", [
      L("2025-12-31", 1, "", 300, 0, "رصيد افتتاحي"),
      L("2026-01-05", 2, "invoice", 1150, 0), L("2026-01-05", 2, "invoice", 0, 150),
      L("2026-01-20", 3, "client_payment", 0, 500),
    ], base, "2026-03-01");
    expect(st.lines.map(l => [l.note, l.debit, l.credit, l.balance])).toEqual([
      ["رصيد افتتاحي", 300, 0, 300], ["فاتورة — قيد 2", 1000, 0, 1300], ["سند قبض — قيد 3", 0, 500, 800]]);
    expect(st.totals).toMatchObject({ invoiced: 1300, paid: 500, refunds: 0, balance: 800 });
  });
});
