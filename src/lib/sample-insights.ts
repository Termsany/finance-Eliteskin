import { addDays, r2, r3 } from "@/lib/fmt";
/**
 * Samples and promotional spend: per product and month, spend as a share of sales, return on spend
 * (sales in the 90 days after against the 90 days before), rep sample stock, alerts and the tie-out to the books.
 * Pure — the data loader feeds it rows from the database.
 */

export const ROI_DAYS = 90;
export type SProduct = { id: number; name: string; unit_cost: number };
/** One invoice line, already reduced for returns. `net` is before VAT. */
export type SaleLine = { date: string; client_id: number | null; product_id: number; qty: number; net: number };
export type Sample = { id: string; date: string; source: "visit" | "outside"; product_id: number | null; product_name: string; qty: number; unit_cost: number;
  rep: string; client_id: number | null; clinic: string; doctor: string; purpose: string };
export type Promo = { id: number; date: string; product_id: number | null; amount: number; rep: string; label: string; place: string;
  attendees: Array<{ name: string; clinic: string; client_id: number | null }> };
export type Issue = { rep: string; product_id: number; qty: number; date: string };
export type SRep = { name: string; product_id: number | null };

const month = (d: string) => d.slice(0, 7);
const cost = (s: Sample) => s.qty * s.unit_cost;
const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((a, r) => a + f(r), 0);
export const prevMonthOf = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`; };
export const lastMonths = (end: string, n: number) => { const out = [end]; while (out.length < n) out.unshift(prevMonthOf(out[0])); return out; };

/* ───────── samples by product and month ───────── */
export type Cell = { units: number; cost: number; sold: number; pct: number | null };
export function productMonths(products: SProduct[], samples: Sample[], sales: SaleLine[], months: string[]) {
  const inRange = new Set(months);
  const name = new Map(products.map(p => [p.id, p.name]));
  const rows = new Map<number, { product_id: number; name: string; cells: Record<string, Cell>; units: number; cost: number; sold: number }>();
  const row = (id: number) => rows.get(id) || rows.set(id, { product_id: id, name: name.get(id) || `صنف #${id}`, units: 0, cost: 0, sold: 0,
    cells: Object.fromEntries(months.map(m => [m, { units: 0, cost: 0, sold: 0, pct: null }])) }).get(id)!;
  const unmapped = new Map<string, number>();
  for (const s of samples) {
    if (!inRange.has(month(s.date))) continue;
    if (s.product_id == null) { unmapped.set(s.product_name, (unmapped.get(s.product_name) || 0) + s.qty); continue; }
    const r = row(s.product_id), c = r.cells[month(s.date)];
    c.units += s.qty; c.cost += cost(s); r.units += s.qty; r.cost += cost(s);
  }
  for (const l of sales) {
    if (!inRange.has(month(l.date)) || !rows.has(l.product_id)) continue;   // sold units only matter next to samples
    const r = rows.get(l.product_id)!; r.cells[month(l.date)].sold += l.qty; r.sold += l.qty;
  }
  const out = [...rows.values()].map(r => ({ ...r, units: r3(r.units), cost: r2(r.cost), sold: r3(r.sold), pct: r.sold > 0 ? r2(r.units / r.sold * 100) : null,
    cells: Object.fromEntries(Object.entries(r.cells).map(([m, c]) => [m, { units: r3(c.units), cost: r2(c.cost), sold: r3(c.sold), pct: c.sold > 0 ? r2(c.units / c.sold * 100) : null }])) }))
    .sort((a, b) => b.cost - a.cost || b.units - a.units);
  return { rows: out, unmapped: [...unmapped].map(([n, u]) => ({ name: n, units: r3(u) })).sort((a, b) => b.units - a.units) };
}

/** Where one product's samples went in a month: rep → clinic → doctor, and the ones given outside visits. */
export const drill = (samples: Sample[], productId: number, m: string) =>
  samples.filter(s => s.product_id === productId && month(s.date) === m)
    .map(s => ({ date: s.date, source: s.source, rep: s.rep, clinic: s.clinic, doctor: s.doctor, purpose: s.purpose, client_id: s.client_id, units: r3(s.qty), cost: r2(cost(s)) }))
    .sort((a, b) => a.rep.localeCompare(b.rep) || a.clinic.localeCompare(b.clinic) || a.date.localeCompare(b.date));

