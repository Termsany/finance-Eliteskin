import { describe, expect, it } from "vitest";
import { checkPlan, emptyPlan, explain, headline, lineOf, overPace, say, shapeStatus, SPLIT, type StatusIn } from "@/lib/status-core";

const nb = (s: string) => s.replace(/[\u00a0\u200e\u2068\u2069]/g, " ").replace(/ +/g, " ").trim();
const months = Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}`);
const plan = { ...emptyPlan(), lines: emptyPlan().lines.map(l => l.id === "arche" ? { ...l, target: 1_000_000 } : l.id === "dermomine" ? { ...l, target: 2_000_000 } : l) };
const sold = (date: string, key: string, item: string, net: number, cogs: number | null) => ({ date, key, item, net, cogs });
// Sunday 14 February 2027: half of the month gone
const IN = (o: Partial<StatusIn> = {}): StatusIn => ({ bank: { v: 245_300, floor: 160_000, typed: null, part: false }, dues: [], today: "2027-02-14", months, plan, saved: true, sync: { at: null, ok: true, running: false }, label: "2027", month: "فبراير 2027",
  monthly: [{ m: "2027-01", sales: 200_000, cogs: 90_000, opex: 50_000, other: 0, net: 60_000 }, { m: "2027-02", sales: 105_000, cogs: 40_000, opex: 20_000, other: 1_000, net: 46_000 }],
  sold: [sold("2027-01-10", "p1", "ARCHE Pearl 80", 80_000, 40_000), sold("2027-01-12", "p2", "Dermomine box", 120_000, 50_000), sold("2027-02-02", "p1", "ARCHE Pearl 80", 70_000, 30_000), sold("2027-02-03", "p9", "قفازات", 30_000, null), sold("2027-02-05", "p1", "ARCHE Pearl 80", -5_000, -2_000), sold("2026-12-30", "p1", "ARCHE", 9_999, 1)],
  spent: [{ date: "2027-01-05", cat: "marketing", amount: 30_000 }, { date: "2027-01-28", cat: "salaries", amount: 20_000 }, { date: "2027-02-02", cat: "travel", amount: 20_000 }],
  goal: { total: 2_100_000, month: 210_000 }, products: [{ key: "p1", name: "ARCHE Pearl 80" }], crm: [], approved: { travel: 24_000 },
  invoices: [{ id: 7, date: "2027-02-14", net: 70_000, key: "p1", item: "ARCHE Pearl 80" }, { id: 8, date: "2027-02-14", net: 500, key: "", item: "" }, { id: 3, date: "2027-01-16", net: 10, key: "p2", item: "Dermomine" }], ...o });

describe("Status", () => {
  const D = shapeStatus(IN());
  it("adds the cards up to the company's sales, in the year and in the month", () => {
    for (const k of ["y", "m"] as const) expect(D.lines.reduce((s, l) => s + l.s[k], 0)).toBeCloseTo(D.sales[k]);
    expect(D.sales).toEqual({ y: 305_000, m: 105_000 });
    // gloves are of no line, and 10 thousand of February's sales have no items at all
    expect(D.lines.at(-1)).toMatchObject({ id: "", name: "أصناف أخرى", s: { y: 40_000, m: 40_000 }, t: null, part: true });
    expect(D.lines.find(l => l.id === "arche")).toMatchObject({ s: { y: 145_000, m: 65_000 }, g: { y: 77_000, m: 37_000 }, t: { y: 1_000_000, m: 100_000 }, part: false });
  });
  it("takes the targets, and what was due by today, from the year's split", () => {
    expect(SPLIT.reduce((a, b) => a + b, 0)).toBe(100);
    expect(D.target).toEqual({ y: 3_000_000, m: 300_000 });                       // the lines added up
    expect(D.due.y).toBeCloseTo(.07 + .10 * .5); expect(D.due.m).toBe(.5);
    expect(shapeStatus(IN({ plan: { ...plan, sales: 5_000_000 } })).target?.y).toBe(5_000_000); // his own figure wins
    expect(D.left.months).toBe(10.5); expect(D.left.days).toBe(11);               // 14–28 Feb without Fridays and Saturdays
  });
  it("keeps the profit as the books have it", () => { expect([D.gross.y, D.opex.y, D.other.y, D.net.y]).toEqual([175_000, 70_000, 1_000, 106_000]); expect(D.goal).toEqual({ y: 2_100_000, m: 210_000 }); });
  it("leaves the fixed costs out of the budget, and uses the approved one where he wrote none", () => {
    expect(D.budget.map(b => [b.id, b.t, b.s])).toEqual([["marketing", null, 30_000], ["travel", 24_000, 20_000]]);
    expect(overPace(D.budget[1], D.gone)).toBe(true); expect(overPace(D.budget[0], D.gone)).toBe(false);
    const own = shapeStatus(IN({ plan: { ...plan, budget: { travel: 200_000, marketing: 20_000 } } })).budget;
    expect(own.map(b => b.t)).toEqual([20_000, 200_000]); expect(nb(explain({ ...D, budget: own }, "y", { k: "budget", id: "marketing" }))).toBe("تجاوز الميزانية بـ 10 ألف ريال.");
  });
  it("takes a line's target from «الميدان» only when its 12 months are there", () => {
    const crm = (n: number) => months.slice(0, n).map(m => ({ key: "p5", name: "PDRN 5ml", m, target: 50_000 }));
    expect(shapeStatus(IN({ crm: crm(12) })).lines.find(l => l.id === "pdrn")).toMatchObject({ t: { y: 600_000 }, crm: true });
    expect(shapeStatus(IN({ crm: crm(3) })).lines.find(l => l.id === "pdrn")?.t).toBeNull();
  });
  it("knows each product's line by its name, unless he chose another", () => {
    const at = (name: string, assign = {}) => lineOf({ key: "p1", name }, { lines: plan.lines, assign });
    expect([at("ARCHE Pearl 80"), at("DERMOMINE"), at("T-Lab PRP Tube"), at("GRO device"), at("Growth cream"), at("Spectra Derma Lab spray"), at("قفازات")]).toEqual(["arche", "dermomine", "prp", "grow", "", "spectra", ""]);
    expect(at("ARCHE Pearl 80", { p1: "" })).toBe(""); expect(at("قفازات", { p1: "prp" })).toBe("prp"); expect(at("ARCHE", { p1: "gone" })).toBe("arche");
    expect(lineOf({ key: "p3", name: "Dr. CYJ Hair Filler 1ml" }, { lines: [{ id: "n1", name: "Dr CYJ", target: null }], assign: {} })).toBe("n1");
  });
  it("draws 30 days and the newest invoices", () => {
    expect(D.days.length).toBe(30); expect([D.days[29], D.days[0]]).toEqual([70_500, 10]);
    expect(D.fresh.map(f => [f.id, f.line])).toEqual([[8, ""], [7, "arche"], [3, "dermomine"]]);
  });
  it("says it in words", () => {
    expect(nb(headline(D, "y"))).toBe("وصلنا 10% من هدف السنة، والباقي 2.69 مليون ريال");
    expect(nb(explain(D, "y", { k: "all" }))).toBe("الوصول للهدف يحتاج 257 ألف ريال كل شهر. يحتاج دفعة: Dermomine .");
    expect(nb(explain(D, "m", { k: "line", id: "arche" }))).toBe("ARCHE على المسار. الوصول للهدف يحتاج 3.2 ألف ريال كل يوم عمل. كل 100 ريال بيع منه ربحها 57.");
    expect(nb(headline(shapeStatus(IN({ plan: emptyPlan() })), "y"))).toBe("مبيعات السنة: 305 ألف ريال");
    expect([nb(say(999_600)), nb(say(1_234)), nb(say(0)), nb(say(-5_000))]).toEqual(["1 مليون", "1.2 ألف", "0", "−5 ألف"]);
  });
  it("says where the bank stands against the safe limit", () => {
    const at = (bank: object) => nb(explain({ ...D, bank: { ...D.bank, ...bank } }, "y", { k: "bank" }));
    expect(at({})).toBe("أعلى من الحد الآمن بـ 85.3 ألف ريال. الرقم من حسابات البنك في دفترة، بدون الخزينة.");
    expect(at({ v: 100_000 })).toContain("أقل من الحد الآمن بـ 60 ألف"); expect(at({ v: null })).toContain("غير معروف"); expect(at({ typed: "2027-02-01", part: true })).toMatch(/ناقص.*يدويًا/);
  });
  it("stands on the first day of a year with nothing sold", () => {
    const E = shapeStatus(IN({ today: "2027-01-01", monthly: [], sold: [], spent: [], invoices: [] }));
    expect(E.sales).toEqual({ y: 0, m: 0 }); expect(E.lines.length).toBe(7); expect(nb(headline(E, "y"))).toBe("وصلنا 0% من هدف السنة، والباقي 3 مليون ريال");
    expect(explain(E, "y", { k: "all" })).not.toMatch(/NaN|Infinity/); expect(explain(E, "m", { k: "net" })).not.toMatch(/NaN|Infinity/);
  });
  it("checks what is saved, and refuses what it cannot read", () => {
    const P = (o: object) => checkPlan({ sales: "9,900,000", lines: [{ id: "arche", name: "ARCHE", target: "٢٢٠٠٠٠٠" }], budget: { marketing: "450000", travel: "" }, split: SPLIT, assign: { p1: "arche", p2: "zz", x: "arche" }, ...o });
    expect(P({})).toMatchObject({ ok: true, plan: { sales: 9_900_000, lines: [{ target: 2_200_000 }], budget: { marketing: 450_000 }, assign: { p1: "arche" } } });
    const bad = (o: object) => { const c = P(o); return c.ok ? "" : c.error; };
    expect(bad({ split: SPLIT.map((x, i) => i ? x : 9) })).toContain("102%"); expect(bad({ budget: { salaries: 5 } })).toContain("غير معروف"); expect(bad({ sales: "1,5" })).toContain("هدف الشركة");
    expect(bad({ lines: [{ id: "a", name: "PRP" }, { id: "b", name: "prp " }] })).toContain("مرتين"); expect(bad({ split: [100] })).toContain("12"); expect(checkPlan(null).ok).toBe(false);
    const c = P({}); if (c.ok) expect(checkPlan(JSON.parse(JSON.stringify(c.plan)))).toEqual(c);
  });
});
