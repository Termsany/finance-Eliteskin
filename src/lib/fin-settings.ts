import { query } from "@/lib/db";

/** The owner's settings row (fin_settings, id=1), with numbers as numbers and dates as text. */
export type FinSettings = {
  target_gross_margin: number; target_net_margin: number; books_start: string | null;
  cash_balance: number | null; cash_as_of: string | null;
  monthly_sales_target: number | null; monthly_profit_target: number | null;
  vat_filing: "monthly" | "quarterly"; cash_collect_pct: number;
  sample_pct: number; promo_pct: number; fiscal_year_start: number;
  /** yearly cost of the money tied up in customers' credit, % */
  money_cost_pct: number;
};

/** The one reader of fin_settings; undefined when the row can't be read. */
export async function finSettings(): Promise<FinSettings | undefined> {
  const r = await query<FinSettings>(`SELECT target_gross_margin::float8, target_net_margin::float8, books_start::text,
      cash_balance::float8, cash_as_of::text, monthly_sales_target::float8, monthly_profit_target::float8,
      vat_filing, cash_collect_pct::int, sample_pct::float8, promo_pct::float8, fiscal_year_start::int, money_cost_pct::float8
    FROM fin_settings WHERE id=1`).catch(() => ({ rows: [] as FinSettings[] }));
  return r.rows[0];
}
