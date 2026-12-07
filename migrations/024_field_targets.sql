-- The reps' sales targets, copied from «الميدان» on the samples sync (typed there only): each product's month target
-- in riyals with its owner rep and Daftra product. Commissions are paid by them (src/lib/commission.ts).
CREATE TABLE IF NOT EXISTS field_targets (
  month text NOT NULL CHECK (month ~ '^20\d\d-(0[1-9]|1[0-2])$'),
  crm_product_id text NOT NULL,
  product_name text NOT NULL DEFAULT '',
  daftra_product_id bigint,
  rep_name text,
  target numeric(14,2) NOT NULL DEFAULT 0,
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, crm_product_id)
);