/* ───────── promotional spend as a share of sales ───────── */
export function ratios(months: string[], sales: SaleLine[], samples: Sample[], promos: Promo[]) {
  return months.map(m => {
    const s = r2(sum(sales.filter(l => month(l.date) === m), l => l.net));
    const promo = r2(sum(promos.filter(p => month(p.date) === m), p => p.amount));
    const sc = r2(sum(samples.filter(x => month(x.date) === m), cost));
    const pct = (v: number) => s > 0 ? r2(v / s * 100) : null;
    return { month: m, sales: s, promo, samples_cost: sc, total: r2(promo + sc), promo_pct: pct(promo), samples_pct: pct(sc), total_pct: pct(promo + sc) };
  });
}

/** One month's spend by product and by rep. A rep's sales are their product's sales (reps work by product, not by customer). */
export function ratioBreakdown(m: string, products: SProduct[], reps: SRep[], sales: SaleLine[], samples: Sample[], promos: Promo[]) {
  const S = sales.filter(l => month(l.date) === m), X = samples.filter(s => month(s.date) === m), P = promos.filter(p => month(p.date) === m);
  const salesOf = (pid: number | null) => pid == null ? 0 : sum(S.filter(l => l.product_id === pid), l => l.net);
  const line = (label: string, key: string, s: number, promo: number, sc: number) =>
    ({ key, label, sales: r2(s), promo: r2(promo), samples_cost: r2(sc), total: r2(promo + sc), total_pct: s > 0 ? r2((promo + sc) / s * 100) : null });
  const ids = new Set<number>([...X.map(s => s.product_id), ...P.map(p => p.product_id)].filter((x): x is number => x != null));
  const name = new Map(products.map(p => [p.id, p.name]));
  const byProduct = [...ids].map(id => line(name.get(id) || `صنف #${id}`, `p:${id}`, salesOf(id), sum(P.filter(p => p.product_id === id), p => p.amount), sum(X.filter(s => s.product_id === id), cost)));
  const noProduct = sum(P.filter(p => p.product_id == null), p => p.amount);
  if (noProduct > 0) byProduct.push(line("نشاط غير مخصص لصنف", "p:none", 0, noProduct, 0));
  const repNames = new Set([...reps.map(r => r.name), ...X.map(s => s.rep).filter(Boolean), ...P.map(p => p.rep).filter(Boolean)]);
  const byRep = [...repNames].map(n => { const rp = reps.find(r => r.name === n)?.product_id ?? null;
    return line(n, `r:${n}`, salesOf(rp), sum(P.filter(p => p.rep === n), p => p.amount), sum(X.filter(s => s.rep === n), cost)); })
    .filter(r => r.total > 0 || r.sales > 0);
  const order = (a: { total: number }, b: { total: number }) => b.total - a.total;
  return { byProduct: byProduct.sort(order), byRep: byRep.sort(order) };
}

/* ───────── return on spend ───────── */
/** Gross margin of each product over the last year of sales at today's average cost (null when it cannot be known). */
export function margins(products: SProduct[], sales: SaleLine[], today: string) {
  const from = addDays(today, -365), unit = new Map(products.map(p => [p.id, p.unit_cost]));
  const acc = new Map<number, { net: number; qty: number }>();
  for (const l of sales) if (l.date >= from) { const a = acc.get(l.product_id) || { net: 0, qty: 0 }; a.net += l.net; a.qty += l.qty; acc.set(l.product_id, a); }
  const out = new Map<number, number | null>();
  let tn = 0, tc = 0;
  for (const [id, a] of acc) { const c = unit.get(id) || 0; out.set(id, a.net > 0 && c > 0 ? (a.net - a.qty * c) / a.net : null); if (a.net > 0 && c > 0) { tn += a.net; tc += a.qty * c; } }
  return { of: (id: number | null) => id == null ? (tn > 0 ? (tn - tc) / tn : null) : out.get(id) ?? null };
}

