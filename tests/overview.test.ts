import { describe, expect, it } from "vitest";
import { activeCustomers, cards, headline, productGrowth, recordStart, repsOnTarget, targetSales, yearBefore, type CardId, type OverviewIn } from "@/lib/overview";
import { checkCoverage, samplesReturn } from "@/lib/overview-data";

const T = "2026-12-18";
const line = (date: string, key: string, net: number, client_id: number | null = 1) => ({ date, key, net, client_id, client: `عميل ${client_id}` });
const target = (key: string | null, name: string, rep: string | null, t: number, month = "2026-12") => ({ month, key, name, rep, target: t });
const base = (over: Partial<OverviewIn> = {}): OverviewIn => ({
  today: T, lines: [], names: {}, start: "2024-01-01", sales: { actual: 0, target: 31000, expected: 18000, day: 18, days: 31 },
  last_year: { sales: 0, margin: null, cost_coverage: 100 }, margin: null, cost_coverage: 100, months: [], budget: null, lapsed: null,
  targets: [], targets_ok: true, coverage: null, samples: null, ...over,
});
const card = (x: OverviewIn, id: CardId) => cards(x).find(c => c.id === id)!;

describe("the dates compared", () => {
  it("takes the same day a year earlier, and the 28th for 29 February", () => {
    expect(yearBefore("2026-12-18")).toBe("2025-12-18");
    expect(yearBefore("2028-02-29")).toBe("2027-02-28");
  });
  it("starts the record at the first sale, or at the books' start when later", () => {
    expect(recordStart(["2026-03-02", "2026-01-05"], null)).toBe("2026-01-05");
    expect(recordStart(["2026-01-05"], "2026-02-01")).toBe("2026-02-01");
    expect(recordStart([], "2026-02-01")).toBeNull();
  });
});

describe("the headline", () => {
  const targets = [target("p1", "المنتج أ", "مندوب 1", 15500), target("p2", "المنتج ب", "مندوب 2", 15500)];
  const lines = [line("2026-12-05", "p1", 14000), line("2026-12-06", "p2", 6000), line("2026-11-30", "p2", 9999)];
  it("says how far ahead, what drives it and what needs support", () => {
    const h = headline(base({ sales: { actual: 20000, target: 31000, expected: 18000, day: 18, days: 31 }, targets, lines }));
    expect(h).toMatchObject({ title: "متقدمون عن هدف المبيعات بـ 2,000 ر.س", tone: "good", pct: 65, note: null });
    expect(h.push).toBe("المنتج أ، بزيادة 5,000 ر.س عن هدفه حتى اليوم");
    expect(h.support).toBe("المنتج ب، عند 67% من هدفه حتى اليوم");
  });
  it("says how far behind", () => expect(headline(base({ sales: { actual: 15000, target: 31000, expected: 18000, day: 18, days: 31 } })).title).toBe("متأخرون عن هدف المبيعات بـ 3,000 ر.س"));
  it("gives the sales alone when there is no target", () => {
    expect(headline(base({ sales: { actual: 15000, target: null, expected: null, day: 18, days: 31 } }))).toMatchObject({ title: "مبيعات الشهر حتى اليوم 15,000 ر.س", pct: null, tone: "plain" });
  });
  it("says when the two apps' targets differ, when there are none, and when they are an old copy", () => {
    expect(headline(base({ targets: [target("p1", "أ", null, 20000)] })).note).toBe("مجموع أهداف المنتجات في «الميدان» 20,000 ر.س، وهدف الشهر هنا 31,000 ر.س");
    expect(headline(base()).note).toContain("لا توجد أهداف منتجات");
    expect(headline(base({ targets, targets_ok: false })).note).toContain("آخر نسخة محفوظة");
  });
  it("names no product whose sales are unknown", () => {
    const h = headline(base({ targets: [target(null, "بلا ربط", "مندوب 1", 31000)] }));
    expect([h.push, h.support]).toEqual([null, null]);
  });
});

describe("last year's comparison", () => {
  it("compares over the same days when the record reaches back to them", () => {
    expect(card(base({ sales: { actual: 11500, target: null, expected: null, day: 18, days: 31 }, last_year: { sales: 10000, margin: 60, cost_coverage: 100 }, margin: 58.5 }), "sales").chip).toEqual({ text: "▲ 15%", tone: "good" });
    expect(card(base({ last_year: { sales: 10000, margin: 60, cost_coverage: 100 }, margin: 58.5 }), "margin").chip).toEqual({ text: "▼ 1.5 نقطة", tone: "bad" });
  });
  it("makes none when the record starts inside last year's month", () => {
    const x = base({ start: "2025-12-02", last_year: { sales: 100, margin: 60, cost_coverage: 100 }, margin: 58 });
    for (const id of ["sales", "margin"] as const) expect(card(x, id)).toMatchObject({ chip: null, sub: "لا توجد بيانات للمقارنة بالعام الماضي" });
  });
  it("does not compare a margin whose costs are mostly unknown", () => {
    const c = card(base({ last_year: { sales: 100, margin: 60, cost_coverage: 100 }, margin: 90, cost_coverage: 40 }), "margin");
    expect(c.chip).toBeNull(); expect(c.sub).toContain("40%");
  });
});

