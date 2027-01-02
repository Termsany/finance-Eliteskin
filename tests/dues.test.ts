import { describe, expect, it } from "vitest";
import { shapeDues, tiles, type DuesIn } from "@/lib/dues";
import { afterDues, duesFirst } from "@/lib/status-core";

const spent = (m: string, cat: "salaries" | "rent" | "marketing", account: string, amount: number) => ({ date: `${m}-05`, cat, account, amount });
const app = (o: object) => ({ id: 1, name: "اشتراك", cat: "اشتراكات", amount: 500, type: "fixed" as const, start: "2026-12", end: null, stop: null, date: null, note: "", ...o });
const two = (c: "salaries" | "rent" | "marketing", n: string, v: number) => ["2026-11", "2026-12"].map(m => spent(m, c, n, v));
// the books start on 1 November 2026: only two closed months
const IN = (o: Partial<DuesIn> = {}): DuesIn => ({ today: "2027-01-02", booksStart: "2026-11-01", app: [], wages: {}, paid: [{ party: "أ", party_id: 1, amount: 4_000, due: "2027-01-10" }, { party: "أ", party_id: 1, amount: 900, due: "2027-03-01" }],
  open: [{ no: "1", party: "أ", party_id: 1, unpaid: 10_000, due: "2026-12-20" }, { no: "2", party: "أ", party_id: 1, unpaid: 6_000, due: "2027-01-15" }, { no: "3", party: "ب", party_id: 2, unpaid: 30_000, due: "2027-02-10" }, { no: "4", party: "ب", party_id: 2, unpaid: 7_000, due: "2027-03-10" }],
  spent: [...two("rent", "إيجار المكتب", 6_500), ...two("salaries", "رواتب وأجور", 31_000), ...two("salaries", "التأمينات الاجتماعية", 1_200), ...two("salaries", "مكافآت وعمولات", 3_000), ...two("marketing", "إعلانات", 9_000), spent("2026-12", "rent", "صيانة", 800), spent("2027-01", "rent", "إيجار المكتب", 6_500)], ...o });
const by = (x: DuesIn, i = 0) => Object.fromEntries(shapeDues(x)[i].rows.map(r => [r.n, [r.v, r.paid, r.left, r.late]]));

describe("the month's dues", () => {
  it("has each supplier's invoices due in the month, what is late, and what was paid of them", () => {
    const [jan, feb] = shapeDues(IN());
    expect(jan.rows[0]).toMatchObject({ n: "أ", v: 20_000, paid: 4_000, left: 16_000, late: 10_000, due: "2027-01-15" });   // the 900 was for March's invoice
    expect(jan.rows.some(r => r.n === "ب")).toBe(false);
    expect(feb.rows.filter(r => r.k === "sup")).toMatchObject([{ n: "ب", v: 30_000, left: 30_000, late: 0 }]);              // January's late ones are not counted twice
    expect([jan.sup, feb.sup]).toEqual([16_000, 30_000]);
  });
  it("knows the rent and the wages from two closed months, and leaves out what is not fixed", () => {
    expect(by(IN())).toMatchObject({ "إيجار المكتب": [6_500, 6_500, 0, 0], "رواتب وأجور": [31_000, 0, 31_000, 0], "التأمينات الاجتماعية": [1_200, 0, 1_200, 0] });
    for (const n of ["إعلانات", "صيانة", "مكافآت وعمولات"]) expect(by(IN())[n]).toBeUndefined();
    expect(by(IN(), 1)["إيجار المكتب"]).toEqual([6_500, 0, 6_500, 0]);
  });
  it("takes the wages from the staff once, not again from Daftra or from his own line", () => {
    const x = by(IN({ wages: { "2027-01": { amount: 84_500, n: 6, slips: false }, "2027-02": null }, app: [app({ id: 1, name: "راتب", cat: "مرتبات" }), app({ id: 2 }), app({ id: 3, name: "انتهى", stop: "2027-01" }), app({ id: 4, name: "رسوم", type: "once", start: null, date: "2027-01-20" })] }));
    expect(x["الرواتب"]).toEqual([84_500, 0, 84_500, 0]); expect(x["اشتراك"]).toEqual([500, 0, 500, 0]); expect(x["رسوم"]).toBeDefined();
    for (const n of ["رواتب وأجور", "راتب", "انتهى"]) expect(x[n]).toBeUndefined(); expect(x["التأمينات الاجتماعية"]).toBeDefined();
  });
  it("adds up, folds a long list, and sets it against the bank", () => {
    const [jan] = shapeDues(IN()); expect(jan.left).toBe(jan.sup + jan.fix); expect(jan.rows.reduce((s, r) => s + r.v, 0)).toBe(jan.left + jan.paid);
    const many = Array.from({ length: 9 }, (_, i) => ({ no: "", party: `م${i}`, party_id: i, unpaid: 1_000 + i, due: "2027-01-20" })), rows = shapeDues(IN({ open: many, paid: [] }))[0].rows, t = tiles(rows);
    expect(t.filter(r => r.k === "sup").length).toBe(4); expect(t.reduce((s, r) => s + r.left, 0)).toBe(rows.reduce((s, r) => s + r.left, 0));
    const bank = (v: number | null) => afterDues({ bank: { v, floor: null, typed: null, part: false }, dues: [jan] });
    expect(bank(jan.left)?.ok).toBe(true); expect(bank(jan.left - 1)?.ok).toBe(false); expect(bank(null)).toBeNull();
    expect([duesFirst("2027-01-02"), duesFirst("2027-01-11")]).toEqual([true, false]);
  });
});