export type RoiStatus = "pending" | "new" | "up" | "flat" | "down" | "none";
export const ROI_LABEL: Record<RoiStatus, string> = { pending: "لم تكتمل مدة القياس", new: "مبيعات جديدة", up: "ارتفاع في المبيعات", flat: "دون تغيير يُذكر", down: "انخفاض في المبيعات", none: "دون مبيعات" };
export function roiStatus(before: number, after: number, done: boolean): RoiStatus {
  if (!done) return "pending";
  if (after <= 0) return before > 0 ? "down" : "none";
  if (before <= 0) return "new";
  return after > before * 1.1 ? "up" : after < before * 0.9 ? "down" : "flat";
}
const salesIn = (sales: SaleLine[], clients: Set<number>, productId: number | null, from: string, to: string) =>
  sum(sales.filter(l => l.client_id != null && clients.has(l.client_id) && (productId == null || l.product_id === productId) && l.date >= from && l.date < to), l => l.net);
const roiOf = (gain: number | null, spend: number) => gain == null || spend <= 0 ? null : r2((gain - spend) / spend * 100);

/**
 * Each customer × product that received samples in [from, to]: the first sample starts the window; sales of that product
 * to that customer in the 90 days after are set against the 90 days before. Cost = the samples given inside the window.
 */
export function sampleRoi(samples: Sample[], sales: SaleLine[], margin: (id: number | null) => number | null, from: string, to: string, today: string) {
  const inRange = samples.filter(s => s.date >= from && s.date <= to);
  const linked = inRange.filter(s => s.client_id != null && s.product_id != null);
  const groups = new Map<string, Sample[]>();
  for (const s of linked) { const k = `${s.client_id}:${s.product_id}`; (groups.get(k) || groups.set(k, []).get(k)!).push(s); }
  const rows = [...groups.values()].map(g => {
    g.sort((a, b) => a.date.localeCompare(b.date));
    const a = g[0], start = a.date, end = addDays(start, ROI_DAYS), done = end <= today;
    const win = samples.filter(s => s.client_id === a.client_id && s.product_id === a.product_id && s.date >= start && s.date < end);
    const spend = sum(win, cost), cl = new Set([a.client_id!]);
    const before = salesIn(sales, cl, a.product_id, addDays(start, -ROI_DAYS), start), after = salesIn(sales, cl, a.product_id, start, end);
    const m = margin(a.product_id), gain = m == null ? null : (after - before) * m;
    return { key: `${a.client_id}:${a.product_id}`, client_id: a.client_id!, clinic: a.clinic, product_id: a.product_id!, product: a.product_name,
      reps: [...new Set(win.map(s => s.rep).filter(Boolean))], doctors: [...new Set(win.map(s => s.doctor).filter(Boolean))],
      start, end, units: r3(sum(win, s => s.qty)), cost: r2(spend), before: r2(before), after: r2(after),
      gain: gain == null ? null : r2(gain), roi: done ? roiOf(gain, spend) : null, status: roiStatus(before, after, done) };
  }).sort((x, y) => y.cost - x.cost);
  const unl = inRange.filter(s => s.client_id == null || s.product_id == null);
  return { rows, ...roiSummary(rows), unlinked: { rows: unl.length, units: r3(sum(unl, s => s.qty)), cost: r2(sum(unl, cost)) } };
}

/** Each promotional activity: sales to the attendees' customers (of its product, or of everything) 90 days after against 90 days before. */
export function promoRoi(promos: Promo[], sales: SaleLine[], margin: (id: number | null) => number | null, from: string, to: string, today: string) {
  const rows = promos.filter(p => p.date >= from && p.date <= to).map(p => {
    const clients = new Set(p.attendees.map(a => a.client_id).filter((x): x is number => x != null));
    const end = addDays(p.date, ROI_DAYS), done = end <= today, linked = clients.size > 0;
    const before = linked ? salesIn(sales, clients, p.product_id, addDays(p.date, -ROI_DAYS), p.date) : 0;
    const after = linked ? salesIn(sales, clients, p.product_id, p.date, end) : 0;
    const m = margin(p.product_id), gain = !linked || m == null ? null : (after - before) * m;
    return { id: p.id, date: p.date, label: p.label, place: p.place, rep: p.rep, product_id: p.product_id, amount: r2(p.amount), attendees: p.attendees.length, customers: clients.size,
      end, before: r2(before), after: r2(after), gain: gain == null ? null : r2(gain), roi: done && linked ? roiOf(gain, p.amount) : null,
      status: linked ? roiStatus(before, after, done) : null };
  }).sort((a, b) => b.date.localeCompare(a.date));
  const measured = rows.filter(r => r.status != null) as Array<(typeof rows)[number] & { status: RoiStatus; cost?: number }>;
  return { rows, ...roiSummary(measured.map(r => ({ ...r, cost: r.amount }))), unlinked: { rows: rows.filter(r => r.status == null).length, cost: r2(sum(rows.filter(r => r.status == null), r => r.amount)) } };
}

