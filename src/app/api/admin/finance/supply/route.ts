import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { setSetting } from "@/lib/settings";
import { loadSupply, readSupply, writeSupply, type ApprovedLine } from "@/lib/supply-data";
import { parseFixedCosts } from "@/lib/finance";

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const inRange = (v: unknown, a: number, b: number) => { const n = Number(v); return v !== "" && v !== null && v !== undefined && Number.isFinite(n) && n >= a && n <= b ? n : null; };

/** The month's purchase order and its settings. */
export async function GET() {
  if (!(await getCurrentUser())) return forbidden();
  try { return NextResponse.json(await loadSupply()); }
  catch (e) { console.error("supply GET", e); return NextResponse.json({ error: "تعذر تحميل طلب الشهر" }, { status: 500 }); }
}

/**
 * PUT — any of:
 *  cfg: { cover, lead, samples }                 supplier_lead: { name: days | null }
 *  prefs: { productKey: { extra, comm, disc, pack } | null }
 *  products_start: "YYYY-MM-DD" | ""            ("" = every product, from the first invoice)
 *  fixed_costs: [{ match, unit | markup }]       the owner's unit costs that replace the purchase average
 *  approve: { month, lines: [{ key, qty }] }      unapprove: month
 */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) return bad("بيانات غير صحيحة");
  const s = await readSupply();

  if (b.cfg) {
    const c = b.cfg as Record<string, unknown>;
    if (c.cover !== undefined) { const v = inRange(c.cover, 0.5, 6); if (v === null) return bad("مدة التغطية بين نصف شهر و6 أشهر"); s.cover = v; }
    if (c.lead !== undefined) { const v = inRange(c.lead, 0, 120); if (v === null) return bad("مدة التوريد بين 0 و120 يوماً"); s.lead = Math.round(v); }
    if (c.samples !== undefined) s.samples = !!c.samples;
  }
  if (b.supplier_lead) for (const [name, v] of Object.entries(b.supplier_lead as Record<string, unknown>)) {
    if (v === null || v === "") { delete s.supplier_lead[name]; continue; }
    const d = inRange(v, 0, 120); if (d === null) return bad("مدة التوريد بين 0 و120 يوماً"); s.supplier_lead[name.slice(0, 200)] = Math.round(d);
  }
  if (b.prefs) for (const [key, v] of Object.entries(b.prefs as Record<string, unknown>)) {
    if (!/^[pn].{1,200}$/.test(key)) return bad("صنف غير صحيح");
    if (v === null) { delete s.prefs[key]; continue; }
    const x = v as Record<string, unknown>, extra = inRange(x.extra ?? 0, 0, 200), comm = inRange(x.comm ?? 0, 0, 50), disc = inRange(x.disc ?? 0, 0, 80), pack = inRange(x.pack ?? 1, 1, 10000);
    if (extra === null || comm === null || disc === null || pack === null) return bad("قيم التسعير غير صحيحة");
    s.prefs[key] = { extra, comm, disc, pack: Math.round(pack) };
  }
  if (b.products_start !== undefined) {
    const v = String(b.products_start || "");
    if (v && !/^20\d\d-\d\d-\d\d$/.test(v)) return bad("تاريخ غير صحيح");
    await setSetting("products_start", v);
  }
  if (b.fixed_costs !== undefined) {
    if (!Array.isArray(b.fixed_costs) || b.fixed_costs.length > 50) return bad("قائمة التكاليف غير صحيحة");
    const rules = parseFixedCosts(b.fixed_costs);
    if (rules.length !== b.fixed_costs.length) return bad("لكل صنف اسم، وتكلفة أو نسبة ربح صحيحة");
    await setSetting("fixed_costs", JSON.stringify(rules));
  }
  if (b.unapprove) delete s.orders[String(b.unapprove)];
  if (b.approve) {
    const a = b.approve as { month?: string; lines?: Array<{ key: string; qty: number }> };
    const cur = await loadSupply();
    if (a.month !== cur.month) return bad("يمكن اعتماد طلب الشهر الحالي فقط");
    const want = new Map((a.lines || []).map(l => [String(l.key), Math.max(0, Math.round(Number(l.qty) || 0))]));
    const lines: ApprovedLine[] = cur.order.lines.filter(l => (want.get(l.key) ?? l.qty) > 0).map(l => {
      const qty = want.get(l.key) ?? l.qty; return { key: l.key, name: l.name, supplier: l.supplier, qty, unit: l.unit, total: l.unit === null ? 0 : Math.round(qty * l.unit * 100) / 100 };
    });
    if (!lines.length) return bad("الطلب فارغ");
    s.orders[cur.month] = { month: cur.month, at: cur.today, lines, total: Math.round(lines.reduce((t, l) => t + l.total, 0) * 100) / 100 };
  }
  await writeSupply(s);
  return NextResponse.json({ ok: true });
}
