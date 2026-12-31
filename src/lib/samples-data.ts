import type { PoolClient } from "pg";
import { pool, query } from "@/lib/db";
import { finSettings } from "@/lib/fin-settings";
import { getSetting, setSetting } from "@/lib/settings";
import { riyadhToday } from "@/lib/riyadh-day";
import { addDays, nextMonth } from "@/lib/fmt";
import { alerts, lastMonths, margins, productMonths, promoRoi, ratioBreakdown, ratios, reconcile, repStock, sampleRoi,
  type Held, type Promo, type Sample, type SaleLine, type SProduct, type SRep } from "@/lib/sample-insights";
import { PROMO_LABELS, type PromoType } from "@/lib/samples";
import { targetSpan } from "@/lib/commission-data";
import { fetchTargets, nextStatus, parseStatus, replaceTargets, type SourceStatus, type TargetChange } from "@/lib/target-sync";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
export const OUTSIDE_PURPOSES: Record<string, string> = { conference: "مؤتمر أو معرض", gift: "هدية", doctor_request: "طلب طبيب", marketing: "مواد تسويقية", other: "أخرى" };

/* ───────── «الميدان» sync ───────── */
type CrmRow = { id: string; date: string; rep_name: string; product_id: string; product_name: string; doctor_id: string; doctor_name: string;
  clinic_id: string | null; clinic_name: string; client_id: number | null; quantity: number; purpose: string | null };
type CrmProduct = { id: string; name: string; items: string[] };
/** A rep's product in «العهدة» this period (since the last settle): what is in his hands now, and since which day. */
export type CrmHeld = { rep_name: string; product_id: string; product_name: string; issued: number; returned: number; adjusted: number; used: number; balance: number; since: string | null };
type CrmCustody = { balances: CrmHeld[]; moves: Array<{ id: string; date: string; rep_name: string; product_id: string; product_name: string; direction: "issue" | "return"; qty: number }>;
  owners: Array<{ product_id: string; product_name: string; rep_name: string }> };
