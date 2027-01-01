import { describe, expect, it } from "vitest";
import { shapeTree, type ShapeIn } from "@/lib/fin-tree";
import { buildTrees, done, explain, findIn, nodeAt, onPlan, perMonth, plan, ratio, treeTitle, yearTarget, type Lens } from "@/lib/fin-tree-core";

const nb = (s: string) => s.replace(/[\u00a0\u200e]/g, " ").replace(/ +/g, " ");
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
const line = (date: string, client: string, item: string, net: number, cogs: number | null) => ({ inv: 1, date, client_id: null, client, key: item, product_id: null, item, net, cogs });
const exp = (date: string, account: string, amount: number, treatment = "opex") => ({ date, account, account_id: account.length, amount, treatment });
// books from March; today is 16 April (half the month gone)
const IN = (over: Partial<ShapeIn> = {}): ShapeIn => ({ months, today: "2026-04-15", booksStart: "2026-03-01",
  fin: { monthly: [{ m: "2026-03", sales: 100_000, cogs: 42_000, opex: 30_000, other: 1_000 }, { m: "2026-04", sales: 40_000, cogs: 16_000, opex: 12_000, other: 0 }],
    profit_lines: [line("2026-03-05", "عيادة أ", "ARCHE", 60_000, 24_000), line("2026-03-09", "عيادة ب", "Dermomine", 40_000, 16_000), line("2026-04-03", "عيادة أ", "ARCHE", 30_000, 12_000), line("2026-04-04", "عيادة ب", "ARCHE", 10_000, null)],
    entries: [exp("2026-03-28", "رواتب", 20_000), exp("2026-03-10", "إيجار المكتب", 10_000), exp("2026-04-02", "إيجار المكتب", 12_000), exp("2026-03-11", "شحن وارد", 2_000, "cogs"), exp("2026-03-12", "أصل", 9_000, "exclude")] } as unknown as ShapeIn["fin"],
  goal: { gm: .6, opex: 25_000, split: months.map(m => ({ m, sales: 80_000, profit: 23_000 })) },
  budgetOf: m => m >= "2026-03" ? { salaries: 20_000, rent: 8_000 } : null, catOf: (_id, _k, text) => /رواتب/.test(text) ? "salaries" : /إيجار/.test(text) ? "rent" : "other", ...over });