function roiSummary(rows: Array<{ status: RoiStatus; cost: number; before: number; after: number; gain: number | null }>) {
  const by = Object.fromEntries((Object.keys(ROI_LABEL) as RoiStatus[]).map(k => { const g = rows.filter(r => r.status === k); return [k, { count: g.length, cost: r2(sum(g, r => r.cost)) }]; })) as Record<RoiStatus, { count: number; cost: number }>;
  const done = rows.filter(r => r.status !== "pending"), priced = done.filter(r => r.gain != null);
  const spend = sum(priced, r => r.cost), gain = sum(priced, r => r.gain!);
  return { by_status: by, measured: { count: done.length, cost: r2(sum(done, r => r.cost)), before: r2(sum(done, r => r.before)), after: r2(sum(done, r => r.after)),
    gain: r2(gain), roi: spend > 0 ? r2((gain - spend) / spend * 100) : null } };
}

/* ───────── rep sample stock ───────── */
/**
 * Per rep and product: handed over by the warehouse minus given in visits and outside visits. Movements count from the rep's
 * first recorded handover, so history from before the stock was tracked does not show as a shortage.
 */
export function repStock(issues: Issue[], samples: Sample[], products: SProduct[]) {
  const name = new Map(products.map(p => [p.id, p.name]));
  const since = new Map<string, string>();
  for (const i of issues) if (!since.has(i.rep) || i.date < since.get(i.rep)!) since.set(i.rep, i.date);
  const acc = new Map<string, { rep: string; product_id: number; issued: number; visits: number; outside: number }>();
  const at = (rep: string, pid: number) => { const k = `${rep}|${pid}`; return acc.get(k) || acc.set(k, { rep, product_id: pid, issued: 0, visits: 0, outside: 0 }).get(k)!; };
  for (const i of issues) at(i.rep, i.product_id).issued += i.qty;
  for (const s of samples) {
    if (!s.rep || s.product_id == null || !since.has(s.rep) || s.date < since.get(s.rep)!) continue;
    at(s.rep, s.product_id)[s.source === "visit" ? "visits" : "outside"] += s.qty;
  }
  return [...acc.values()].map(r => ({ ...r, product: name.get(r.product_id) || `صنف #${r.product_id}`, since: since.get(r.rep)!, issued: r3(r.issued), visits: r3(r.visits), outside: r3(r.outside),
    balance: r3(r.issued - r.visits - r.outside) })).sort((a, b) => a.rep.localeCompare(b.rep) || a.balance - b.balance);
}

