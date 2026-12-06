import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { mapInvoice, isoDate } from "@/lib/daftra";

describe("Daftra invoice mapping", () => {
  const inv = { id: "182", no: "00008D", date: "2026-09-15", due_after: "90", client_id: "17", client_business_name: "مستشفى المواساة", client_city: "dammam", payment_status: "1",
    currency_code: "SAR", summary_total: "27427.5", summary_paid: "10000", summary_unpaid: "17427.5", summary_refund: 0, modified: "2026-09-15 16:11:54",
    InvoiceTax: { 1: { invoice_value: 3577.5 } }, InvoiceCustomField: [{ label: "branch", value: "Dammam" }],
    InvoiceItem: [{ item: "DIVES AMI 200", unit_price: "900", quantity: "50", product_id: "15", subtotal: 27427.5, summary_tax1: 3577.5, calculated_discount: 21150 }] };
  it("recognises revenue net of VAT and keeps payment figures", () => {
    const { row, lines } = mapInvoice(inv);
    expect(row).toMatchObject({ id: 182, net: 23850, tax: 3577.5, total: 27427.5, paid: 10000, unpaid: 17427.5, branch: "dammam", due_days: 90, party_name: "مستشفى المواساة" });
    expect(lines).toEqual([{ line: 1, product_id: 15, item: "DIVES AMI 200", quantity: 50, unit_price: 900, discount: 21150, net: 23850, tax: 3577.5 }]);
  });
  it("falls back to the contact name and tolerates missing taxes/items", () => {
    const { row, lines } = mapInvoice({ id: "1", date: "2026-01-02", client_first_name: "ayob", summary_total: "100" });
    expect(row.party_name).toBe("ayob"); expect(row.net).toBe(100); expect(lines).toEqual([]);
  });
  it("normalises Daftra date formats", () => { expect(isoDate("15/09/2026")).toBe("2026-09-15"); expect(isoDate("2026-09-15 10:00")).toBe("2026-09-15"); expect(isoDate("5/1/2026")).toBe("2026-01-05"); expect(isoDate("")).toBe(""); });
});

describe("mapInvoicePayments", () => {
  it("takes the payments recorded inside an invoice's detail", async () => {
    const { mapInvoicePayments } = await import("@/lib/daftra");
    const rows = mapInvoicePayments({ Invoice: { id: 4 }, InvoiceItem: [{ id: 1, amount: 5 }],
      InvoicePayment: [{ id: "29", amount: "3000.00", date: "2026-02-10", payment_method: "Bank Transfer", status: "1" }, { id: "0", amount: "1" }] }, 4, 77);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 29, invoice_id: 4, client_id: 77, pay_date: "2026-02-10", amount: 3000, method: "Bank Transfer", status: "1" });
    expect(mapInvoicePayments({ Invoice: { id: 4 } }, 4, 77)).toEqual([]);
  });
});

import { mapJournal } from "@/lib/daftra";
describe("journal entry mapping", () => {
  it("finds the lines under whatever key Daftra uses", () => {
    const j = mapJournal({ id: "9", date: "2026-03-05", JournalTransaction: [
      { id: "1", journal_account_id: "40", debit: "115", credit: "0", description: "بنك" },
      { id: "2", journal_account_id: "71", debit: "0", credit: "100" },
      { id: "3", journal_account_id: "88", debit: "0", credit: "15" },
    ] });
    expect(j.lineKey).toBe("JournalTransaction");
    expect(j.lines).toHaveLength(3);
    expect(j.lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
    expect(j.lines[0]).toMatchObject({ id: 1, entry_id: 9, date: "2026-03-05", account_id: 40, debit: 115 });
  });
  it("returns no lines for a header-only row", () => {
    const j = mapJournal({ id: 9, date: "05/03/2026", description: "x", tags: [] });
    expect(j.lineKey).toBeNull(); expect(j.lines).toHaveLength(0); expect(j.date).toBe("2026-03-05");
  });
});

describe("dedicated Daftra statement feeds", () => {
  it("keeps real payment references as metadata, never as the internal key", async () => {
    const { normalizeStatementPayment } = await import("@/lib/daftra");
    const p = { id: 812, code: "S-019", invoice_id: 41, client_id: null, amount: "155.25", date: "2026-06-06 00:00:00", status: 1, payment_method: "bank_transfer" };
    expect(normalizeStatementPayment(p)?.slice(0, 7)).toEqual([812, 41, null, "2026-06-06", 155.25, "bank_transfer", "1"]);
    expect(normalizeStatementPayment({ ...p, invoice_id: null })).toBeNull();
  });

  it("merges credit notes by API ID, never by document display number", async () => {
    const { mergeSalesOtherDocs } = await import("@/lib/daftra");
    expect(mergeSalesOtherDocs([{ id: 5, no: "CN-37", type: "5" }, { id: 6, no: "CN-37", type: "6" }],
      [{ id: 5, no: "CN-37", summary_total: "1200" }])).toEqual([
      { id: 5, no: "CN-37", type: "5", summary_total: "1200" }, { id: 6, no: "CN-37", type: "6" }]);
  });
});
