import { pool, query } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/settings";
import { riyadhToday } from "@/lib/riyadh-day";
import { addDays } from "@/lib/fmt";
import { alerts, lastMonths, margins, productMonths, promoRoi, ratioBreakdown, ratios, reconcile, repStock, sampleRoi,
  type Issue, type Promo, type Sample, type SaleLine, type SProduct, type SRep } from "@/lib/sample-insights";
import { PROMO_LABELS, type PromoType } from "@/lib/samples";

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
export const OUTSIDE_PURPOSES: Record<string, string> = { conference: "مؤتمر أو معرض", gift: "هدية", doctor_request: "طلب طبيب", marketing: "مواد تسويقية", other: "أخرى" };

/* ───────── «الميدان» sync ───────── */
type CrmRow = { id: string; date: string; rep_name: string; product_id: string; product_name: string; doctor_id: string; doctor_name: string;
  clinic_id: string | null; clinic_name: string; client_id: number | null; quantity: number; purpose: string | null };
type CrmProduct = { id: string; name: string; items: string[] };
export const crmConfigured = () => !!(process.env.CRM_BASE_URL && process.env.SHARED_API_KEY);
export async function crmGet<T>(path: string): Promise<T> {
  const r = await fetch(`${process.env.CRM_BASE_URL}${path}`, { headers: { "x-api-key": process.env.SHARED_API_KEY! }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`«الميدان» ردّ بالحالة ${r.status}`);
  return r.json() as Promise<T>;
}

/**
 * Copies the last 18 months of visit samples from «الميدان» (replacing that span) and matches each of its products to a
 * Daftra product through the Daftra item names mapped there. Skipped when done in the last 30 minutes, unless forced.
 */
export async function syncFieldSamples(force = false): Promise<{ ok: boolean; at: string | null; rows?: number; error?: string }> {
  const last = await getSetting("field_samples_sync");
  if (!crmConfigured()) return { ok: false, at: last, error: "الربط مع «الميدان» غير مُعد على الخادم (CRM_BASE_URL و SHARED_API_KEY)." };
  if (!force && last && Date.now() - Date.parse(last) < 30 * 60_000) return { ok: true, at: last };
  const today = riyadhToday(), from = `${lastMonths(today.slice(0, 7), 18)[0]}-01`;
  let data: { rows: CrmRow[]; products: CrmProduct[] };
  try { data = await crmGet(`/api/shared/field-samples?from=${from}&to=${today}`); }
  catch (e) { return { ok: false, at: last, error: e instanceof Error ? e.message : "تعذر الاتصال بـ«الميدان»" }; }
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
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK"); return { ok: false, at: last, error: e instanceof Error ? e.message : "تعذر حفظ العينات" }; }
  finally { c.release(); }
  const at = new Date().toISOString();
  await setSetting("field_samples_sync", at);
  return { ok: true, at, rows: data.rows.length };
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
    query<{ rep_name: string; product_id: string; qty: string; date: string }>(
      "SELECT r.name rep_name, s.product_id, s.total_units qty, (s.dispensed_at AT TIME ZONE 'Asia/Riyadh')::date::text date FROM sample_records s JOIN reps r ON r.id = s.rep_id WHERE s.product_id IS NOT NULL"),
    query<{ name: string; product_id: string | null }>("SELECT name, product_id FROM reps WHERE active"),
    query<{ sample_pct: string; promo_pct: string }>("SELECT sample_pct, promo_pct FROM fin_settings WHERE id=1"),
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
  const I: Issue[] = issues.rows.map(i => ({ rep: i.rep_name, product_id: Number(i.product_id), qty: n(i.qty), date: i.date }));
  const R: SRep[] = reps.rows.map(r => ({ name: r.name, product_id: r.product_id ? Number(r.product_id) : null }));
  const st = settings.rows[0];
  return { products: P, sales: L, samples: S, promos: PR, issues: I, reps: R, sample_pct: n(st?.sample_pct) || 3, promo_pct: n(st?.promo_pct) || 5 };
}

/** The samples and promotion screens for the 12 months ending `month` (YYYY-MM). */
export async function loadInsights(monthIn: string) {
  const today = riyadhToday(), month = MONTH.test(monthIn) && monthIn <= today.slice(0, 7) ? monthIn : today.slice(0, 7);
  const sync = await syncFieldSamples(false);
  const d = await loadSampleInputs(today);
  const months = lastMonths(month, 12), from = `${months[0]}-01`, to = addDays(`${nextMonth(month)}-01`, -1);
  const byProduct = productMonths(d.products, d.samples, d.sales, months);
  const stock = repStock(d.issues, d.samples, d.products);
  const mg = margins(d.products, d.sales, today);
  const [accounts, journal] = await Promise.all([
    query<{ id: string; code: string; name: string }>("SELECT id, code, name FROM daftra_accounts"),
    query<{ month: string; account_id: string; amount: string }>(
      "SELECT to_char(entry_date, 'YYYY-MM') month, account_id, sum(debit - credit) amount FROM daftra_journal_entries WHERE entry_date BETWEEN $1 AND $2 GROUP BY 1, 2", [from, to]).catch(() => ({ rows: [] })),
  ]);
  return {
    today, month, months, sync, targets: { sample_pct: d.sample_pct, promo_pct: d.promo_pct },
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
const nextMonth = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };
