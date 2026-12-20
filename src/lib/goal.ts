import { r2 } from "@/lib/fmt";

/**
 * The year's profit goal, spread over the months by the company's seasons.
 *
 * Seasons: Ramadan with Eid al-Fitr (1 Ramadan – 3 Shawwal) and Eid al-Adha (1–13 Dhu al-Hijjah) by the Umm al-Qura
 * calendar, so they move about 11 days earlier every year; and the turn of the year (December and January).
 * How much each season lifts sales is learned from the company's own months when its history covers it, else the
 * owner's estimate (0 = no lift).
 *
 * The split works on sales, not profit: annual sales needed = (profit goal + the year's expenses) ÷ gross margin, spread
 * by the season weights; each month's profit target = its sales × margin − the month's expenses. So a season month
 * carries more of the profit, and a quiet month may only need to break even. Pure.
 */

export type Season = "ramadan" | "adha" | "yearend";
export const SEASONS: Record<Season, string> = { ramadan: "رمضان وعيد الفطر", adha: "عيد الأضحى", yearend: "نهاية السنة وبدايتها" };
const KEYS = Object.keys(SEASONS) as Season[];
export type Lift = Record<Season, number>;
type Frac = Record<Season, number>;

const hijri = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { day: "numeric", month: "numeric", timeZone: "UTC" });
const DAY = 864e5;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const daysIn = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };
export const addMonth = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };

/** The season a day falls in, if any. */
export function seasonOn(day: string): Season | null {
  const p = hijri.formatToParts(new Date(`${day}T12:00:00Z`));
  const hm = Number(p.find(x => x.type === "month")?.value), hd = Number(p.find(x => x.type === "day")?.value);
  if (hm === 9 || (hm === 10 && hd <= 3)) return "ramadan";
  if (hm === 12 && hd <= 13) return "adha";
  const gm = day.slice(5, 7);
  return gm === "12" || gm === "01" ? "yearend" : null;
}

/** Share of a month's days in each season. */
export function seasonFrac(m: string): Frac {
  const out: Frac = { ramadan: 0, adha: 0, yearend: 0 }, n = daysIn(m), t0 = Date.parse(`${m}-01T00:00:00Z`);
  for (let i = 0; i < n; i++) { const s = seasonOn(iso(t0 + i * DAY)); if (s) out[s] += 1 / n; }
  return out;
}

/** The first day of each season from `from` on, within `days`. */
export function nextSeasons(from: string, days = 400) {
  const out: Array<{ season: Season; label: string; start: string; end: string }> = [];
  let cur: Season | null = seasonOn(from), start = from, prev = from;
  const t0 = Date.parse(`${from}T00:00:00Z`);
  for (let i = 1; i <= days; i++) {
    const d = iso(t0 + i * DAY), s = seasonOn(d);
    if (s !== cur) {
      if (cur && start !== from) out.push({ season: cur, label: SEASONS[cur], start, end: prev });
      cur = s; start = d;
    }
    prev = d;
  }
  return out;
}

/**
 * How much each season lifts a month's sales over the company's usual month, from its history: each month's sales over
 * the average month of the same 12 months, regressed on the share of the month in each season. A season counts only
 * once the history holds at least half a month of it; otherwise it is null (use the owner's estimate).
 */
export function learnLift(months: Array<{ m: string; sales: number }>): Record<Season, number | null> {
  const rows = months.filter(x => x.sales > 0);
  const out: Record<Season, number | null> = { ramadan: null, adha: null, yearend: null };
  if (rows.length < 6) return out;
  const idx = rows.map((x, i) => {
    // the yardstick is an ordinary month: the window's months outside every season (all of them when none is)
    const win = rows.slice(Math.max(0, i - 6), i + 6), plain = win.filter(y => { const f = seasonFrac(y.m); return KEYS.every(k => f[k] < 0.2); });
    const of = plain.length >= 3 ? plain : win, avg = of.reduce((t, y) => t + y.sales, 0) / of.length;
    return { f: seasonFrac(x.m), v: x.sales / avg - 1 };
  });
  for (const s of KEYS) {
    const seen = idx.reduce((t, x) => t + x.f[s], 0); if (seen < 0.5) continue;
    // the other seasons' months are left out so one season's lift is not read as another's
    const pts = idx.filter(x => KEYS.every(o => o === s || x.f[o] < 0.2));
    const num = pts.reduce((t, x) => t + x.f[s] * x.v, 0), den = pts.reduce((t, x) => t + x.f[s] * x.f[s], 0);
    if (den > 0) out[s] = Math.max(-0.5, Math.min(2, r2(num / den)));
  }
  return out;
}

/** `opex`: the month's expected expenses when they differ by month (an approved budget linked to the plans).
 * `sales` null: the margin is zero or below, so no amount of sales reaches the goal (see `feasible`). */
export type GoalMonth = { m: string; weight: number; sales: number | null; profit: number; seasons: Season[]; opex?: number };
/** `rounding`: halalas moved between months so the months add up exactly to the year's sales and goal (0 = none needed).
 * `feasible` false: the gross margin is zero or below — the sales needed cannot be computed. Older saved plans lack both. */
export type GoalPlan = { from: string; months: string[]; total: number; gm: number; opex: number; lift: Lift; split: GoalMonth[]; sales: number | null;
  feasible?: boolean; rounding?: { sales: number; profit: number } };

