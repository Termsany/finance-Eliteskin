import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { computeFinance, creditsToRiyals, toRiyals, type Credit, type Doc, type Input } from "@/lib/finance";

const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-09-10", due_days: 30, party_id: 7, party: "مورد", city: "", branch: "", payment_status: 2, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const credit = (o: Partial<Credit>): Credit => ({ id: 50, date: "2026-09-20", party_id: 7, party: "مورد", orig_id: 1, net: 0, tax: 0, total: 0, lines: [], ...o });
const base = (o: Partial<Input> = {}): Input => ({ sales: [], purchases: [], products: [], payments: [], entries: [], accounts: [], overrides: {}, fixed: [],
  settings: { target_gross_margin: 40, target_net_margin: 10 }, today: "2026-10-31", ...o });
const line = (net: number, tax = 0, qty = 1) => ({ product_id: 9, item: "صنف", quantity: qty, net, tax });

describe("foreign purchases and their returns (item 5)", () => {
  // a USD purchase worth 400 riyals after conversion, and a linked credit note of 100 riyals without VAT
  const pur = toRiyals([doc({ id: 1, currency: "USD", fx: 3.75, net: 400 / 3.75, total: 400 / 3.75, refund: 100 / 3.75, lines: [line(400 / 3.75, 0, 4)] })]);
  const plain = toRiyals([doc({ id: 1, currency: "USD", fx: 3.75, net: 400 / 3.75, total: 400 / 3.75, lines: [line(400 / 3.75, 0, 4)] })]);
  const cn = credit({ net: 100, total: 100, lines: [line(100, 0, 1)] });
  it("a return mirrors its invoice's classification: imports net 300, zero-rated purchases 0", () => {
    const f = computeFinance(base({ purchases: pur, credits: { sale: [], purchase: [cn] } }), "2026-09-01", "2026-09-30");
    expect(f.vat_return.imports).toBe(300);
    expect(f.vat_return.purchases_zero).toBe(0);
  });
  it("converts a foreign credit note once, from its own currency (no double conversion of riyals)", () => {
    const [usd] = creditsToRiyals([credit({ currency: "USD", fx: 3.75, net: 40, total: 40, lines: [line(40)] })], pur, {});
    expect(usd).toMatchObject({ net: 150, total: 150, fx: 3.75 }); expect(usd.lines[0].net).toBe(150);
    const [sar] = creditsToRiyals([credit({ currency: "SAR", net: 100, total: 100, lines: [line(100)] })], pur, {});
    expect(sar).toMatchObject({ net: 100, total: 100 }); expect(sar.currency).toBeUndefined();
    // no rate on the note: the invoice's rate for the same currency
    expect(creditsToRiyals([credit({ currency: "USD", net: 40, total: 40 })], pur, {})[0]).toMatchObject({ net: 150, fx: 3.75 });
  });
  it("a credit note of unknown unit against a foreign invoice, or a currency without a rate, needs review and stays out of riyal totals", () => {
    const [legacy] = creditsToRiyals([credit({ net: 100, total: 100, lines: [line(100)] })], pur, {});
    expect(legacy.fx).toBeNull(); expect(legacy.currency).toBe("USD");
    const [eur] = creditsToRiyals([credit({ currency: "EUR", net: 100, total: 100, orig_id: null })], pur, {});
    expect(eur.fx).toBeNull();
    const f = computeFinance(base({ purchases: pur, credits: { sale: [], purchase: [{ ...legacy }] } }), "2026-09-01", "2026-09-30");
    expect(f.kpi.purchases).toBe(300);                  // the invoice's own (converted) refund share, not a note of unknown unit
    expect(f.vat_return.review.returns_unconverted).toMatchObject({ n: 1 });
  });
  it("a document in a currency with no rate is not added to the riyal totals; it is listed for review", () => {
    const eur = toRiyals([doc({ id: 2, currency: "EUR", net: 1000, total: 1000, lines: [line(1000)] })], {});
    const f = computeFinance(base({ purchases: [...plain, ...eur] }), "2026-09-01", "2026-09-30");
    expect(f.kpi.purchases).toBe(400);
    expect(f.vat_return.imports).toBe(400);
    expect(f.fx.excluded).toEqual([{ currency: "EUR", n: 1, amount: 1000 }]);
  });
  it("flags what is classified on currency or zero VAT alone, without changing the figures", () => {
    const local = doc({ id: 3, net: 200, total: 200, lines: [line(200, 0)] });
    const f = computeFinance(base({ purchases: [...plain, local] }), "2026-09-01", "2026-09-30");
    expect(f.vat_return).toMatchObject({ imports: 400, purchases_zero: 200 });
    expect(f.vat_return.review.import_by_currency).toMatchObject({ n: 1, amount: 400 });
    expect(f.vat_return.review.zero_by_no_tax).toMatchObject({ n: 1, amount: 200 });
  });
  it("a sales credit note without lines follows its invoice's standard/zero split", () => {
    const s = doc({ id: 11, party_id: 3, party: "عميل", net: 1000, tax: 150, total: 1150, refund: 15, lines: [line(1000, 150)] });
    const c = credit({ id: 60, party_id: 3, party: "عميل", orig_id: 11, net: 100, tax: 0, total: 100 });
    // lineless credits only count for a party whose returns are given in detail: a second, detailed credit covers that
    const c2 = credit({ id: 61, party_id: 3, party: "عميل", orig_id: 11, net: 15, tax: 0, total: 15, lines: [line(15, 0)] });
    const f = computeFinance(base({ sales: [s], credits: { sale: [c, c2], purchase: [] } }), "2026-09-01", "2026-09-30");
    expect(f.vat_return.sales_standard).toBe(1000 - 100);
    expect(f.vat_return.sales_zero).toBe(-15);
  });
});