describe("expenses", () => {
  const of = (budget: number, actual: number, expected: number) => card(base({ budget: { budget, actual, expected } }), "expenses");
  it("reads within, faster than usual and over the budget", () => {
    expect(of(1000, 500, 600)).toMatchObject({ value: "50%", chip: { text: "ضمن الموازنة", tone: "good" }, sub: "المتوقع حتى اليوم 60%" });
    expect(of(1000, 900, 600).chip!.tone).toBe("warn");
    expect(of(1000, 1200, 600).chip!.tone).toBe("bad");
  });
  it("shows no share without a budget", () => { expect(of(0, 500, 0).value).toBeNull(); expect(card(base(), "expenses").sub).toBe("لا توجد موازنة لهذا الشهر"); });
});

describe("customers and products", () => {
  it("counts a customer once, and not one who returned everything", () => {
    expect(activeCustomers([line(T, "p1", 10, 1), line(T, "p2", 10, 1), line(T, "p1", 10, 2), line(T, "p1", -10, 2), line("2026-09-19", "p1", 5, 3), line("2026-09-20", "p1", 5, 4)], T)).toBe(2);
  });
  it("sets each product against the same 90 days of last year", () => {
    const lines = [line("2026-12-01", "p1", 300), line("2025-12-01", "p1", 200), line("2025-12-01", "p2", 500), line("2026-12-01", "p2", 100), line("2026-12-01", "p3", 50), line("2025-12-19", "p1", 9999)];
    const g = productGrowth(lines, { p2: "المنتج ب" }, T, "2024-01-01")!;
    expect(g).toMatchObject({ growing: 2, all: 3 }); expect(g.worst!.name).toBe("المنتج ب");
    expect(productGrowth(lines, {}, T, "2025-10-01")).toBeNull();
  });
});

describe("reps on target", () => {
  it("prorates the target, and shares one Daftra product's sales between two targets", () => {
    const t = [target("p1", "أ1", "س", 1000), target("p1", "أ2", "ص", 3000), target(null, "ب", "ع", 500)];
    const rows = targetSales(t, [line("2026-12-10", "p1", 2000)], "2026-12", T);
    expect(rows.map(r => r.sales)).toEqual([500, 1500, null]);
    expect(repsOnTarget(rows, 0.5)).toMatchObject({ on: 2, all: 2, unknown: 1, nearest: null });
    expect(repsOnTarget(rows, 0.6)).toMatchObject({ on: 0, all: 2 });
  });
  it("does not count the company's own line as a rep", () => {
    const rows = targetSales([target("p1", "أ", "س", 1000), target("p2", "ب", "eliteSkin", 1000)], [line("2026-12-10", "p1", 1000)], "2026-12", T);
    expect(repsOnTarget(rows, 1)).toMatchObject({ on: 1, all: 1, unknown: 0, nearest: null });
  });
  it("never shows 100% for a rep who is still short", () => {
    const c = card(base({ targets: [target("p1", "أ", "س", 31000)], lines: [line("2026-12-10", "p1", 17990)] }), "reps");
    expect(c).toMatchObject({ value: "0", unit: "من 1" }); expect(c.sub).toContain("عند 99%");
  });
  it("says so when there are no targets", () => expect(card(base(), "reps").value).toBeNull());
});

describe("figures from «الميدان»", () => {
  const cov = { current: { pct: 76, classes: [{ cls: "A", pct: 88 }] }, previous: { pct: 72 }, closed: [{ month: "2026-11", pct: 90 }, { month: "2026-10", pct: null }] };
  it("shows coverage with class A and the change", () => expect(card(base({ coverage: cov }), "coverage")).toMatchObject({ value: "76%", chip: { text: "▲ 4 نقاط", tone: "good" }, trend: [90] }));
  it("says the figures are not available when it did not answer", () => {
    for (const id of ["coverage", "samples"] as const) expect(card(base(), id)).toMatchObject({ value: null, chip: null, sub: "غير متاحة الآن" });
  });
  it("refuses an answer of another shape", () => {
    expect(checkCoverage(cov)).toEqual(cov);
    for (const bad of [null, {}, "x", { ...cov, closed: null }, { ...cov, previous: { pct: "72" } }, { ...cov, current: { pct: 760, classes: [] } }]) expect(checkCoverage(bad)).toBeNull();
  });
  it("counts only spending whose 90 days are over and whose margin is known", () => {
    const s = [{ cost: 100, gain: 250, status: "up" }, { cost: 70, gain: 5, status: "pending" }, { cost: 30, gain: null, status: "up" }], p = [{ amount: 100, gain: -50, status: "down" }, { amount: 40, gain: null, status: null }];
    const r = samplesReturn({ sample_roi: { rows: s }, promo_roi: { rows: p } } as unknown as Parameters<typeof samplesReturn>[0]);
    expect(r).toEqual({ spend: 200, gain: 200 });
    expect(card(base({ samples: r }), "samples")).toMatchObject({ value: "1.0", chip: { tone: "good" } });
    expect(card(base({ samples: { spend: 0, gain: 0 } }), "samples").value).toBeNull();
  });
});

it("holds on an empty record: eight cards and no NaN", () => {
  const all = JSON.stringify([headline(base({ start: null })), cards(base({ start: null }))]);
  expect(cards(base({ start: null }))).toHaveLength(8);
  expect(all).not.toMatch(/NaN|Infinity|undefined/);
});
