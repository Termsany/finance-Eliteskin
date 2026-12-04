import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { computeFinance, type Input, type Doc } from "@/lib/finance";
import { numberGaps, runAudit, auditScore, type Check } from "@/lib/fin-audit";

const doc = (o: Partial<Doc>): Doc => ({ id: 1, no: "1", date: "2026-09-10", due_days: 30, party_id: 1, party: "عميل", city: "", branch: "", payment_status: 2, net: 0, tax: 0, total: 0, paid: 0, unpaid: 0, refund: 0, lines: [], ...o });
const base = (o: Partial<Input> = {}): Input => ({
  sales: [], purchases: [], products: [{ id: 15, name: "AMI 200", code: "", list_price: 900, buy_price: 0, average_cost: 0, min_price: null, stock: 10, active: true }],
  payments: [], entries: [], accounts: [{ id: 1, code: "5214", name: "رواتب" }],
  overrides: {}, fixed: [], settings: { target_gross_margin: 45, target_net_margin: 15 }, today: "2026-10-31", ...o });

describe("invoice number gaps", () => {
  it("understands Daftra's hexadecimal numbering", () => {
    expect(numberGaps(["00008E", "00008F", "000090"])).toEqual([]);
    expect(numberGaps(["00008E", "000091"])).toEqual(["00008F", "000090"]);
    expect(numberGaps(["98", "101"])).toEqual(["99", "100"]);
    expect(numberGaps(["5"])).toEqual([]);
  });
});

describe("audit", () => {
  const line = { product_id: 15, item: "AMI 200", quantity: 1, net: 1000, tax: 0 };
  const inp = base({
    purchases: [doc({ id: 50, no: "P1", date: "2026-08-01", net: 400, total: 400, lines: [{ ...line, net: 400 }] })],
    sales: [doc({ id: 1, no: "00008E", date: "2026-09-01", net: 1000, tax: 0, total: 1000, paid: 1000, lines: [line] }),
      doc({ id: 2, no: "000091", date: "2026-09-02", net: 1000, tax: 150, total: 1150, paid: 1150, lines: [{ ...line, tax: 150 }] })],
  });
  const fin = computeFinance(inp, "2026-09-01", "2026-09-30");
  const checks = runAudit(inp, fin, [], "2026-09-01", "2026-09-30");
  const by = (id: string) => checks.find(c => c.id === id)!;
  it("flags missing VAT and skipped invoice numbers", () => {
    expect(by("vat_zero").findings.map(f => f.key)).toEqual(["vat_zero:1"]);
    expect(by("vat_zero").findings[0].amount).toBe(150);
    expect(by("gaps").findings.length).toBeGreaterThan(0);
  });
  it("gives every check an explanation and a fix", () => {
    for (const c of checks) { expect(c.why.length).toBeGreaterThan(10); expect(c.fix.length).toBeGreaterThan(5); }
  });
  it("scores 100 only when every finding is reviewed", () => {
    const s0 = auditScore(checks); expect(s0).toBeLessThan(100);
    const reviewed: Check[] = checks.map(c => ({ ...c, findings: c.findings.map(f => ({ ...f, review: { status: "ok", note: "", at: "" } })) }));
    expect(auditScore(reviewed)).toBe(100);
  });
});
