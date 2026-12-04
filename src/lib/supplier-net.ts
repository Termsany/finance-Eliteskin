import { r2 } from "@/lib/fmt";
import type { PartyLine } from "@/lib/collections";
import type { OffsetRow } from "@/lib/offsets";

/**
 * What the company really owes each supplier: the balance mirrored from Daftra minus the price differences
 * («مقاصة») the supplier still has to deduct. A settled order is already in Daftra's balance, so only the open
 * part of each order counts. Pure — the suppliers page runs it in the browser.
 */
export type NetLine = {
  key: string; supplier: string; supplier_id: number | null; daftra: number; overdue: number;
  offset: number; collected: number; printed: number; short: number; late: number; late_amount: number; orders: number;
  /** daftra − offset; negative when the supplier owes us after the offsets */
  net: number;
};
export type SupAlert = { kind: "ask" | "late" | "short" | "owes" | "unlinked"; level: "danger" | "warn" | "info"; title: string; text: string; key?: string; amount: number };

const k = (n: number) => Math.round(n).toLocaleString("en-US");

/** The page's key for an order's supplier: its Daftra number, else a Daftra supplier of the same name, else the typed name. */
export function orderKey(r: Pick<OffsetRow, "supplier" | "supplier_id">, byName: Map<string, string>) {
  return r.supplier_id ? `id:${r.supplier_id}` : byName.get(r.supplier) || `n:${r.supplier}`;
}

/** One line per supplier that has either a Daftra balance or an open offset. */
export function netSuppliers(parties: PartyLine[], rows: OffsetRow[]) {
  const byName = new Map(parties.map(p => [p.party, p.key]));
  const lines = new Map<string, NetLine>();
  for (const p of parties) lines.set(p.key, { key: p.key, supplier: p.party, supplier_id: p.party_id, daftra: p.total, overdue: p.overdue,
    offset: 0, collected: 0, printed: 0, short: 0, late: 0, late_amount: 0, orders: 0, net: p.total });
  for (const r of rows) {
    if (!(r.open > 0)) continue;
    const key = orderKey(r, byName);
    const l = lines.get(key) || lines.set(key, { key, supplier: r.supplier, supplier_id: r.supplier_id, daftra: 0, overdue: 0,
      offset: 0, collected: 0, printed: 0, short: 0, late: 0, late_amount: 0, orders: 0, net: 0 }).get(key)!;
    l.offset += r.open; l.orders++;
    if (r.status === "printed") l.printed += r.open; else if (r.status === "collected") l.collected += r.open; else l.short += r.open;
    if (r.late) { l.late++; l.late_amount += r.open; }
  }
  const list = [...lines.values()].map(l => ({ ...l, offset: r2(l.offset), collected: r2(l.collected), printed: r2(l.printed), short: r2(l.short),
    late_amount: r2(l.late_amount), net: r2(l.daftra - l.offset) }));
  const sum = (f: (l: NetLine) => number) => r2(list.reduce((s, l) => s + f(l), 0));
  return {
    lines: Object.fromEntries(list.map(l => [l.key, l])) as Record<string, NetLine>,
    /** suppliers with an open offset but nothing owed to them in Daftra */
    only_offset: list.filter(l => l.daftra === 0).sort((a, b) => b.offset - a.offset),
    totals: { daftra: sum(l => l.daftra), offset: sum(l => l.offset), net: sum(l => Math.max(0, l.net)), owes_us: sum(l => Math.max(0, -l.net)),
      collected: sum(l => l.collected), late: list.reduce((s, l) => s + l.late, 0), late_amount: sum(l => l.late_amount) },
  };
}

/** What to act on, most serious first. */
export function supplierAlerts(lines: NetLine[], unlinked: string[]): SupAlert[] {
  const out: SupAlert[] = [];
  if (unlinked.length) out.push({ kind: "unlinked", level: "danger", amount: 0,
    title: `${unlinked.length === 1 ? "اسم مورد واحد" : `${unlinked.length} أسماء موردين`} في المقاصة غير مربوط بدفترة`,
    text: `${unlinked.slice(0, 3).join("، ")}${unlinked.length > 3 ? "…" : ""} — اربطه بمورده مرة واحدة ليُخصم من الرصيد الصحيح.` });
  for (const l of lines) {
    if (l.collected > 0 && l.daftra > 0) out.push({ kind: "ask", level: "warn", key: l.key, amount: l.collected,
      title: `قبل أن تدفع لـ${l.supplier}: اطلب خصم ${k(l.collected)} ر.س`,
      text: `حصّلها المورد من العملاء ولم تُخصم بعد. ادفع له الصافي ${k(Math.max(0, l.net))} ر.س بدلاً من ${k(l.daftra)} ر.س.` });
    if (l.late > 0) out.push({ kind: "late", level: "warn", key: l.key, amount: l.late_amount,
      title: `${l.supplier}: ${l.late === 1 ? "أمر مقاصة" : `${l.late} أوامر مقاصة`} تجاوز 30 يوماً دون خصم`, text: `بقيمة ${k(l.late_amount)} ر.س — طالِب المورد بها.` });
    if (l.short > 0) out.push({ kind: "short", level: "warn", key: l.key, amount: l.short,
      title: `${l.supplier}: خصم ناقص ${k(l.short)} ر.س`, text: "خصم المورد أقل من المتفق عليه. طالِبه بالفرق، أو أقفله إن تنازلت عنه." });
    if (l.net < 0) out.push({ kind: "owes", level: "info", key: l.key, amount: -l.net,
      title: `${l.supplier} مدين لك بـ${k(-l.net)} ر.س بعد المقاصة`, text: l.daftra > 0 ? `المقاصة المفتوحة (${k(l.offset)} ر.س) أكبر من رصيده في دفترة (${k(l.daftra)} ر.س).` : "لا رصيد له في دفترة، والمقاصة مستحقة لك لديه." });
  }
  const rank = { danger: 0, warn: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level] || b.amount - a.amount);
}
