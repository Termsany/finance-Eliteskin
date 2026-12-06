import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ gap: 0 }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => ({ role: "admin" }) }));
vi.mock("@/lib/db", () => ({ query: async () => ({ rows: [] }), pool: {} }));
vi.mock("@/lib/finance", () => ({ riyadhToday: () => "2026-12-06" }));
vi.mock("@/lib/statement-data", () => ({
  getCompany: async () => ({ name: "Example", vat: "1", iban: "Example", signer: "" }),
  loadStatement: async () => ({
    name: "Example customer", party_ids: [1], open: [], lines: [], unbacked: [], excluded: [], other_cards: [],
    totals: { unallocated: fake.gap, balance: fake.gap, open: 0, credit_applied: 0 },
  }),
}));
vi.mock("../src/app/report/collections/PrintBar", () => ({
  default: () => React.createElement("button", {}, "PRINT_DOCUMENT"),
}));
import StatementReport from "../src/app/report/statement/page";

describe("formal statement PDF guard", () => {
  const params = () => ({ searchParams: Promise.resolve({ kind: "client", id: "1" }) });
  it("blocks export also by native print, for a one-cent mismatch", async () => {
    fake.gap = 0.01;
    const html = renderToStaticMarkup(await StatementReport(params()));
    expect(html).toContain("report-root statement-unmatched");
    expect(html).toContain(".statement-unmatched .sheet { display: none !important;");
    expect(html).toContain("تعذّر إصدار الكشف");
    expect(html).not.toContain("PRINT_DOCUMENT");
    expect(html).not.toContain("بانقضائها");
    expect(html).not.toContain("سجّل سند القبض الناقص");
  });
  it("offers normal customer confirmation when the account reconciles", async () => {
    fake.gap = 0;
    const html = renderToStaticMarkup(await StatementReport(params()));
    expect(html).toContain("PRINT_DOCUMENT");
    expect(html).toContain("بانقضائها");
  });
});
