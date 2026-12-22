// A whole sync against a real (test) PostgreSQL and a stubbed Daftra (fetch is replaced: no network). Synthetic data only.
// Skipped without TEST_PG_ADMIN_URL.
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDb, hasPg } from "./helpers/pg";

type Json = Record<string, unknown>;
type Daftra = typeof import("@/lib/daftra");
const page = (rows: Json[]) => ({ status: 200, body: { result: "successful", data: rows, pagination: {} } });
const inv = (id: number, o: Json = {}) => ({ id: String(id), no: `S${id}`, type: "0", draft: "0", date: "2026-03-05", modified: "2026-03-05 10:00:00", client_id: "7", client_business_name: "عميل تجريبي",
  payment_status: "2", currency_code: "SAR", summary_total: "115", summary_paid: "115", summary_unpaid: "0", ...o });
const pur = (id: number, o: Json = {}) => ({ id: String(id), no: `P${id}`, type: "0", draft: "0", date: "2026-03-02", modified: "2026-03-02 10:00:00", supplier_id: "3", supplier_business_name: "مورد تجريبي",
  payment_status: "2", currency_code: "SAR", summary_total: "50", summary_paid: "50", summary_unpaid: "0", ...o });

describe.skipIf(!hasPg)("Daftra sync with documents that cannot be read (PostgreSQL)", () => {
  let D: Daftra, pool: pg.Pool;
  /** what the stubbed Daftra answers per path (without the query string); anything else is an empty list */
  let answers: Record<string, { status: number; body: unknown }> = {};
  const calls: string[] = [];
  const sync = async () => (await pool.query<{ ok: boolean | null; message: string; skipped: number }>("SELECT ok, message, skipped FROM daftra_sync WHERE id=1")).rows[0];

  beforeAll(async () => {
    const url = await freshDb("sync");
    Object.assign(process.env, { DATABASE_URL: url, DAFTRA_SUBDOMAIN: "demo", DAFTRA_API_KEY: "k", DAFTRA_BASE_URL: "http://daftra.test.invalid/api2" });
    vi.stubGlobal("fetch", async (u: string) => {
      const path = String(u).replace("http://daftra.test.invalid/api2/", "").split("?")[0]; calls.push(path);
      const a = answers[path] || page([]);
      return new Response(JSON.stringify(a.body), { status: a.status });
    });
    vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
    D = await import("@/lib/daftra");
    pool = new pg.Pool({ connectionString: url, max: 2 });
  }, 60_000);
  afterAll(async () => { vi.unstubAllGlobals(); vi.restoreAllMocks(); await pool?.end(); const { pool: p } = await import("@/lib/db"); await p.end(); });
  beforeEach(() => {
    calls.length = 0;
    answers = {
      "invoices.json": page([{ Invoice: inv(101) }, { Invoice: inv(102, { modified: "2026-03-06 09:00:00" }) }, { Invoice: inv(103) }, { Invoice: inv(104, { type: "5" }) }]),
      "invoices/101.json": { status: 200, body: { result: "successful", data: { Invoice: inv(101) } } },
      "invoices/102.json": { status: 404, body: { result: "failed", message: "not found" } },   // Daftra refuses this one
      "invoices/103.json": { status: 200, body: { result: "successful", data: { Unexpected: {} } } },   // an odd payload
      "invoices/104.json": { status: 404, body: { result: "failed" } },   // a return that cannot be read either
      "purchase_invoices.json": page([{ PurchaseOrder: pur(201) }, { PurchaseOrder: pur(202) }]),
      "purchase_invoices/201.json": { status: 200, body: { result: "successful", data: { PurchaseOrder: pur(201) } } },
      "purchase_invoices/202.json": { status: 200, body: { result: "successful", data: { PurchaseOrder: pur(202) } } },
      "client_payments.json": page([{ ClientPayment: { id: "55", date: "2026-03-07", amount: "115", client_id: "7", invoice_id: "101", payment_method: "bank", status: "1" } }]),
      "expenses.json": page([{ Expense: { id: "900", date: "2026-03-08", amount: "30", journal_account_id: "4", vendor: "جهة تجريبية" } }]),
    };
  });

  it("keeps the stored copy of an unreadable document, goes on to payments and expenses, and tells the owner how many were skipped", async () => {
    // the copy of invoice 102 from an earlier sync
    await pool.query(`INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,client_city,branch,payment_status,currency,net,tax,total,paid,unpaid,refund,modified,synced_at)
      VALUES(102,'S102','2026-03-01',0,7,'عميل تجريبي','','',2,'SAR',77,0,77,77,0,0,'2026-03-01 08:00:00',now())`);
    const r = await D.syncDaftra();
    expect(r).toMatchObject({ skipped: 3, payments: 1, entries: 1 });
    const stored = (await pool.query<{ id: string; total: string; modified: string }>("SELECT id, total::text, modified FROM daftra_invoices ORDER BY id")).rows;
    expect(stored.map(x => Number(x.id))).toEqual([101, 102]);
    expect(stored[1]).toMatchObject({ total: "77.00", modified: "2026-03-01 08:00:00" });   // untouched, so the next sync reads it again
    expect((await pool.query("SELECT id FROM daftra_purchases ORDER BY id")).rows.map(x => Number(x.id))).toEqual([201, 202]);   // the documents after the failed ones were still read
    expect((await pool.query("SELECT 1 FROM daftra_client_payments WHERE id=55")).rowCount).toBe(1);
    expect((await pool.query("SELECT 1 FROM daftra_cash_entries WHERE id=900")).rowCount).toBe(1);
    const s = await sync();
    expect(s.ok).toBe(true); expect(s.skipped).toBe(3); expect(s.message).toMatch(/تعذّرت قراءة 3/);
    expect(vi.mocked(console.error).mock.calls.some(c => /102/.test(String(c[0])))).toBe(true);
  }, 60_000);

  it("clears the count once every document is read", async () => {
    for (const id of [102, 103]) answers[`invoices/${id}.json`] = { status: 200, body: { result: "successful", data: { Invoice: inv(id) } } };
    answers["invoices.json"] = page([{ Invoice: inv(101) }, { Invoice: inv(102, { modified: "2026-03-06 09:00:00" }) }, { Invoice: inv(103) }]);
    const r = await D.syncDaftra();
    expect(r.skipped).toBe(0);
    expect((await pool.query("SELECT id FROM daftra_invoices ORDER BY id")).rows.map(x => Number(x.id))).toEqual([101, 102, 103]);
    const s = await sync();
    expect(s).toMatchObject({ ok: true, skipped: 0 }); expect(s.message).not.toMatch(/تعذّرت/);
  }, 60_000);

  it("still marks the sync failed when the list call itself fails", async () => {
    answers["invoices.json"] = { status: 401, body: { result: "failed", message: "bad key" } };
    await expect(D.syncDaftra()).rejects.toThrow(/HTTP 401/);
    expect((await sync()).ok).toBe(false);
    expect(calls).not.toContain("expenses.json");
  }, 60_000);
});
