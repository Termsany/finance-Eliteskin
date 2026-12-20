import { describe, expect, it, vi } from "vitest";
import { bankClosing, budgetBody, budgetCell, forecastSales, goalBody, goalPreviewTotal, optionalMoney, supplierConfirmBody, type Built } from "@/lib/input-payloads";

/** What a page does on save: build, then send only when the body is ready. */
async function pageSave<T>(built: Built<T>, send: (b: T) => Promise<unknown>) { if (!built.ok) return built.error; await send(built.body); return null; }

describe("a page sends nothing when the typed amount can't be read", () => {
  it.each(["abc", "1,5", "12,34", "1.2.3", "", "  "])("supplier balance %j", async v => {
    const send = vi.fn(async () => ({}));
    const err = await pageSave(supplierConfirmBody("مورد", v, "2026-06-01"), send);
    expect(err).toMatch(/[\u0600-\u06FF]/);
    expect(send).not.toHaveBeenCalled();
  });
  it("supplier balance in Arabic-Indic digits is read, never as NaN", () => {
    const b = supplierConfirmBody("مورد", "١٢٣٫٤٥", "2026-06-01");
    expect(b).toEqual({ ok: true, body: { name: "مورد", balance: 123.45, date: "2026-06-01" } });
    expect(JSON.stringify(b.ok && b.body)).not.toContain("null");
  });
  it("supplier confirmation refuses an impossible date", () => expect(supplierConfirmBody("م", "10", "2026-02-30").ok).toBe(false));

  it("goal: bad total or season percent sends nothing; good ones become fractions", async () => {
    const lift = [{ season: "ramadan", label: "رمضان", value: "30", learned: false }, { season: "adha", label: "الأضحى", value: "x", learned: true }];
    const send = vi.fn(async () => ({}));
    expect(await pageSave(goalBody("2026-01", "1,5", lift), send)).toBeTruthy();
    expect(await pageSave(goalBody("2026-01", "1000", [{ ...lift[0], value: "abc" }]), send)).toBeTruthy();
    expect(await pageSave(goalBody("2026-01", "1000", [{ ...lift[0], value: "" }]), send)).toBeTruthy();
    expect(await pageSave(goalBody("2026-01", "1000", [{ ...lift[0], value: "250" }]), send)).toContain("200");
    expect(send).not.toHaveBeenCalled();
    expect(goalBody("2026-01", "١٬٠٠٠", lift)).toEqual({ ok: true, body: { from: "2026-01", total: 1000, lift: { ramadan: 0.3 } } });
    expect(goalPreviewTotal("abc")).toBeNull();
    expect(goalPreviewTotal("0")).toBe(0);
  });

  it("budget: a bad cell names its month and heading; blanks clear; all months are sent", () => {
    const months = ["2026-01", "2026-02", "2026-03"];
    const lab = (k: string) => (k === "rent" ? "الإيجار" : k), mn = (m: string) => `شهر ${m.slice(5)}`;
    const bad = budgetBody(months, { "2026-01": { rent: "500" }, "2026-02": { rent: "5,00" }, "2026-03": {} }, lab, mn);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error).toContain("الإيجار في شهر 02");
    const good = budgetBody(months, { "2026-01": { rent: "١٬٥٠٠" }, "2026-02": { rent: "" }, "2026-03": { rent: "0" } }, lab, mn);
    expect(good).toEqual({ ok: true, body: { "2026-01": { rent: 1500 }, "2026-02": {}, "2026-03": {} } });
    expect(budgetCell("x")).toBe(0);
    expect(budgetCell("1,200")).toBe(1200);
  });

  it("bank closing balance: blank is none, bad text is an error, negative grouped is read", () => {
    expect(bankClosing("")).toEqual({ ok: true, body: null });
    expect(bankClosing("abc").ok).toBe(false);
    expect(bankClosing("1,5").ok).toBe(false);
    expect(bankClosing("-1,250.50")).toEqual({ ok: true, body: -1250.5 });
  });

  it("forecast: blank sales take the average, bad text stops the save, bank balance may be negative", () => {
    const mn = (m: string) => m;
    expect(forecastSales(["2026-07", "2026-08"], { "2026-07": "" , "2026-08": "٢٬٠٠٠" }, 900, mn)).toEqual({ ok: true, body: { "2026-07": 900, "2026-08": 2000 } });
    expect(forecastSales(["2026-07"], { "2026-07": "abc" }, 900, mn).ok).toBe(false);
    expect(optionalMoney("", "الحد الآمن")).toEqual({ ok: true, body: null });
    expect(optionalMoney("-5", "الحد الآمن").ok).toBe(false);
    expect(optionalMoney("-5", "رصيد البنك", true)).toEqual({ ok: true, body: -5 });
  });
});