/* ───────── alerts ───────── */
export type SAlert = { level: "danger" | "warn" | "info"; title: string; text: string };
export function alerts(m: string, a: { products: SProduct[]; sales: SaleLine[]; samples: Sample[]; promos: Promo[]; stock: ReturnType<typeof repStock>;
  sample_pct: number; promo_pct: number; unmapped: Array<{ name: string; units: number }> }) {
  const out: SAlert[] = [], pm = prevMonthOf(m), m3 = new Set([prevMonthOf(pm), pm, m]);
  const name = new Map(a.products.map(p => [p.id, p.name]));
  const k = (n: number) => Math.round(n).toLocaleString("en-US");
  // 1) a product's samples above the approved share of last month's units sold
  const units = new Map<number, number>();
  for (const s of a.samples) if (month(s.date) === m && s.product_id != null) units.set(s.product_id, (units.get(s.product_id) || 0) + s.qty);
  for (const [pid, u] of units) {
    const sold = sum(a.sales.filter(l => l.product_id === pid && month(l.date) === pm), l => l.qty), cap = sold * a.sample_pct / 100;
    if (u > cap) out.push({ level: "warn", title: `عينات ${name.get(pid) || "صنف"} تجاوزت النسبة المعتمدة`,
      text: `صُرفت ${k(u)} وحدة في ${m}، والحد ${a.sample_pct}% من مبيعات الشهر السابق (${k(sold)} وحدة) أي ${k(cap)} وحدة.` });
  }
  // 2) a customer receiving samples month after month without ordering that product
  const seen = new Map<string, { clinic: string; pid: number; months: Set<string>; units: number }>();
  for (const s of a.samples) {
    if (s.client_id == null || s.product_id == null || !m3.has(month(s.date))) continue;
    const key = `${s.client_id}:${s.product_id}`, g = seen.get(key) || seen.set(key, { clinic: s.clinic, pid: s.product_id, months: new Set(), units: 0 }).get(key)!;
    g.months.add(month(s.date)); g.units += s.qty;
  }
  for (const [key, g] of seen) {
    if (g.months.size < 2) continue;
    const cid = Number(key.split(":")[0]);
    const bought = a.sales.some(l => l.client_id === cid && l.product_id === g.pid && m3.has(month(l.date)) && l.qty > 0);
    if (!bought) out.push({ level: "warn", title: `${g.clinic}: عينات دون طلبات`,
      text: `حصل العميل على ${k(g.units)} وحدة عينات من ${name.get(g.pid) || "الصنف"} في ${g.months.size} أشهر من آخر ثلاثة أشهر، ولم يشترِ الصنف خلالها.` });
  }
  // 3) a rep who gave out more than was handed over
  for (const r of a.stock) if (r.balance < 0) out.push({ level: "danger", title: `رصيد عينات سالب: ${r.rep}`,
    text: `وزّع ${k(r.visits + r.outside)} وحدة من ${r.product} منذ ${r.since}، والمسلَّم له ${k(r.issued)} وحدة فقط (العجز ${k(-r.balance)}). يلزم تسجيل التسليم أو مراجعة الزيارات.` });
  // 4) promotional spend above the target share of sales
  const [rt] = ratios([m], a.sales, a.samples, a.promos);
  if (rt.promo_pct != null && rt.promo_pct > a.promo_pct) out.push({ level: "danger", title: `مصروفات الدعاية ${rt.promo_pct}% من مبيعات ${m}`,
    text: `أعلى من النسبة المستهدفة ${a.promo_pct}% (الدعاية ${k(rt.promo)} ر.س مقابل مبيعات ${k(rt.sales)} ر.س قبل الضريبة).` });
  // 5) data that cannot be priced or measured
  if (a.unmapped.length) out.push({ level: "info", title: "أصناف من الميدان غير مربوطة بصنف في دفترة",
    text: `${a.unmapped.map(u => `${u.name} (${k(u.units)} وحدة)`).join("، ")} — لا تُحسب تكلفتها حتى تُربط من «ربط الأصناف».` });
  const lvl = { danger: 0, warn: 1, info: 2 };
  return out.sort((x, y) => lvl[x.level] - lvl[y.level]);
}

/* ───────── tie-out to the books ───────── */
export const SAMPLE_ACCOUNT = /عين/;
export const PROMO_ACCOUNT = /دعاي|إعلان|اعلان|تسويق|هدايا|مؤتمر|معارض|ضياف/;
/** Expense accounts (code 5…) that hold samples or promotion in Daftra, against what the app records each month. */
export function reconcile(months: string[], accounts: Array<{ id: number; code: string; name: string }>, journal: Array<{ month: string; account_id: number; amount: number }>,
  samples: Sample[], promos: Promo[]) {
  const kind = new Map<number, "samples" | "promo">();
  for (const a of accounts) if (a.code.startsWith("5")) { if (SAMPLE_ACCOUNT.test(a.name)) kind.set(a.id, "samples"); else if (PROMO_ACCOUNT.test(a.name)) kind.set(a.id, "promo"); }
  const rows = months.map(m => {
    const j = journal.filter(x => x.month === m);
    const books = (k: "samples" | "promo") => r2(sum(j.filter(x => kind.get(x.account_id) === k), x => x.amount));
    const appS = r2(sum(samples.filter(s => month(s.date) === m), cost)), appP = r2(sum(promos.filter(p => month(p.date) === m), p => p.amount));
    return { month: m, books_samples: books("samples"), app_samples: appS, diff_samples: r2(books("samples") - appS), books_promo: books("promo"), app_promo: appP, diff_promo: r2(books("promo") - appP) };
  });
  return { rows, accounts: accounts.filter(a => kind.has(a.id)).map(a => ({ code: a.code, name: a.name, kind: kind.get(a.id)! })) };
}
