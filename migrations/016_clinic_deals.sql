-- Clinic agreements: an incentive (a device, cash …) in return for a purchase commitment over a few months,
-- followed month by month against the clinic's actual invoices in Daftra.
CREATE TABLE IF NOT EXISTS clinic_deals (
  id serial PRIMARY KEY,
  title text NOT NULL,
  client_ids bigint[] NOT NULL DEFAULT '{}',          -- the clinic's Daftra customers (a group may have several branches)
  client_name text NOT NULL DEFAULT '',
  start_date date NOT NULL,                            -- e.g. the date of the device invoice
  months integer NOT NULL CHECK (months BETWEEN 1 AND 36),
  incentive_kind text NOT NULL DEFAULT 'device' CHECK (incentive_kind IN ('device','cash','free_goods','discount','other')),
  incentive_desc text NOT NULL DEFAULT '',
  incentive_cost numeric(14,2) NOT NULL DEFAULT 0,     -- what the incentive costs the company up front
  reward_kind text NOT NULL DEFAULT 'none' CHECK (reward_kind IN ('none','credit_note','cash','free_goods','other')),
  reward_desc text NOT NULL DEFAULT '',
  reward_value numeric(14,2) NOT NULL DEFAULT 0,       -- due once the commitment is met
  reward_paid boolean NOT NULL DEFAULT false,
  sales_target numeric(14,2),                          -- optional commitment in riyals (net of VAT), beside or instead of units
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed','cancelled')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS clinic_deal_items (
  deal_id integer NOT NULL REFERENCES clinic_deals(id) ON DELETE CASCADE,
  product_id bigint NOT NULL,
  total_qty numeric(14,3) NOT NULL CHECK (total_qty > 0),
  plan numeric(14,3)[] NOT NULL DEFAULT '{}',          -- units per month of the agreement; empty = spread evenly
  PRIMARY KEY (deal_id, product_id)
);