/** Rounds parts to halalas so they add up exactly to their rounded sum: largest remainder first, earlier month on a tie. */
export function toHalalas(raw: number[]): number[] {
  const want = Math.round(raw.reduce((t, x) => t + x, 0) * 100);
  const fl = raw.map(x => Math.floor(x * 100 + 1e-7)), left = want - fl.reduce((t, x) => t + x, 0);
  const order = raw.map((x, i) => ({ i, f: x * 100 - fl[i] })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; k < Math.abs(left); k++) fl[order[k % order.length].i] += Math.sign(left);
  return fl.map(c => c / 100);
}
/** A plan whose sales target can be read (older saved plans have no `feasible`: their margin decides). */
export const planFeasible = (p: Pick<GoalPlan, "feasible" | "gm">) => p.feasible !== false && p.gm > 0;

/** Months of the fiscal year that holds `day` (fiscal year starting in month `fy`). */
export function fiscalMonths(day: string, fy: number) {
  const y = Number(day.slice(0, 4)), mo = Number(day.slice(5, 7)), startY = mo >= fy ? y : y - 1;
  const first = `${startY}-${String(fy).padStart(2, "0")}`;
  return Array.from({ length: 12 }, (_, i) => addMonth(first, i));
}

/**
 * Spread a profit goal over the months: `gm` gross margin (0–1), `opex` expected expenses a month, `lift` per season (0.3 = +30%);
 * `by`: a month's own expenses where an approved budget sets them (else `opex`).
 */
export function splitGoal(total: number, months: string[], gm: number, opex: number, lift: Lift, by?: Record<string, number> | null): GoalPlan {
  const w = months.map(m => { const f = seasonFrac(m); return Math.max(0.1, 1 + KEYS.reduce((t, s) => t + lift[s] * f[s], 0)); });
  const ex = months.map(m => by?.[m] ?? opex), own = months.some(m => by?.[m] !== undefined);
  const sum = w.reduce((t, x) => t + x, 0), g = gm > 0 ? gm : 0, allEx = ex.reduce((t, x) => t + x, 0);
  const feasible = g > 0, sales = feasible ? (total + allEx) / g : 0;
  const rawS = months.map((_, i) => sales * w[i] / sum), rawP = rawS.map((x, i) => x * g - ex[i]);
  // each month rounded on its own would not add up (12 × 83.33 = 999.96): the halalas left over go to the months
  // with the largest remainders, and the size of that adjustment is reported
  const hs = toHalalas(rawS), hp = toHalalas(rawP);
  const moved = (h: number[], raw: number[]) => r2(h.reduce((t, x) => t + x, 0) - raw.reduce((t, x) => t + r2(x), 0));
  const split = months.map((m, i) => {
    const f = seasonFrac(m);
    return { m, weight: r2(w[i] / sum * months.length), sales: feasible ? hs[i] : null, profit: hp[i], seasons: KEYS.filter(k => f[k] >= 0.25), ...(own ? { opex: r2(ex[i]) } : {}) };
  });
  return { from: months[0], months, total: r2(total), gm: Math.round(g * 1e4) / 1e4, opex: r2(own ? allEx / months.length : opex), lift, split,
    sales: feasible ? r2(sales) : null, feasible, rounding: { sales: feasible ? moved(hs, rawS) : 0, profit: moved(hp, rawP) } };
}

/** The proposed goal: the profit of the last 12 closed months (or their average × 12 when fewer), grown by `growth` (0.1 = 10%). */
export function proposeGoal(closed: Array<{ m: string; net: number }>, growth: number) {
  const last = closed.slice(-12);
  if (!last.length) return { base: 0, months: 0, total: 0 };
  const base = last.reduce((t, x) => t + x.net, 0) * 12 / last.length;
  return { base: r2(base), months: last.length, total: Math.max(0, Math.round(base * (1 + growth) / 1000) * 1000) };
}

/** Where the year stands: month by month target against actual profit and sales, and the year to date. */
export function goalProgress(plan: GoalPlan, actual: Array<{ m: string; sales: number; net: number }>, today: string) {
  const cur = today.slice(0, 7), by = new Map(actual.map(a => [a.m, a]));
  const rows = plan.split.map(p => { const a = by.get(p.m); return { ...p, actual_sales: a ? r2(a.sales) : null, actual_profit: a ? r2(a.net) : null, state: p.m < cur ? "closed" : p.m === cur ? "current" : "ahead" as "closed" | "current" | "ahead" }; });
  const done = rows.filter(r => r.state === "closed");
  const ytdTarget = done.reduce((t, r) => t + r.profit, 0), ytd = done.reduce((t, r) => t + (r.actual_profit ?? 0), 0);
  const now = rows.find(r => r.state === "current");
  const day = Number(today.slice(8, 10)), frac = now ? day / daysIn(cur) : 0;
  return {
    rows, ytd: r2(ytd), ytd_target: r2(ytdTarget), gap: r2(ytd - ytdTarget),
    left: r2(plan.total - ytd - (now?.actual_profit ?? 0)),
    month: now ? { m: now.m, target: now.profit, sales_target: planFeasible(plan) ? now.sales : null, actual: now.actual_profit ?? 0, sales: now.actual_sales ?? 0,
      expected: r2((now.sales ?? 0) * frac * plan.gm - (now.opex ?? plan.opex) * frac), day } : null,
  };
}
