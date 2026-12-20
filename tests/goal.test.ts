import { describe, expect, it } from "vitest";
import { fiscalMonths, goalProgress, learnLift, nextSeasons, proposeGoal, seasonFrac, seasonOn, splitGoal, addMonth } from "@/lib/goal";

describe("seasons", () => {
  it("follows the Umm al-Qura calendar for Ramadan and Eid al-Adha", () => {
    expect(seasonOn("2026-02-18")).toBe("ramadan");          // 1 Ramadan 1447
    expect(seasonOn("2026-02-17")).toBeNull();
    expect(seasonOn("2026-03-22")).toBe("ramadan");          // 3 Shawwal: still Eid
    expect(seasonOn("2026-05-27")).toBe("adha");
    expect(seasonOn("2027-02-08")).toBe("ramadan");          // eleven days earlier the next year
    expect(seasonOn("2026-12-15")).toBe("yearend");
    expect(seasonFrac("2026-03").ramadan).toBeCloseTo(22 / 31, 5);
  });
  it("lists the next seasons with their dates", () => {
    const s = nextSeasons("2026-12-07", 120);
    expect(s.map(x => x.season)).toEqual(["ramadan"]);       // the year end has already started on the 7th of December
    expect(s[0].start).toBe("2027-02-08");
  });
});

describe("profit goal", () => {
  it("proposes last year's profit grown by the rate, annualised when the history is short", () => {
    expect(proposeGoal(Array.from({ length: 12 }, (_, i) => ({ m: addMonth("2025-01", i), net: 10000 })), 0.1).total).toBe(132000);
    expect(proposeGoal([{ m: "2026-01", net: 5000 }, { m: "2026-02", net: 7000 }], 0).total).toBe(72000);
  });
  it("spreads the goal by sales, so season months carry more profit, and adds up to the goal", () => {
    const months = fiscalMonths("2027-01-15", 1);
    expect(months[0]).toBe("2027-01"); expect(months[11]).toBe("2027-12");
    const p = splitGoal(120000, months, 0.4, 20000, { ramadan: 0.5, adha: 0, yearend: 0 });
    expect(p.sales).toBeCloseTo((120000 + 240000) / 0.4, 2);
    expect(p.split.reduce((t, x) => t + x.profit, 0)).toBeCloseTo(120000, 0);
    const feb = p.split.find(x => x.m === "2027-02")!, jun = p.split.find(x => x.m === "2027-06")!;
    expect(feb.profit).toBeGreaterThan(jun.profit);
    expect(feb.seasons).toContain("ramadan");
    expect(splitGoal(120000, fiscalMonths("2026-07-01", 7), 0.4, 20000, { ramadan: 0, adha: 0, yearend: 0 }).months[0]).toBe("2026-07");
  });
  it("learns a season's lift from the company's own months", () => {
    const months = Array.from({ length: 24 }, (_, i) => addMonth("2025-01", i));
    const hist = months.map(m => ({ m, sales: 100000 * (1 + 0.4 * seasonFrac(m).ramadan) }));
    const l = learnLift(hist);
    expect(l.ramadan!).toBeGreaterThan(0.3); expect(l.ramadan!).toBeLessThan(0.5);
    expect(learnLift(hist.slice(0, 4)).ramadan).toBeNull();
  });
  it("shows the year to date against the plan", () => {
    const p = splitGoal(120000, fiscalMonths("2027-01-01", 1), 0.4, 20000, { ramadan: 0, adha: 0, yearend: 0 });
    const g = goalProgress(p, [{ m: "2027-01", sales: 70000, net: 9000 }, { m: "2027-02", sales: 30000, net: 1000 }], "2027-02-14");
    expect(g.ytd).toBe(9000); expect(g.ytd_target).toBe(10000); expect(g.gap).toBe(-1000);
    expect(g.month).toMatchObject({ m: "2027-02", target: 10000, actual: 1000 });
    expect(g.month!.expected).toBeCloseTo(75000 * 0.5 * 0.4 - 20000 * 0.5, 0);
  });
});

describe("goal alerts", async () => {
  const { buildActions } = await import("@/lib/today");
  const base = { today: "2027-01-20", month_label: "يناير", overdue: [], ap_week: [], order: null, cash_below: null, below_cost: { lines: 0, loss: 0 },
    deals: [], samples: [], vat: null, sync_error: null, cost_coverage: 100 };
  it("asks for a goal, warns when the month is behind it, before a season the plan buys for, about products running out, and about losing lines", () => {
    expect(buildActions({ ...base, goal: { missing: true, target: 0, expected: 0, actual: 0, day: 20 } }).map(a => a.id)).toEqual(["goal:none:2027"]);
    const a = buildActions({ ...base, goal: { missing: false, target: 30000, expected: 19000, actual: 12000, day: 20 },
      season: { label: "رمضان وعيد الفطر", start: "2027-02-08", days_away: 19, total: 40000, count: 3, first: "2027-01-15" },
      short: [{ key: "p1", name: "صنف أ", run_out: "2027-01-25", days: 6 }],
      losing: { clients: 2, products: 0, loss: 3500, names: ["عميل أ", "عميل ب"] } });
    expect(a.find(x => x.id === "goal:2027-01")).toMatchObject({ level: "warn", amount: 7000 });
    expect(a.find(x => x.id === "season:2027-02-08")).toMatchObject({ level: "warn", amount: 40000 });   // its first order is due
    expect(a.find(x => x.id === "short:2027-01-20")).toMatchObject({ level: "danger", title: "صنف أ ينفد قبل أن يصل طلب جديد" });
    expect(a.find(x => x.id === "losing:2027-01")?.title).toContain("2 عملاء");
    expect(buildActions({ ...base, goal: { missing: false, target: 30000, expected: 5000, actual: 4000, day: 6 } })).toHaveLength(0);  // too early in the month
  });
});

describe("goal rounding and margin (item 4)", () => {
  const months = fiscalMonths("2027-01-01", 1), none = { ramadan: 0, adha: 0, yearend: 0 };
  const sumC = (xs: number[]) => xs.reduce((t, x) => t + Math.round(x * 100), 0);
  it("goal 1000, margin 40%, opex 100/month: sales 5500 and the months add up to the halala", () => {
    const p = splitGoal(1000, months, 0.4, 100, none);
    expect(p.sales).toBe(5500);
    expect(sumC(p.split.map(x => x.sales ?? NaN))).toBe(550000);
    expect(sumC(p.split.map(x => x.profit))).toBe(100000);
    expect(p.split.every(x => Math.abs(x.profit - 83.33) <= 0.011)).toBe(true);
    // the adjustment made to reach the totals is reported, not hidden
    expect(p.rounding).toEqual({ sales: 0.04, profit: 0.04 });
    expect(p.feasible).toBe(true);
  });
  it("reports no adjustment when none was needed", () => {
    expect(splitGoal(120000, months, 0.4, 20000, none).rounding).toEqual({ sales: 0, profit: 0 });
  });
  it("a margin of zero or below cannot give the sales needed: marked, not shown as 0 sales being enough", () => {
    for (const gm of [0, -0.1]) {
      const p = splitGoal(1000, months, gm, 100, none);
      expect(p.feasible).toBe(false);
      expect(p.sales).toBeNull();
      expect(p.split.every(x => x.sales === null)).toBe(true);
    }
  });
  it("progress does not compare against a sales target that cannot be computed", () => {
    const g = goalProgress(splitGoal(1000, months, 0, 100, none), [], "2027-02-14");
    expect(g.month!.sales_target).toBeNull();
  });
});
