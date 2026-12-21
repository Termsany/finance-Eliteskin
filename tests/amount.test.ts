import { describe, expect, it } from "vitest";
import { parseAmount, normalizeDigits } from "@/lib/amount";

const ok = (raw: unknown, rule = {}) => { const r = parseAmount(raw, rule); if (!r.ok) throw new Error(`expected ok for ${String(raw)}: ${r.error}`); return r.value; };
const bad = (raw: unknown, rule = {}) => { const r = parseAmount(raw, rule); expect(r.ok, `expected error for ${JSON.stringify(raw)}`).toBe(false); return r.ok ? "" : r.error; };

describe("normalizeDigits", () => {
  it("turns Arabic-Indic and Persian digits and separators into ASCII", () => {
    expect(normalizeDigits("١٬٢٣٤٫٥٦")).toBe("1,234.56");
    expect(normalizeDigits("۱۲۳")).toBe("123");
  });
});

describe("parseAmount", () => {
  it("reads plain, grouped and Arabic-Indic amounts", () => {
    expect(ok("1234.56")).toBe(1234.56);
    expect(ok("1,234.56")).toBe(1234.56);
    expect(ok("1,234,567")).toBe(1234567);
    expect(ok("١٬٢٣٤٫٥٦")).toBe(1234.56);
    expect(ok("١٢٣٫٤٥")).toBe(123.45);
    expect(ok("  250 ")).toBe(250);
    expect(ok(99.5)).toBe(99.5);
  });

  it("rejects ambiguous or malformed separators instead of guessing", () => {
    for (const s of ["1,5", "12,34", "1.2.3", "1,23,456", "1234,56", "1.234,56", ",5", "1,", "1.", "1 234", "12a", "abc", "--5", "1e3", "0x10", "Infinity", "NaN"])
      expect(bad(s)).toMatch(/[\u0600-\u06FF]/);   // an Arabic message
  });

  it("rejects blank unless the field allows it (null then means: no value)", () => {
    expect(bad("")).toContain("أدخل");
    expect(bad("   ")).toContain("أدخل");
    expect(bad(null)).toContain("أدخل");
    expect(bad(undefined)).toContain("أدخل");
    expect(ok("", { allowBlank: true })).toBeNull();
    expect(ok(null, { allowBlank: true })).toBeNull();
  });

  it("distinguishes an allowed zero from an error", () => {
    expect(ok("0")).toBe(0);
    expect(ok("0.00")).toBe(0);
    expect(bad("0", { allowZero: false })).toContain("صفر");
  });

  it("checks precision per field", () => {
    expect(bad("1.234")).toContain("خانت");
    expect(ok("1.5", { decimals: 1 })).toBe(1.5);
    expect(bad("1.55", { decimals: 1 })).toContain("خانة");
    expect(bad("1.5", { decimals: 0 })).toContain("عدداً صحيحاً");
    expect(bad(1.234)).toContain("خانت");
  });

  it("checks sign and bounds per field", () => {
    expect(bad("-5")).toContain("سالب");
    expect(ok("-5", { allowNegative: true })).toBe(-5);
    expect(ok("−1,250.50", { allowNegative: true })).toBe(-1250.5);   // U+2212 minus
    expect(ok("+7")).toBe(7);
    expect(bad("101", { max: 100 })).toContain("100");
    expect(bad("-60", { allowNegative: true, min: -50 })).toContain("-50");
    expect(bad("1e400")).toBeTruthy();
    expect(bad(Number.NaN)).toBeTruthy();
    expect(bad(Number.POSITIVE_INFINITY)).toBeTruthy();
    expect(bad("99999999999999")).toBeTruthy();   // past the default ceiling
  });

  it("names the field in its message", () => {
    expect(bad("abc", { label: "الرصيد" })).toContain("الرصيد");
  });

  it("refuses values that are not text or numbers", () => {
    expect(bad({})).toBeTruthy();
    expect(bad([1])).toBeTruthy();
    expect(bad(true)).toBeTruthy();
  });
});
