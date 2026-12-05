import { describe, expect, it } from "vitest";
import { alerts, drill, lastMonths, margins, productMonths, promoRoi, ratioBreakdown, ratios, reconcile, repStock, roiStatus, sampleRoi,
  type Promo, type Sample, type SaleLine, type SProduct } from "@/lib/sample-insights";

const P: SProduct[] = [{ id: 1, name: "Petitra", unit_cost: 50 }, { id: 2, name: "Hydra", unit_cost: 20 }];
const s = (o: Partial<Sample>): Sample => ({ id: "x", date: "2026-08-10", source: "visit", product_id: 1, product_name: "Petitra", qty: 2, unit_cost: 50, rep: "أحمد", client_id: 77, clinic: "النخبة", doctor: "د. سارة", purpose: "", ...o });
const l = (o: Partial<SaleLine>): SaleLine => ({ date: "2026-08-20", client_id: 77, product_id: 1, qty: 10, net: 1000, ...o });

describe("samples by product and month", () => {
  const months = lastMonths("2026-09", 3);
  it("lists the last months in order", () => expect(months).toEqual(["2026-07", "2026-08", "2026-09"]));
  it("adds units and cost per product, and their share of units sold", () => {
    const r = productMonths(P, [s({}), s({ date: "2026-08-15", qty: 3, source: "outside", client_id: null }), s({ product_id: null, product_name: "Unknown", qty: 4 })], [l({}), l({ product_id: 2 })], months);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].cells["2026-08"]).toEqual({ units: 5, cost: 250, sold: 10, pct: 50 });
    expect(r.unmapped).toEqual([{ name: "Unknown", units: 4 }]);
  });
  it("drills into one product and month", () => {
    expect(drill([s({}), s({ date: "2026-09-01" })], 1, "2026-08")).toHaveLength(1);
  });
});

describe("spend as a share of sales", () => {
  const promos: Promo[] = [{ id: 1, date: "2026-08-05", product_id: 1, amount: 150, rep: "أحمد", label: "PMS", place: "", attendees: [] }];
  it("puts promotion and sample cost against the month's sales before VAT", () => {
    const [r] = ratios(["2026-08"], [l({})], [s({})], promos);
    expect(r).toMatchObject({ sales: 1000, promo: 150, samples_cost: 100, promo_pct: 15, samples_pct: 10, total_pct: 25 });
  });
  it("breaks the month down by product and by rep", () => {
    const b = ratioBreakdown("2026-08", P, [{ name: "أحمد", product_id: 1 }], [l({})], [s({})], promos);
    expect(b.byProduct[0]).toMatchObject({ label: "Petitra", sales: 1000, total: 250, total_pct: 25 });
    expect(b.byRep[0]).toMatchObject({ label: "أحمد", sales: 1000, total: 250 });
  });
});

