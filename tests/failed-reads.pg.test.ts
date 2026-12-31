// A read that fails must fail the page, never pass for "nothing there" (which shows a wrong figure, or saves blanks over
// what is stored). Each table is hidden in turn from a real (test) PostgreSQL. Skipped without TEST_PG_ADMIN_URL.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDb, hasPg } from "./helpers/pg";

describe.skipIf(!hasPg)("a failed read is not an empty one (PostgreSQL)", () => {
  let q: typeof import("@/lib/db").query;
  const without = async (table: string, f: () => Promise<unknown>) => {
    await q(`ALTER TABLE ${table} RENAME TO hidden_t`);
    try { await expect(f(), table).rejects.toThrow(); } finally { await q(`ALTER TABLE hidden_t RENAME TO ${table}`); }
  };
  beforeAll(async () => { process.env.DATABASE_URL = await freshDb("failedreads"); q = (await import("@/lib/db")).query; }, 120_000);
  afterAll(async () => { await (await import("@/lib/db")).pool.end().catch(() => {}); });

  it("receivables: opening balances", async () => { const { loadInput } = await import("@/lib/finance"); await without("daftra_parties", () => loadInput("2031-01-15")); await loadInput("2031-01-15"); });
  it("the settings the owner saves", async () => {
    const S = await import("@/lib/settings"), { finSettings } = await import("@/lib/fin-settings"), { readSupply } = await import("@/lib/supply-data"), { commSettings, productOwners } = await import("@/lib/commission-data");
    await without("fin_settings", finSettings);
    for (const f of [() => S.getSetting("company_profile"), readSupply, commSettings]) await without("app_settings", f);
    await without("reps", productOwners);
    expect(await S.getSetting("company_profile")).toBeNull();
  });
  it("a customer's and a supplier's statement", async () => {
    const S = await import("@/lib/statement-data");
    for (const [kind, table] of [["client", "daftra_parties"], ["client", "daftra_client_payments"], ["supplier", "offset_orders"]] as const) await without(table, () => S.loadStatement(kind, "طرف", 1));
    await S.loadStatement("client", "طرف", 1);
  });
  it("the cash forecast and the purchase plan", async () => {
    const { loadCashBasis } = await import("@/lib/cash-basis"), { loadSupply } = await import("@/lib/supply-data");
    await without("app_expenses", () => loadCashBasis());
    await without("offset_orders", () => loadCashBasis());
    await without("clinic_deals", () => loadSupply());
    await loadSupply();
  });
  it("real profit and commissions", async () => {
    const { loadRealProfit } = await import("@/lib/profitability-data"), { computeFinance, loadInput } = await import("@/lib/finance");
    const inp = await loadInput("2031-01-15"), fin = computeFinance(inp, "2031-01-01", "2031-01-15");
    for (const t of ["sample_outside", "promo_expenses", "field_samples", "field_targets"]) await without(t, () => loadRealProfit(inp, fin));
    await loadRealProfit(inp, fin);
  });
  // the read of the ledger here had a syntax error, hidden by a catch: the books' side always showed zero
  it("samples: the books' side of the reconciliation comes from the ledger", async () => {
    const { loadInsights } = await import("@/lib/samples-data"), { riyadhToday } = await import("@/lib/riyadh-day"), day = riyadhToday();
    await q("INSERT INTO daftra_accounts(id, code, name) VALUES(77, '5', 'مصروف عينات')");
    await q("INSERT INTO daftra_journal_entries(id, entry_id, entry_date, account_id, debit) VALUES(1, 1, $1, 77, 40)", [day]);
    const r = (await loadInsights(day.slice(0, 7))).reconcile.rows.find(x => x.month === day.slice(0, 7));
    expect(r?.books_samples).toBe(40);
  });
});
