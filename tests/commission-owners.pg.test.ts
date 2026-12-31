// Commissions when a product changes hands, against a real (test) PostgreSQL with synthetic reps. Skipped without TEST_PG_ADMIN_URL.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDb, hasPg } from "./helpers/pg";
import type { Input } from "@/lib/finance";

describe.skipIf(!hasPg)("commissions when a product changes hands (PostgreSQL)", () => {
  let C: typeof import("@/lib/commission-data"), q: typeof import("@/lib/db").query;
  const inp = { today: "2031-04-20", sales: [{ id: 1, total: 115000, refund: 0 }] } as unknown as Input;
  const sale = (date: string, net = 100000) => ({ inv: 1, date, key: "p77", net }) as never;
  const rows = async (month: string, owner: string, lines: never[]) =>
    Object.fromEntries((await C.computeCommissions(inp, [month], { lines, range: { from: "2031-01-01", to: "2031-04-30" }, owners: { p77: owner } })).periods[0].rows.map(r => [r.rep, [r.target, r.sales, r.commission]]));

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDb("commowners");
    C = await import("@/lib/commission-data"); q = (await import("@/lib/db")).query;
    await C.saveCommSettings({ tiers: [{ from: 80, rate: 5 }], reps: {}, basis: "invoiced", period: "month" });
    await q("INSERT INTO sample_product_map(crm_product_id, product_id) VALUES('c1', 77)");
    // A sold it to the end of February, B in March, the company line from April; no target was set for February
    await q(`INSERT INTO field_targets(month, crm_product_id, product_name, rep_name, target) VALUES
      ('2031-01','c1','منتج','أ',100000), ('2031-03','c1','منتج','ب',100000), ('2031-04','c1','منتج','eliteSkin',100000)`);
  }, 120_000);
  afterAll(async () => { await (await import("@/lib/db")).pool.end().catch(() => {}); });

  it("a closed month stays with the rep who owned the product in it", async () => {
    expect(await rows("2031-01", "ب", [sale("2031-01-10")])).toEqual({ أ: [100000, 100000, 5000] });
    expect(await rows("2031-03", "eliteSkin", [sale("2031-03-10")])).toEqual({ ب: [100000, 100000, 5000] });
  });
  it("a past month without a target follows the last known owner, not today's", async () => {
    expect(await rows("2031-02", "eliteSkin", [sale("2031-02-10")])).toEqual({ أ: [0, 100000, 0] });
  });
  it("the company line keeps its sales and earns no commission", async () => {
    expect(await rows("2031-04", "eliteSkin", [sale("2031-04-10")])).toEqual({ eliteSkin: [100000, 100000, 0] });
  });
  it("the real-profit rate of a moved product is what was paid on it, whoever owns it now", async () => {
    const lines = [sale("2031-01-10"), sale("2031-04-10", 300000)];
    const r = await C.commissionRates(inp, "2031-01-01", "2031-04-20", { lines, range: { from: "2031-01-01", to: "2031-04-30" }, owners: { p77: "eliteSkin" } });
    expect(r.p77).toBe(1.25); // 5% on 100,000 and nothing on 300,000
  });
});
