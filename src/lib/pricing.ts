/**
 * The ONE pricing formula of the app (product table, its status, the price calculator, the price guard and the Excel report).
 *
 *   landed cost   = purchase cost × (1 + shipping/customs %)
 *   break-even    = landed ÷ (1 − expenses share − commission)      below it each unit loses money after its share of the expenses
 *   floor         = landed ÷ (1 − target gross margin)              «أقل سعر مسموح» (price guard)
 *   target        = landed ÷ (1 − needed margin − commission)       needed = max(gross target, expenses share + net target), capped at 70%
 *   list price    = target ÷ (1 − max customer discount), rounded up to 5   so the target still holds after the discount
 *
 * The expenses share is the company's expected monthly expenses ÷ its usual monthly sales (finance `planning`). Prices exclude VAT. Pure.
 */
export type ProductPrefs = { extra?: number; comm?: number; disc?: number; pack?: number };
export type Targets = { gross: number; net: number };   // percentages

export const NEEDED_CAP = 0.7;
const r2 = (n: number) => Math.round(n * 100) / 100;
export const ceil5 = (n: number) => Math.ceil(n / 5) * 5;

/** Price for a cost so that `share` of the price is left after it. */
export const priceFor = (cost: number, share: number) => share >= 0.95 ? null : cost / (1 - share);
/** Biggest discount off a list price that still lands at or above `floor` (percent). */
export const maxDiscount = (list: number | null | undefined, floor: number | null | undefined) => !list || !floor || list <= 0 ? null : Math.max(0, (1 - floor / list) * 100);

/** The margin every price must leave: the gross target, or the expenses share + the net target when that is higher (capped). */
export function neededMargin(expenseShare: number, t: Targets) {
  const raw = expenseShare + t.net / 100;
  return { needed: Math.max(t.gross / 100, Math.min(raw, NEEDED_CAP)), raw, capped: raw > NEEDED_CAP };
}

export type Ladder = { landed: number; breakeven: number | null; floor: number | null; target: number | null; list: number | null };
/** Every price of one product from its cost. */
export function ladder(cost: number, expenseShare: number, t: Targets, p: ProductPrefs = {}): Ladder {
  const landed = cost * (1 + (p.extra || 0) / 100), c = (p.comm || 0) / 100, { needed } = neededMargin(expenseShare, t);
  const target = priceFor(landed, needed + c);
  const list = target === null ? null : ceil5(target / Math.max(0.05, 1 - (p.disc || 0) / 100));
  const n = (v: number | null) => v === null ? null : r2(v);
  return { landed: r2(landed), breakeven: n(priceFor(landed, expenseShare + c)), floor: n(priceFor(landed, Math.min(0.9, t.gross / 100) + c)), target: n(target), list };
}

/** What one unit leaves after its cost, the commission and its share of the expenses, at a price. */
export const unitProfit = (price: number, landed: number, expenseShare: number, comm = 0) => r2(price * (1 - comm / 100) - landed - price * expenseShare);