describe("the tree of the books", () => {
  const D = { ...shapeTree(IN()), years: ["2026-01"], auto: false }, T = buildTrees(D);
  const now: Lens = { m: null, f: false, td: D.td, frac: D.frac }, end: Lens = { ...now, f: true };
  it("knows where today is, and where the books start", () => { expect([D.td, D.frac, D.b0]).toEqual([3, .5, 2]); });
  it("closes every list on the books' own totals", () => {
    const col = (rows: Array<{ a: number[] }>, i: number) => rows.reduce((s, r) => s + r.a[i], 0);
    for (const i of [2, 3]) { expect(col(D.products, i)).toBe(D.sales[i]); expect(col(D.clients, i)).toBe(D.sales[i]); expect(col(D.cats, i)).toBe(D.opex[i]); }
    // the cost of goods on no product: the cost entry of March, and April's line whose cost is not known
    expect([D.cogsRest[2], D.cogsRest[3]]).toEqual([2_000, 4_000]);
    expect(D.cats.map(c => [c.id, c.a[2]])).toEqual([["salaries", 20_000], ["rent", 10_000]]);
  });
  it("adds the heart up from its branches: sales − cost − expenses + other income", () => {
    expect(done(T.profit, now)).toBe(100_000 - 42_000 - 30_000 + 1_000 + 40_000 - 16_000 - 12_000);
    expect(T.profit.kids.map(k => k.id)).toEqual(["sales", "cogs", "opex", "other"]);
    expect(done(nodeAt(T.profit, "sales/pARCHE"), now)).toBe(100_000);
    expect(done(nodeAt(T.clients, "cعيادة أ/pARCHE"), now)).toBe(90_000);
    expect(nodeAt(T.clients, "cعيادة أ").party).toBe("عيادة أ");
  });
  it("plans nothing before the books start, and half of this month so far", () => {
    const s = nodeAt(T.profit, "sales");
    expect([s.pm[1], s.pm[2], yearTarget(s)]).toEqual([0, 80_000, 800_000]);
    expect(plan(s, now)).toBe(120_000); expect(plan(s, { ...now, m: 3 })).toBe(40_000); expect(plan(s, { ...now, m: 3, f: true })).toBe(80_000);
    expect(ratio(s, now)).toBeCloseTo(140 / 120); expect(ratio(s, { ...now, m: 1 })).toBeNull();
  });
  it("reads a cost the other way round", () => {
    const o = nodeAt(T.expenses, "rent"), l3: Lens = { ...now, m: 2 };
    expect([done(o, l3), plan(o, l3), onPlan(o, l3)]).toEqual([10_000, 8_000, false]);
    expect(onPlan(nodeAt(T.expenses, "salaries"), l3)).toBe(true);
    expect(nb(treeTitle(T.expenses, l3))).toBe("المصروفات أعلى من الميزانية بـ ألفين ريال");
  });
  it("ends the year at the usual month, and moves only sales and their cost with the slider", () => {
    const s = nodeAt(T.profit, "sales"), o = nodeAt(T.profit, "opex");
    // the closed month of the books is March: 100 thousand a month to come, half of one for the rest of April
    expect(done(s, end)).toBe(140_000 + 50_000 + 8 * 100_000); expect(done(o, end)).toBe(42_000 + 15_000 + 8 * 30_000);
    const up = buildTrees(D, 1.2);
    expect(done(nodeAt(up.profit, "sales"), end)).toBeCloseTo(140_000 + 1.2 * 850_000); expect(done(nodeAt(up.profit, "opex"), end)).toBe(done(o, end));
    expect(done(up.profit, now)).toBe(done(T.profit, now));
    expect(T.fc).toBe(true);
  });
  it("says it in words", () => {
    expect(nb(treeTitle(T.profit, now))).toBe("صافي الربح أعلى من الهدف بـ 6.5 ألف ريال");
    expect(nb(explain(nodeAt(T.profit, "sales"), now))).toContain("المبيعات أعلى من الهدف بـ 17%، وهذا جيد.");
    expect(nb(explain(nodeAt(T.profit, "sales"), now))).toContain("الأكبر: ARCHE، بحصة 71%.");
    expect(perMonth(nodeAt(T.profit, "sales"), now)).toBeCloseTo((800_000 - 140_000) / 8.5);
    expect(findIn(T, "derm").map(h => [h.t, h.path])).toContainEqual(["products", "pDermomine"]);
  });
  it("shows a year with no goal and no books without inventing any", () => {
    const E = { ...shapeTree(IN({ fin: null, goal: null, budgetOf: () => null, today: "2027-01-01", months: months.map(m => m.replace("2026", "2027")) })), years: [], auto: false }, t = buildTrees(E);
    expect([E.td, E.plan, E.budget, t.fc]).toEqual([0, null, null, false]);
    expect(ratio(t.profit, { m: null, f: false, td: 0, frac: E.frac })).toBeNull();
    expect(nb(treeTitle(t.profit, { m: null, f: false, td: 0, frac: E.frac }))).toBe("صافي الربح: 0 ريال، ولا هدف مسجل");
  });
  it("keeps a long list to its largest lines and one line for the rest", () => {
    const many = Array.from({ length: 12 }, (_, i) => line("2026-03-05", `عميل ${i}`, `منتج ${i}`, 1_000 * (i + 1), 0));
    const L = shapeTree(IN({ fin: { monthly: [{ m: "2026-03", sales: 78_000, cogs: 0, opex: 0, other: 0 }], profit_lines: many, entries: [] } as unknown as ShapeIn["fin"] }));
    expect(L.products.length).toBe(8); expect(L.products[7]).toMatchObject({ id: "rest", n: "باقي المنتجات" }); expect(L.products.reduce((s, p) => s + p.a[2], 0)).toBe(78_000);
  });
});
