import { describe, expect, it } from "vitest";
import { followUpText, salesFocus, type FocusIn } from "@/lib/sales-focus";
import type { ProfitRow } from "@/lib/profitability";
import { buildActions } from "@/lib/today";

const T = "2026-06-30";
const row = (key: string, name: string, net: number, profit: number, over: Partial<ProfitRow> = {}): ProfitRow => ({
  key, name, net, profit, margin: net ? Math.round(profit / net * 1000) / 10 : null, days: 30, cost_known: true, level: "ok", why: "",
  cogs: 0, samples: 0, deals: 0, comm: 0, promo: 0, money: 0, ...over,
});
const line = (client_id: number, date: string, key: string, net: number) => ({ inv: null, date, client_id, client: `عميل ${client_id}`, key, product_id: Number(key.slice(1)), item: key, net, cogs: net / 2 });
const base = (over: Partial<FocusIn>): FocusIn => ({ today: T, lines: [], clients: [], products: [], sales: [], payments: [], open: [], cover: {}, owners: {}, ...over });

describe("salesFocus", () => {
  it("flags a regular customer well past their usual interval", () => {
    // monthly orders until January, nothing since
    const lines = ["2025-09-10", "2025-10-10", "2025-11-10", "2025-12-10", "2026-01-10"].map(d => line(1, d, "p1", 1000));
    const f = salesFocus(base({ lines, clients: [row("c1", "عميل 1", 5000, 1200)], owners: { p1: "مندوب أ" } }));
    expect(f.customers).toHaveLength(1);
    expect(f.customers[0]).toMatchObject({ kind: "lapsed", value: 100, last_order: "2026-01-10", reps: ["مندوب أ"] });
    expect(f.customers[0].why).toContain("كل 31 يوماً");
  });

  it("does not flag a customer still inside the usual interval, nor an occasional one", () => {
    const lines = ["2026-04-01", "2026-05-01", "2026-06-01"].map(d => line(1, d, "p1", 1000)).concat([line(2, "2026-01-01", "p1", 500)]);
    const f = salesFocus(base({ lines, clients: [row("c1", "عميل 1", 3000, 600), row("c2", "عميل 2", 500, 100)] }));
    expect(f.customers.filter(c => c.kind === "lapsed")).toHaveLength(0);
  });

  it("asks to review a losing customer and names the biggest incentive", () => {
    const f = salesFocus(base({ lines: [line(3, "2026-06-01", "p1", 2000)], clients: [row("c3", "عميل 3", 2000, -300, { level: "loss", why: "حوافز الاتفاقيات أكبر مما يتركه البيع.", deals: 900, samples: 100 })] }));
    expect(f.customers[0]).toMatchObject({ kind: "review", value: 300 });
    expect(f.customers[0].why).toContain("حوافز الاتفاقيات 900");
  });

  it("tightens credit for old overdue money, with the suggested limit and the cost of the delay", () => {
    const f = salesFocus(base({
      lines: [line(4, "2026-03-01", "p1", 4000)], clients: [row("c4", "عميل 4", 4000, 800, { days: 50, money: 120 })],
      sales: [{ id: 9, date: "2026-03-01", total: 4600, refund: 0, party_id: 4 }, { id: 8, date: "2025-12-01", total: 3000, refund: 0, party_id: 4 }],
      payments: [{ date: "2026-01-20", amount: 3000, client_id: 4 }],
      open: [{ party_id: 4, party: "عميل 4", unpaid: 4600, days: 75 }],
    }));
    expect(f.customers[0]).toMatchObject({ kind: "tighten", value: 120, suggested_credit: 5000 });
    expect(f.customers[0].why).toContain("4,600 ر.س متأخرة منذ 75 يوماً");
  });

  it("pushes a high-margin fast payer buying less lately, offering the best products he doesn't buy", () => {
    // 3,000 a month for 9 months, then 1,000 a month for the last 3
    const lines: FocusIn["lines"] = [];
    for (let m = 7; m <= 15; m++) lines.push(line(5, `${m <= 12 ? 2025 : 2026}-${String(m <= 12 ? m : m - 12).padStart(2, "0")}-05`, "p1", 3000));
    for (const d of ["2026-04-05", "2026-05-05", "2026-06-05"]) lines.push(line(5, d, "p1", 1000));
    const f = salesFocus(base({
      lines, clients: [row("c5", "عميل 5", 30000, 9000, { days: 20 }), row("c6", "عميل 6", 30000, 3000)],
      products: [row("p1", "صنف 1", 30000, 9000), row("p2", "صنف 2", 10000, 4000), row("p3", "صنف 3", 10000, 500)],
      owners: { p2: "مندوب ب" },
    }));
    const c = f.customers.find(x => x.key === "c5")!;
    expect(c.kind).toBe("push");
    expect(c.offer).toEqual([{ name: "صنف 2", rep: "مندوب ب", margin: 40 }]);
    expect(c.value).toBeGreaterThan(0);
  });

  it("splits products into worth pushing and needing review", () => {
    const lines = [line(1, "2026-01-10", "p1", 3000), line(1, "2026-06-10", "p1", 3000), line(1, "2026-06-10", "p2", 1000)];
    const f = salesFocus(base({
      lines, clients: [row("c1", "عميل 1", 7000, 1000)],
      products: [row("p1", "صنف 1", 6000, 2400), row("p2", "صنف 2", 1000, -100, { level: "loss", why: "العينات أكبر مما يتركه البيع." })],
      cover: { p1: 3, p2: 2 }, owners: { p1: "مندوب أ" },
    }));
    expect(f.products.push.map(p => [p.name, p.rep])).toEqual([["صنف 1", "مندوب أ"]]);
    expect(f.products.review.map(p => p.name)).toEqual(["صنف 2"]);
    // too little stock: not pushed
    const g = salesFocus(base({ lines, clients: [row("c1", "عميل 1", 7000, 1000)], products: [row("p1", "صنف 1", 6000, 2400)], cover: { p1: 0.5 } }));
    expect(g.products.push).toHaveLength(0);
  });

  it("writes a follow-up list grouped by rep", () => {
    const lines = ["2025-09-10", "2025-10-10", "2025-11-10", "2025-12-10", "2026-01-10"].map(d => line(1, d, "p1", 1000));
    const f = salesFocus(base({ lines, clients: [row("c1", "عميل 1", 5000, 1200)], owners: { p1: "مندوب أ" } }));
    const t = followUpText(f);
    expect(t).toContain("◆ مندوب أ");
    expect(t).toContain("1. عميل 1 — انقطع عن الشراء");
  });
});

describe("today: lapsed customers", () => {
  it("adds one alert with the biggest lapsed customers", () => {
    const a = buildActions({
      today: T, month_label: "يونيو", overdue: [], ap_week: [], order: null, cash_below: null, below_cost: { lines: 0, loss: 0 }, deals: [], samples: [], vat: null,
      sync_error: null, cost_coverage: 100, goal: { missing: false, target: 0, expected: 0, actual: 0, day: 0 }, season: null, short: [],
      lapsed: [{ name: "عميل 1", monthly: 500, last_order: "2026-01-10" }, { name: "عميل 2", monthly: 300, last_order: null }],
    } as Parameters<typeof buildActions>[0]).find(x => x.id.startsWith("lapsed:"));
    expect(a).toMatchObject({ title: "2 عملاء منتظمين انقطعوا عن الشراء", amount: 800, tab: "pnl" });
    expect(a!.text).toContain("عميل 1 (500 ر.س ربحاً في الشهر، آخر طلب 2026-01-10)");
  });
});
