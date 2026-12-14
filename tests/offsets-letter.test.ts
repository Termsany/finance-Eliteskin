import { describe, it, expect } from "vitest";
import { summarize, supplierLetter, ofSupplier, type OffsetOrder } from "@/lib/offsets";

const o = (id: number, p: Partial<OffsetOrder>): OffsetOrder => ({ id, supplier: "مورد أ", supplier_id: 7, client: "عيادة", order_date: "2026-11-01", ref: "", status: "printed",
  collected_at: null, settled_at: null, settled_amount: null, short_closed: false, note: "", items: [{ item: "صنف", product_id: null, qty: 2, client_price: 100, my_price: 80 }], ...p });

describe("supplierLetter", () => {
  const { rows } = summarize([
    o(1, { status: "collected", order_date: "2026-11-05" }),                          // 40 to deduct now
    o(2, {}),                                                                          // 40 not collected yet
    o(3, { status: "settled", settled_amount: 30 }),                                   // 10 short from before
    o(4, { status: "settled", settled_amount: 40 }),                                   // fully settled: left out
    o(5, { supplier_id: null, status: "collected" }),                                  // unlinked, same name: included
    o(6, { supplier: "مورد ب", supplier_id: 8, status: "collected" }),               // another supplier
  ], "2026-12-14");

  it("splits one supplier's open orders into now, earlier shortfalls and later", () => {
    const l = supplierLetter(rows, { id: 7, name: "مورد أ" });
    expect(l.collected.map(r => r.id)).toEqual([5, 1]);
    expect(l.earlier.map(r => r.id)).toEqual([3]);
    expect(l.printed.map(r => r.id)).toEqual([2]);
    expect(l.totals).toEqual({ collected: 80, earlier: 10, now: 90, later: 40, all: 130 });
  });

  it("matches by name when the supplier has no Daftra id", () => {
    expect(ofSupplier({ supplier: "مورد أ", supplier_id: 7 }, { id: null, name: "مورد أ" })).toBe(true);
    expect(ofSupplier({ supplier: "مورد أ", supplier_id: 9 }, { id: 7, name: "مورد أ" })).toBe(false);
    expect(supplierLetter(rows, { id: 99, name: "غير موجود" }).totals.all).toBe(0);
  });
});