export const crmConfigured = () => !!(process.env.CRM_BASE_URL && process.env.SHARED_API_KEY);
/** The shared key travels in a header, so in production it is sent only to an https address. */
export function crmBase(): string {
  const base = (process.env.CRM_BASE_URL || "").trim().replace(/\/+$/, "");
  let u: URL;
  try { u = new URL(base); } catch { throw new Error("عنوان «الميدان» على الخادم غير صالح"); }
  if (u.protocol !== "https:" && process.env.NODE_ENV === "production") throw new Error("عنوان «الميدان» يجب أن يبدأ بـ https");
  return base;
}
export async function crmGet<T>(path: string): Promise<T> {
  const r = await fetch(`${crmBase()}${path}`, { headers: { "x-api-key": process.env.SHARED_API_KEY! }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`«الميدان» ردّ بالحالة ${r.status}`);
  return r.json() as Promise<T>;
}

/** Each source's last copy: whether it worked, when it last worked, and the span it covers. */
export async function fieldSyncStatus() {
  const [samples, custody, targets] = await Promise.all(["field_samples_status", "field_custody_status", "field_targets_status"].map(k => getSetting(k)));
  return { samples: parseStatus(samples), custody: parseStatus(custody), targets: parseStatus(targets) };
}
async function tryTwice<T>(f: () => Promise<T>): Promise<{ ok: true; v: T } | { ok: false; error: string }> {
  let error = "";
  for (let a = 0; a < 2; a++) { try { return { ok: true, v: await f() }; } catch (e) { error = e instanceof Error ? e.message : String(e); } }
  return { ok: false, error };
}
const okCustody = (d: unknown): d is CrmCustody => !!d && typeof d === "object" && Array.isArray((d as CrmCustody).balances) && Array.isArray((d as CrmCustody).moves) && Array.isArray((d as CrmCustody).owners);

export type SyncResult = { ok: boolean; at: string | null; rows?: number; error?: string;
  sources?: { custody: SourceStatus | null; targets: SourceStatus | null }; changes?: TargetChange[] };

/**
 * Copies the last 18 months of visit samples from «الميدان» (replacing that span) and matches each of its products to a
 * Daftra product through the Daftra item names mapped there; with them the custody and the sales targets. Each source
 * keeps its own status: one that fails keeps its last good copy whole and is reported as failed, never as current.
 * Skipped when done in the last 30 minutes with every source copied, unless forced.
 */
export async function syncFieldSamples(force = false): Promise<SyncResult> {
  const last = await getSetting("field_samples_sync");
  const prev = await fieldSyncStatus();
  if (!crmConfigured()) return { ok: false, at: last, error: "الربط مع «الميدان» غير مُعد على الخادم (CRM_BASE_URL و SHARED_API_KEY)." };
  if (!force && last && Date.now() - Date.parse(last) < 30 * 60_000 && prev.custody?.ok !== false && prev.targets?.ok !== false) return { ok: true, at: last };
  const now = new Date().toISOString();
  const today = riyadhToday(), from = `${lastMonths(today.slice(0, 7), 18)[0]}-01`;
  let data: { rows: CrmRow[]; products: CrmProduct[] };
  try { data = await crmGet(`/api/shared/field-samples?from=${from}&to=${today}`); }
  catch (e) {
    const error = e instanceof Error ? e.message : "تعذر الاتصال بـ«الميدان»";
    await setSetting("field_samples_status", JSON.stringify(nextStatus(prev.samples, now, { ok: false, error })));
    return { ok: false, at: last, error };
  }
  // the reps' custody (handovers, balances, product owners); kept as last copied if «الميدان» can't answer
  const cu = await tryTwice(async () => { const d = await crmGet<unknown>(`/api/shared/custody?from=${from}`); if (!okCustody(d)) throw new Error("ردّ العهدة بشكل غير متوقع"); return d; });
  // the sales targets the commissions are paid by, in chunks «الميدان» accepts; all or nothing
  const span = targetSpan(today);
  const tg = await fetchTargets(p => crmGet<unknown>(p), span);
  let changes: TargetChange[] = [];
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("DELETE FROM field_samples WHERE sample_date BETWEEN $1 AND $2", [from, today]);
    for (let i = 0; i < data.rows.length; i += 500) {
      const part = data.rows.slice(i, i + 500), vals: unknown[] = [];
      const ph = part.map((r, j) => { vals.push(r.id, r.date, r.rep_name || "", r.product_id, r.product_name || "", r.doctor_id, r.doctor_name || "", r.clinic_id, r.clinic_name || "", r.client_id, r.quantity, r.purpose);
        return `(${Array.from({ length: 12 }, (_, k) => `$${j * 12 + k + 1}`).join(",")})`; });
      await c.query(`INSERT INTO field_samples(id, sample_date, rep_name, crm_product_id, product_name, doctor_id, doctor_name, clinic_id, clinic_name, client_id, quantity, purpose)
        VALUES ${ph.join(",")} ON CONFLICT (id) DO UPDATE SET sample_date=EXCLUDED.sample_date, quantity=EXCLUDED.quantity, client_id=EXCLUDED.client_id, synced_at=now()`, vals);
    }
    for (const p of data.products) {
      const items = (p.items || []).map(x => x.trim().toLowerCase()).filter(Boolean);
      // the Daftra product named like one of its mapped items (or like the product), else the one those items are sold as most
      const auto = (await c.query<{ id: string }>(
        `SELECT id FROM (
           SELECT id, 1 rank FROM daftra_products WHERE lower(btrim(name)) = ANY($1::text[])
           UNION ALL SELECT id, 2 FROM daftra_products WHERE lower(btrim(name)) = lower(btrim($2))
           UNION ALL SELECT product_id, 3 FROM daftra_invoice_items WHERE product_id IS NOT NULL AND lower(btrim(item)) = ANY($1::text[]) GROUP BY product_id
         ) x ORDER BY rank LIMIT 1`, [items, p.name])).rows[0]?.id ?? null;
      await c.query(`INSERT INTO sample_product_map(crm_product_id, crm_name, items, product_id) VALUES($1,$2,$3,$4)
        ON CONFLICT (crm_product_id) DO UPDATE SET crm_name=$2, items=$3, product_id = CASE WHEN sample_product_map.manual THEN sample_product_map.product_id ELSE $4 END, updated_at=now()`,
        [p.id, p.name, items, auto]);
    }
    if (cu.ok) await saveCustody(c, cu.v, from);
    if (tg.ok) {
      // months closed here keep their targets (and so their commissions); what changed in them is only reported
      const frozen = new Set((await c.query<{ month: string }>("SELECT month FROM closed_months WHERE month BETWEEN $1 AND $2", [span.from, span.to])).rows.map(r => r.month));
      changes = await replaceTargets(c, span, tg.rows, frozen);
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    const error = e instanceof Error ? e.message : "تعذر حفظ العينات";
    await Promise.all([
      setSetting("field_samples_status", JSON.stringify(nextStatus(prev.samples, now, { ok: false, error }))),
      setSetting("field_custody_status", JSON.stringify(nextStatus(prev.custody, now, { ok: false, error }))),
      setSetting("field_targets_status", JSON.stringify(nextStatus(prev.targets, now, { ok: false, error }))),
    ]);
    return { ok: false, at: last, error };
  }
  finally { c.release(); }
  const st = {
    samples: nextStatus(prev.samples, now, { ok: true, from, to: today, rows: data.rows.length }),
    custody: nextStatus(prev.custody, now, cu.ok ? { ok: true, from, rows: cu.v.moves.length } : { ok: false, error: cu.error }),
    targets: nextStatus(prev.targets, now, tg.ok ? { ok: true, from: span.from, to: span.to, rows: tg.rows.length, changes } : { ok: false, error: tg.error }),
  };
  await Promise.all([
    setSetting("field_samples_sync", now),
    setSetting("field_samples_status", JSON.stringify(st.samples)),
    setSetting("field_custody_status", JSON.stringify(st.custody)),
    setSetting("field_targets_status", JSON.stringify(st.targets)),
  ]);
  const warn = [!cu.ok && `العهدة: ${cu.error}`, !tg.ok && `الأهداف: ${tg.error}`].filter(Boolean).join(" · ");
  return { ok: true, at: now, rows: data.rows.length, ...(warn ? { error: warn } : {}), sources: { custody: st.custody, targets: st.targets }, changes };
}

/** Custody copied from «الميدان»: handovers since `from`, the product owners (each also set as that rep's product here), and the balances. */
async function saveCustody(c: PoolClient, d: CrmCustody, from: string) {
  await c.query("DELETE FROM field_custody_moves WHERE move_date >= $1", [from]);
  for (let i = 0; i < d.moves.length; i += 500) {
    const part = d.moves.slice(i, i + 500), vals: unknown[] = [];
    const ph = part.map((m, j) => { vals.push(m.id, m.date, m.rep_name || "", m.product_id, m.product_name || "", m.direction, m.qty);
      return `(${Array.from({ length: 7 }, (_, k) => `$${j * 7 + k + 1}`).join(",")})`; });
    await c.query(`INSERT INTO field_custody_moves(id, move_date, rep_name, crm_product_id, product_name, direction, qty) VALUES ${ph.join(",")}
      ON CONFLICT (id) DO UPDATE SET move_date=EXCLUDED.move_date, rep_name=EXCLUDED.rep_name, qty=EXCLUDED.qty, direction=EXCLUDED.direction, synced_at=now()`, vals);
  }
  await c.query("DELETE FROM field_product_owners");
  const owned = new Map<string, number[]>();
  for (const o of [...d.owners].sort((a, b) => a.product_name.localeCompare(b.product_name))) {
    await c.query("INSERT INTO field_product_owners(crm_product_id, rep_name) VALUES($1,$2) ON CONFLICT (crm_product_id) DO UPDATE SET rep_name=$2, synced_at=now()", [o.product_id, o.rep_name]);
    const pid = (await c.query<{ product_id: string | null }>("SELECT product_id::text FROM sample_product_map WHERE crm_product_id=$1", [o.product_id])).rows[0]?.product_id;
    if (pid) owned.set(o.rep_name, [...(owned.get(o.rep_name) || []), Number(pid)]);
  }
  // a rep here has one product: the first one he owns there (the budgets list every owner of a product)
  for (const [name, pids] of owned) {
    const u = await c.query("UPDATE reps SET product_id=$2 WHERE lower(btrim(name)) = lower(btrim($1)) AND (product_id IS NULL OR NOT product_id = ANY($3::bigint[]))", [name, pids[0], pids]);
    const exists = u.rowCount || (await c.query("SELECT 1 FROM reps WHERE lower(btrim(name)) = lower(btrim($1))", [name])).rowCount;
    if (!exists) await c.query("INSERT INTO reps(name, product_id) VALUES($1,$2)", [name, pids[0]]);
  }
  await c.query("INSERT INTO app_settings(key, value) VALUES('crm_custody', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify(d.balances)]);
}

/** The reps' custody balances last copied from «الميدان», on Daftra products (unmapped products are left out). */
async function heldNow(): Promise<Held[]> {
  let list: CrmHeld[] = [];
  const raw = await getSetting("crm_custody");   // a failed read is not "nothing saved"
  try { list = JSON.parse(raw || "[]"); } catch { list = []; }
  if (!list.length) return [];
  const map = new Map((await query<{ crm_product_id: string; product_id: string }>("SELECT crm_product_id, product_id::text FROM sample_product_map WHERE product_id IS NOT NULL")).rows
    .map(m => [m.crm_product_id, Number(m.product_id)]));
  return list.filter(h => map.has(h.product_id) && h.since).map(h => ({ rep: h.rep_name, product_id: map.get(h.product_id)!,
    handed: n(h.issued) - n(h.returned) + n(h.adjusted), used: n(h.used), balance: n(h.balance), since: h.since! }));
}

/* ───────── everything the samples screens show ───────── */
const n = (x: unknown) => Number(x) || 0;
export async function loadSampleInputs(today: string) {
  const since = addDays(`${lastMonths(today.slice(0, 7), 18)[0]}-01`, -100);
  const [products, sales, field, outside, promos, issues, reps, settings] = await Promise.all([
    query<{ id: string; name: string; average_cost: string }>("SELECT id, name, average_cost FROM daftra_products"),
    query<{ date: string; client_id: string | null; product_id: string; qty: string; net: string }>(
      `SELECT i.invoice_date::text date, i.client_id, it.product_id, (it.quantity * k.f) qty, (it.net * k.f) net
       FROM daftra_invoice_items it JOIN daftra_invoices i ON i.id = it.invoice_id
       CROSS JOIN LATERAL (SELECT CASE WHEN i.payment_status = 3 OR (i.total > 0 AND i.refund >= i.total) THEN 0
                                       WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END::numeric f) k
       WHERE it.product_id IS NOT NULL AND i.invoice_date >= $1`, [since]),
    query<{ id: string; date: string; rep_name: string; product_id: string | null; product_name: string; clinic_name: string; doctor_name: string; client_id: string | null; quantity: string; purpose: string | null; unit_cost: string | null }>(
      `SELECT f.id, f.sample_date::text date, f.rep_name, m.product_id, f.product_name, f.clinic_name, f.doctor_name, f.client_id, f.quantity, f.purpose, p.average_cost unit_cost
       FROM field_samples f LEFT JOIN sample_product_map m ON m.crm_product_id = f.crm_product_id LEFT JOIN daftra_products p ON p.id = m.product_id
       WHERE f.sample_date >= $1`, [since]),
    query<{ id: number; date: string; product_id: string; product_name: string | null; quantity: string; unit_cost: string; purpose: string; recipient: string; client_id: string | null; rep_name: string | null }>(
      `SELECT o.id, o.sample_date::text date, o.product_id, p.name product_name, o.quantity, o.unit_cost, o.purpose, o.recipient, o.client_id, r.name rep_name
       FROM sample_outside o LEFT JOIN daftra_products p ON p.id = o.product_id LEFT JOIN reps r ON r.id = o.rep_id WHERE o.sample_date >= $1`, [since]),
    query<{ id: number; date: string; product_id: string | null; amount: string; rep_name: string; promo_type: PromoType; other_desc: string; place: string; attendees_json: Array<{ name: string; clinic: string; client_id: number | null }> }>(
      `SELECT e.id, e.expense_date::text date, e.product_id, e.amount, r.name rep_name, e.promo_type, e.other_desc, e.place, e.attendees_json
       FROM promo_expenses e JOIN reps r ON r.id = e.rep_id WHERE e.expense_date >= $1`, [since]),
    heldNow(),
    query<{ name: string; product_id: string | null }>("SELECT name, product_id FROM reps WHERE active"),
    finSettings(),
  ]);
  const P: SProduct[] = products.rows.map(p => ({ id: Number(p.id), name: p.name, unit_cost: n(p.average_cost) }));
  const L: SaleLine[] = sales.rows.map(l => ({ date: l.date, client_id: l.client_id ? Number(l.client_id) : null, product_id: Number(l.product_id), qty: n(l.qty), net: n(l.net) }));
  const S: Sample[] = [
    ...field.rows.map(f => ({ id: `v:${f.id}`, date: f.date, source: "visit" as const, product_id: f.product_id ? Number(f.product_id) : null, product_name: f.product_name,
      qty: n(f.quantity), unit_cost: n(f.unit_cost), rep: f.rep_name, client_id: f.client_id ? Number(f.client_id) : null, clinic: f.clinic_name, doctor: f.doctor_name, purpose: f.purpose || "" })),
    ...outside.rows.map(o => ({ id: `o:${o.id}`, date: o.date, source: "outside" as const, product_id: Number(o.product_id), product_name: o.product_name || "",
      qty: n(o.quantity), unit_cost: n(o.unit_cost), rep: o.rep_name || "", client_id: o.client_id ? Number(o.client_id) : null, clinic: o.recipient, doctor: "", purpose: OUTSIDE_PURPOSES[o.purpose] || o.purpose })),
  ];
  const PR: Promo[] = promos.rows.map(e => ({ id: e.id, date: e.date, product_id: e.product_id ? Number(e.product_id) : null, amount: n(e.amount), rep: e.rep_name,
    label: e.promo_type === "other" && e.other_desc ? e.other_desc : PROMO_LABELS[e.promo_type] || e.promo_type, place: e.place, attendees: Array.isArray(e.attendees_json) ? e.attendees_json : [] }));
  const I: Held[] = issues;
  const R: SRep[] = reps.rows.map(r => ({ name: r.name, product_id: r.product_id ? Number(r.product_id) : null }));
  const st = settings;
  return { products: P, sales: L, samples: S, promos: PR, issues: I, reps: R, sample_pct: n(st?.sample_pct) || 3, promo_pct: n(st?.promo_pct) || 5 };
}

/** The samples and promotion screens for the 12 months ending `month` (YYYY-MM). */
export async function loadInsights(monthIn: string) {
  const today = riyadhToday(), month = MONTH.test(monthIn) && monthIn <= today.slice(0, 7) ? monthIn : today.slice(0, 7);
  const sync = await syncFieldSamples(false);
  const [d, sources] = await Promise.all([loadSampleInputs(today), fieldSyncStatus()]);
  const months = lastMonths(month, 12), from = `${months[0]}-01`, to = addDays(`${nextMonth(month)}-01`, -1);
  const byProduct = productMonths(d.products, d.samples, d.sales, months);
  const stock = repStock(d.issues, d.samples, d.products);
  const mg = margins(d.products, d.sales, today);
  const [accounts, journal] = await Promise.all([
    query<{ id: string; code: string; name: string }>("SELECT id, code, name FROM daftra_accounts"),
    query<{ month: string; account_id: string; amount: string }>(
      "SELECT to_char(entry_date, 'YYYY-MM') AS month, account_id, sum(debit - credit) AS amount FROM daftra_journal_entries WHERE entry_date BETWEEN $1 AND $2 GROUP BY 1, 2", [from, to]),
  ]);
  return {
    today, month, months, sync, sources, targets: { sample_pct: d.sample_pct, promo_pct: d.promo_pct },
    products: d.products.filter(p => byProduct.rows.some(r => r.product_id === p.id)).map(p => ({ id: p.id, name: p.name })),
    by_product: byProduct,
    ratios: ratios(months, d.sales, d.samples, d.promos),
    breakdown: ratioBreakdown(month, d.products, d.reps, d.sales, d.samples, d.promos),
    sample_roi: sampleRoi(d.samples, d.sales, mg.of, from, to, today),
    promo_roi: promoRoi(d.promos, d.sales, mg.of, from, to, today),
    stock,
    alerts: alerts(month, { products: d.products, sales: d.sales, samples: d.samples, promos: d.promos, stock, sample_pct: d.sample_pct, promo_pct: d.promo_pct,
      unmapped: productMonths(d.products, d.samples, d.sales, [month]).unmapped }),
    reconcile: reconcile(months, accounts.rows.map(a => ({ id: Number(a.id), code: a.code, name: a.name })),
      journal.rows.map(j => ({ month: j.month, account_id: Number(j.account_id), amount: n(j.amount) })), d.samples, d.promos),
  };
}
