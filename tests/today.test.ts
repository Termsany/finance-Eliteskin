import { describe, expect, it } from "vitest";
import { briefingText, buildActions, cashVerdict, collectionMeter, health, hideAction, visibleActions, type ActionsIn } from "@/lib/today";

const base: ActionsIn = { today: "2026-12-04", month_label: "ديسمبر 2026", overdue: [], ap_week: [], order: null, cash_below: null,
  below_cost: { lines: 0, loss: 0 }, deals: [], samples: [], vat: null, sync_error: null, cost_coverage: 100 };

describe("today's list", () => {
  it("is empty when nothing needs the owner", () => expect(buildActions(base)).toEqual([]));

  it("ranks by seriousness, then by the money at stake", () => {
    const a = buildActions({ ...base,
      overdue: [{ key: "أ", party: "عيادة أ", overdue: 4000, oldest: 20 }, { key: "ب", party: "عيادة ب", overdue: 9000, oldest: 75 }],
      ap_week: [{ party: "مورد", unpaid: 30000, late: false }],
      order: { total: 52000, count: 7, cash_ok: false, pay_month: "يناير 2027" },
      below_cost: { lines: 2, loss: 300 },
      vat: { amount: 6000, label: "يناير 2027", this_month: false } });
    expect(a.map(x => x.id)).toEqual(["ar:ب", "below-cost", "order:ديسمبر 2026", "ap:week", "ar:أ", "vat:يناير 2027"]);
    expect(a[2]).toMatchObject({ tab: "products", amount: 52000 });
    expect(a[2].text).toContain("يُنزل الرصيد المتوقع في يناير 2027");
    expect(a[3]).toMatchObject({ party: "مورد", kind: "supplier" });
  });

  it("names the two biggest late customers and groups the rest in one line", () => {
    const a = buildActions({ ...base, overdue: [1, 2, 3, 4].map(i => ({ key: `${i}`, party: `ع${i}`, overdue: i * 1000, oldest: 10 })) });
    expect(a.map(x => x.id)).toEqual(["ar:4", "ar:3", "ar:rest"]);
    expect(a[2]).toMatchObject({ amount: 3000, title: "2 عملاء آخرون متأخرون بمبلغ 3,000 ر.س" });
    // three late customers are all named, never "1 more"
    expect(buildActions({ ...base, overdue: [1, 2, 3].map(i => ({ key: `${i}`, party: `ع${i}`, overdue: i * 1000, oldest: 10 })) }).map(x => x.id)).toEqual(["ar:3", "ar:2", "ar:1"]);
  });

  it("warns of the month the balance drops under the safe floor, a late agreement, samples and a failed sync", () => {
    const a = buildActions({ ...base, cash_below: { label: "فبراير 2027", balance: 20000, floor: 60000, months_away: 2 },
      deals: [{ id: 5, title: "عيادة النخبة", progress: 62, at_stake: 15000 }], samples: [{ level: "warn", title: "عينات صنف تجاوزت النسبة المعتمدة" }, { level: "info", title: "غير مربوط" }],
      sync_error: "timeout", cost_coverage: 80 });
    expect(a.map(x => x.id)).toEqual(["sync", "cash:فبراير 2027", "deal:5", "samples", "coverage"]);
    expect(a[1]).toMatchObject({ level: "warn", amount: 40000, tab: "cash" });
    expect(a[3].title).toBe("عينات صنف تجاوزت النسبة المعتمدة");
  });

  it("says how many documents the last sync could not read; a failed sync says so instead", () => {
    const a = buildActions({ ...base, sync_skipped: 2 });
    expect(a.map(x => x.id)).toEqual(["sync-skipped"]); expect(a[0]).toMatchObject({ level: "warn" }); expect(a[0].title).toMatch(/2 مستند/);
    expect(buildActions({ ...base, sync_skipped: 0 })).toEqual([]);
    expect(buildActions({ ...base, sync_error: "timeout", sync_skipped: 2 }).map(x => x.id)).toEqual(["sync"]);
  });

  it("puts an action aside until tomorrow or for a week, and shows at most six", () => {
    const all = buildActions({ ...base, overdue: [{ key: "أ", party: "أ", overdue: 500, oldest: 5 }], below_cost: { lines: 1, loss: 50 } });
    let h = hideAction({ old: "2026-12-01" }, "below-cost", "snooze", "2026-12-04");
    expect(h).toEqual({ "below-cost": "2026-12-05" });                                  // expired entries are dropped
    expect(visibleActions(all, h, "2026-12-04")).toMatchObject({ list: [{ id: "ar:أ" }], hidden: 1 });
    expect(visibleActions(all, h, "2026-12-05").list).toHaveLength(2);                  // back the next day
    h = hideAction(h, "ar:أ", "done", "2026-12-04");
    expect(h["ar:أ"]).toBe("2026-12-11");
    expect(hideAction(h, "ar:أ", "restore", "2026-12-04")).toEqual({ "below-cost": "2026-12-05" });
    const many = Array.from({ length: 9 }, (_, i) => ({ ...all[0], id: `x${i}` }));
    expect(visibleActions(many, {}, "2026-12-04")).toMatchObject({ more: 3, hidden: 0 });
  });
});

describe("the summary's figures", () => {
  it("words the cash forecast under today's balance", () => {
    expect(cashVerdict({ balance: null, below: null, last_label: "يونيو 2027", lowest: null }).ok).toBeNull();
    expect(cashVerdict({ balance: 90000, below: { label: "فبراير 2027", this_month: false }, last_label: "يونيو 2027", lowest: null })).toEqual({ ok: false, text: "ينزل عن الحد الآمن في فبراير 2027" });
    expect(cashVerdict({ balance: 90000, below: null, last_label: "يونيو 2027", lowest: { label: "مارس 2027", balance: 71000 } }).text).toBe("آمن حتى يونيو 2027 · أدناه 71,000 في مارس 2027");
  });
  it("sums the company up from the last closed months against break-even", () => {
    const months = [{ m: "2026-09", sales: 100000, net: -30000 }, { m: "2026-10", sales: 110000, net: -20000 }, { m: "2026-11", sales: 120000, net: -10000 }, { m: "2026-12", sales: 5000, net: -40000 }];
    const h = health(months, "2026-12-04", 180000)!;
    expect(h).toMatchObject({ ok: false, avg_net: -20000, avg_sales: 110000 });
    expect(h.text).toContain("تخسر 20,000 ر.س شهرياً");
    expect(health([{ m: "2026-11", sales: 200000, net: 25000 }], "2026-12-04", 180000)!.text).toContain("فوق نقطة التعادل");
    expect(health([], "2026-12-04", null)).toBeNull();
  });
  it("measures collection against everything that should come in this month", () => {
    expect(collectionMeter({ done: 30000, required: 70000, overdue: 40000, yesterday: 5000, due_today: 2000 })).toMatchObject({ target: 100000, pct: 30 });
    expect(collectionMeter({ done: 0, required: 0, overdue: 0, yesterday: 0, due_today: 0 }).pct).toBeNull();
  });
  it("writes the morning report from the same figures and list", () => {
    const actions = buildActions({ ...base, below_cost: { lines: 1, loss: 50 } });
    const b = briefingText({ today: "2026-12-04", cash: { total: 120000, verdict: "آمن حتى يونيو 2027" }, ar: { total: 88000, overdue: 53000, overdue_parties: 6 },
      ap: { total: 40000, week: 12000 }, collect: { yesterday: 5000, due_today: 2000, done: 30000 }, month: { sales: 50000, net: -8000, sales_target: 200000 }, actions });
    expect(b.title).toBe("ملخص 2026-12-04");
    expect(b.text).toContain("الرصيد اليوم: 120,000 ر.س (آمن حتى يونيو 2027)");
    expect(b.text).toContain("متأخر 53,000 ر.س لدى 6 عميل");
    expect(b.text).toContain("(25% من الهدف)");
    expect(b.text).toContain("- 1 سطر بيع بأقل من التكلفة هذا الشهر");
    expect(briefingText({ today: "2026-12-04", cash: { total: null, verdict: "" }, ar: { total: 0, overdue: 0, overdue_parties: 0 }, ap: { total: 0, week: 0 },
      collect: { yesterday: 0, due_today: 0, done: 0 }, month: { sales: 0, net: 0, sales_target: null }, actions: [] }).text).toContain("لا توجد أمور عاجلة");
  });
});