describe("return on spend", () => {
  const today = "2026-12-03";
  const m = margins(P, [l({ qty: 10, net: 1000 })], today);
  it("knows each product's margin at today's cost", () => { expect(m.of(1)).toBe(0.5); expect(m.of(2)).toBeNull(); });
  it("classifies the change", () => {
    expect(roiStatus(0, 0, false)).toBe("pending");
    expect([roiStatus(0, 500, true), roiStatus(100, 200, true), roiStatus(100, 105, true), roiStatus(100, 50, true), roiStatus(0, 0, true), roiStatus(100, 0, true)])
      .toEqual(["new", "up", "flat", "down", "none", "down"]);
  });
  it("sets sales in the 90 days after the first sample against the 90 days before", () => {
    const sales = [l({ date: "2026-06-01", net: 400 }), l({ date: "2026-08-20", net: 1000 }), l({ date: "2026-10-30", net: 600 }), l({ date: "2026-12-01", net: 999 })];
    const r = sampleRoi([s({ date: "2026-08-10" }), s({ date: "2026-09-10", qty: 4 })], sales, m.of, "2026-08-01", "2026-09-30", today);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ start: "2026-08-10", end: "2026-11-08", units: 6, cost: 300, before: 400, after: 1600, status: "up", gain: 600, roi: 100 });
    expect(r.measured).toMatchObject({ count: 1, cost: 300, gain: 600, roi: 100 });
  });
  it("waits until 90 days have passed, and counts samples it cannot link", () => {
    const r = sampleRoi([s({ date: "2026-11-01" }), s({ date: "2026-11-02", client_id: null })], [], m.of, "2026-11-01", "2026-11-30", today);
    expect(r.rows[0].status).toBe("pending");
    expect(r.rows[0].roi).toBeNull();
    expect(r.unlinked).toEqual({ rows: 1, units: 2, cost: 100 });
  });
  it("measures a promotional activity through its attendees' customers", () => {
    const promo: Promo = { id: 9, date: "2026-08-10", product_id: 1, amount: 200, rep: "أحمد", label: "دعوة غداء", place: "", attendees: [{ name: "د. سارة", clinic: "النخبة", client_id: 77 }, { name: "د. خالد", clinic: "", client_id: null }] };
    const r = promoRoi([promo, { ...promo, id: 10, attendees: [] }], [l({ date: "2026-08-20", net: 1000 })], m.of, "2026-08-01", "2026-08-31", today);
    expect(r.rows.find(x => x.id === 9)).toMatchObject({ customers: 1, before: 0, after: 1000, status: "new", gain: 500, roi: 150 });
    expect(r.unlinked).toEqual({ rows: 1, cost: 200 });
  });
});

describe("rep stock, alerts and the books", () => {
  // «العهدة» in «الميدان»: 5 handed, 4 used in visits → 1 in hand; 3 more given outside visits here since the period began
  const held = [{ rep: "أحمد", product_id: 1, handed: 5, used: 4, balance: 1, since: "2026-08-01" }];
  const stock = repStock(held, [s({ date: "2026-07-01", qty: 50, source: "outside" }), s({ qty: 4 }), s({ qty: 3, source: "outside" })], P);
  it("takes the custody balance from «الميدان» and subtracts what was given outside visits since the period began", () => {
    expect(stock).toEqual([expect.objectContaining({ rep: "أحمد", product: "Petitra", issued: 5, visits: 4, outside: 3, balance: -2, since: "2026-08-01" })]);
  });
  it("raises the expected alerts", () => {
    const samples = [s({ date: "2026-08-10", qty: 6 }), s({ date: "2026-07-10" })];
    const a = alerts("2026-08", { products: P, sales: [l({ date: "2026-07-05", qty: 100, client_id: 5 }), l({ date: "2026-08-05", net: 100, client_id: 5 })], samples,
      promos: [{ id: 1, date: "2026-08-05", product_id: 1, amount: 50, rep: "أحمد", label: "PMS", place: "", attendees: [] }], stock, sample_pct: 3, promo_pct: 5, unmapped: [{ name: "X", units: 2 }] });
    expect(a.map(x => x.level)).toEqual(["danger", "danger", "warn", "warn", "info"]);
    expect(a.some(x => x.title.includes("عينات دون طلبات"))).toBe(true);
  });
  it("ties the app's figures to the expense accounts in the books", () => {
    const r = reconcile(["2026-08"], [{ id: 1, code: "514", name: "مصاريف عينات" }, { id: 2, code: "5207", name: "دعاية وإعلان" }, { id: 3, code: "1203", name: "عينات بالمخزن" }],
      [{ month: "2026-08", account_id: 1, amount: 120 }, { month: "2026-08", account_id: 2, amount: 150 }, { month: "2026-08", account_id: 3, amount: 999 }],
      [s({})], [{ id: 1, date: "2026-08-05", product_id: 1, amount: 150, rep: "", label: "", place: "", attendees: [] }]);
    expect(r.rows[0]).toEqual({ month: "2026-08", books_samples: 120, app_samples: 100, diff_samples: 20, books_promo: 150, app_promo: 150, diff_promo: 0 });
    expect(r.accounts).toHaveLength(2);
  });
});
