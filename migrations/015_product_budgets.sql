-- Monthly sample and promotion budgets per product, worked out from the previous month's sales of that product.
-- The computed figures follow late invoices until the 7th of the month, then stay fixed; a manual figure always wins.
CREATE TABLE IF NOT EXISTS product_budget_pct (            -- the owner's percentages for a product (else fin_settings)
  product_id bigint PRIMARY KEY,
  sample_pct numeric(5,2),
  promo_pct numeric(5,2),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS product_budgets (
  month text NOT NULL,                                     -- YYYY-MM the budget is for
  product_id bigint NOT NULL,
  product_name text NOT NULL DEFAULT '',
  prev_units numeric(14,3) NOT NULL DEFAULT 0,             -- units sold in the previous month, net of refunds
  prev_sales numeric(14,2) NOT NULL DEFAULT 0,             -- net sales of the previous month
  unit_cost numeric(14,4) NOT NULL DEFAULT 0,              -- average cost when computed
  sample_pct numeric(5,2) NOT NULL,
  promo_pct numeric(5,2) NOT NULL,
  sample_units numeric(14,3) NOT NULL DEFAULT 0,           -- prev_units × sample_pct
  promo_amount numeric(14,2) NOT NULL DEFAULT 0,           -- prev_sales × promo_pct
  sample_override numeric(14,3),                           -- set by the owner; NULL = use the computed figure
  promo_override numeric(14,2),
  note text NOT NULL DEFAULT '',
  computed_at timestamptz NOT NULL DEFAULT now(),
  frozen_at timestamptz,                                   -- computed figures no longer follow late invoices
  PRIMARY KEY (month, product_id)
);
-- carry over the percentages already set on reps for their product
INSERT INTO product_budget_pct(product_id, sample_pct, promo_pct)
SELECT DISTINCT ON (product_id) product_id, sample_pct, promo_pct FROM reps
WHERE product_id IS NOT NULL AND (sample_pct IS NOT NULL OR promo_pct IS NOT NULL)
ORDER BY product_id, active DESC, id
ON CONFLICT (product_id) DO NOTHING;
