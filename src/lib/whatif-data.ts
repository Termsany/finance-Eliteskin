import { pool } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/settings";
import { fiscalMonths } from "@/lib/goal";
import { forecastMonths } from "@/lib/forecast";
import { RATES_KEY } from "@/lib/commission-data";
import { approval, cleanDecision, H, type Decision } from "@/lib/whatif";

/** The owner's saved «ماذا لو» decisions (app_settings, so the backup keeps them). */
const KEY = "what_if";
export async function readDecisions(): Promise<Decision[]> {
  const raw = await getSetting(KEY);   // a failed read is not "nothing saved"
  try { const j = JSON.parse(raw || "[]"); return Array.isArray(j) ? j.map(x => cleanDecision(x)).filter((x): x is Decision => !!x) : []; } catch { return []; }
}
export async function saveDecisions(list: unknown[]) {
  const clean = list.slice(0, 20).map(x => cleanDecision((x || {}) as Record<string, unknown>)).filter((x): x is Decision => !!x);
  await setSetting(KEY, JSON.stringify(clean));
  return clean;
}

/** What the «ماذا لو» section needs beside the forecast: the fiscal year's last month, the reps' average commission, the saved decisions. */
export async function whatIfBasis(today: string, fy: number) {
  let comm = 0;
  const raw = await getSetting(RATES_KEY);   // a failed read is not "nothing saved"
  try { const r = Object.values(JSON.parse(raw || "{}") as Record<string, number>).filter(v => v > 0); comm = r.length ? Math.round(r.reduce((a, v) => a + v, 0) / r.length * 100) / 100 : 0; } catch { comm = 0; }
  return { year_end: fiscalMonths(today, fy)[11], comm_avg: comm, decisions: await readDecisions() };
}

/**
 * Approves a decision: its monthly and one-off costs become the app's expected expenses (so the forecast, break-even and
 * the budget count them like any other), its extra sales are added to the saved forecast's months, and it is marked approved.
 */
export async function approveDecision(id: string, today: string, usualGm: number, base: Record<string, number>) {
  const list = await readDecisions(), d = list.find(x => x.id === id);
  if (!d) return { error: "القرار غير موجود" };
  if (d.approved) return { error: "اعتُمد هذا القرار من قبل" };
  const { exps, sales } = approval(d, today, forecastMonths(today, H - 1), usualGm);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    for (const e of exps) await c.query(`INSERT INTO app_expenses(name, cat, amount, type, start, "end", date, note) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [e.name, e.cat, e.amount, e.type, e.start ?? null, e.end ?? null, e.date ?? null, e.note]);
    const raw = (await c.query<{ value: string }>("SELECT value FROM app_settings WHERE key='cash_forecast'")).rows[0]?.value;
    let saved: { sales?: Record<string, number> } & Record<string, unknown> = {};
    try { saved = raw ? JSON.parse(raw) : {}; } catch { saved = {}; }
    // a month the owner never typed starts from what the page showed for it (the average of the last closed months)
    const typed: Record<string, number> = { ...(saved.sales || {}) };
    for (const [m, v] of Object.entries(sales)) typed[m] = Math.round((typed[m] ?? (Number(base[m]) || 0)) + v);
    saved.sales = typed;
    await c.query("INSERT INTO app_settings(key, value) VALUES('cash_forecast', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify(saved)]);
    d.approved = today;
    await c.query("INSERT INTO app_settings(key, value) VALUES($1, $2) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()", [KEY, JSON.stringify(list)]);
    await c.query("COMMIT");
    return { ok: true, expenses: exps.length, months: Object.keys(sales).length };
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}
