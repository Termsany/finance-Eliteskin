import { describe, expect, it } from "vitest";
import { analyze, previousRange, recurring, suggestCategory, type XEntry } from "@/lib/expenses";

let id = 0;
const e = (date: string, amount: number, p: Partial<XEntry> = {}): XEntry => ({ id: ++id, date, amount, tax: 0, account_id: 1, account: "رواتب", code: "5201",
  vendor: "", note: "", treatment: "opex", cat: "salaries", ...p });
const rent = (date: string, amount = 5000) => e(date, amount, { account_id: 2, account: "إيجار المكتب", code: "5202", cat: "rent", vendor: "مالك العقار" });

describe("expense headings", () => {
  it("suggests a heading from the account name", () => {
    expect(suggestCategory("رواتب الموظفين")).toBe("salaries");
    expect(suggestCategory("بدل نقل")).toBe("salaries");              // an allowance is pay, not shipping
    expect(suggestCategory("عمولات بنكية")).toBe("fees");             // a bank fee, not a commission
    expect(suggestCategory("مصاريف شحن أرامكس")).toBe("shipping");
    expect(suggestCategory("إيجار المستودع")).toBe("rent");
    expect(suggestCategory("عينات مجانية")).toBe("samples");
    expect(suggestCategory("رسوم تجديد إقامة")).toBe("fees");
    expect(suggestCategory("حساب غريب")).toBe("other");
  });

  it("compares with the period of the same length right before", () => {
    expect(previousRange("2026-03-01", "2026-03-31")).toEqual(["2026-02-01", "2026-02-28"]);
    expect(previousRange("2026-01-01", "2026-03-31")).toEqual(["2025-10-01", "2025-12-31"]);
    expect(previousRange("2026-04-10", "2026-04-19")).toEqual(["2026-03-31", "2026-04-09"]);
  });
});

describe("expense analysis", () => {
  const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];
  const base = months.flatMap(m => [e(`${m}-25`, 20000), rent(`${m}-01`)]);

  it("finds what recurs every month and the floor it sets", () => {
    const extra = e("2026-03-10", 3000, { account_id: 3, account: "دعاية", code: "5301", cat: "marketing" });
    const r = recurring([...base, extra], "2026-07-15");
    expect(r.months).toEqual(months);
    expect(r.list.map(x => x.account)).toEqual(["رواتب", "إيجار المكتب"]);
    expect(r.floor).toBe(25000);
    expect(r.list[0].day).toBe(25);
    expect(r.avg).toBe(25500);                                          // (6 × 25,000 + 3,000) / 6
  });

  it("splits a period by heading, against sales and the period before", () => {
    const all = [...base, e("2026-06-12", 4000, { account_id: 3, account: "دعاية", code: "5301", cat: "marketing", vendor: "وكالة" }),
      e("2026-06-20", 9000, { account_id: 9, account: "جاري الشريك", code: "2301", treatment: "exclude", cat: "other" })];
    const a = analyze(all, "2026-06-01", "2026-06-30", "2026-07-02", { "2026-06": 116000 });
    expect(a.total).toBe(29000);
    expect(a.excluded).toBe(9000);
    expect(a.of_sales).toBe(25);
    expect(a.delta).toBe(4000);
    expect(a.byCat.map(c => [c.cat, c.amount])).toEqual([["salaries", 20000], ["rent", 5000], ["marketing", 4000]]);
    expect(a.vendors[0]).toMatchObject({ vendor: "مالك العقار", amount: 5000 });
    expect(a.alerts.find(x => x.kind === "spike")?.filter).toEqual({ cat: "marketing" });
    expect(a.alerts.find(x => x.kind === "new" && x.filter?.vendor === "وكالة")).toBeTruthy();
    expect(a.alerts.find(x => x.kind === "review")?.amount).toBe(9000);
    expect(analyze(all, "2026-06-01", "2026-06-30", "2026-07-02", {}, { cat: "rent" }).list.map(x => x.amount)).toEqual([5000]);
  });

  it("flags the same amount to the same party twice, and a monthly expense not yet recorded", () => {
    const all = [...base.filter(x => !(x.cat === "rent" && x.date.startsWith("2026-06"))), e("2026-06-03", 1200, { account_id: 4, account: "صيانة", cat: "rent", vendor: "فني" }),
      e("2026-06-05", 1200, { account_id: 4, account: "صيانة", cat: "rent", vendor: "فني" })];
    const a = analyze(all, "2026-06-01", "2026-06-30", "2026-07-02", {});
    const dup = a.alerts.find(x => x.kind === "duplicate");
    expect(dup?.filter?.ids).toHaveLength(2);
    expect(a.alerts.find(x => x.kind === "missing")?.title).toContain("إيجار المكتب");
  });
});
