-- Samples and promotion: per product, outside visits, rep stock, return on spend.

-- Samples handed out in visits, mirrored from «الميدان» (one row per visit item; read-only copy).
CREATE TABLE IF NOT EXISTS field_samples (
  id text PRIMARY KEY,
  sample_date date NOT NULL,
  rep_name text NOT NULL DEFAULT '',
  crm_product_id text NOT NULL,
  product_name text NOT NULL DEFAULT '',
  doctor_id text,
  doctor_name text NOT NULL DEFAULT '',
  clinic_id text,
  clinic_name text NOT NULL DEFAULT '',
  client_id bigint,                         -- the clinic's Daftra customer, when «الميدان» links it
  quantity numeric(14,3) NOT NULL,
  purpose text,
  synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS field_samples_date_idx ON field_samples(sample_date);
CREATE INDEX IF NOT EXISTS field_samples_client_idx ON field_samples(client_id, crm_product_id);

-- «الميدان» product → Daftra product (matched by the Daftra item names mapped in «الميدان»; the owner can change it).
CREATE TABLE IF NOT EXISTS sample_product_map (
  crm_product_id text PRIMARY KEY,
  crm_name text NOT NULL DEFAULT '',
  items text[] NOT NULL DEFAULT '{}',
  product_id bigint,
  manual boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Samples given outside visits: conferences, gifts, doctors' requests, marketing material.
CREATE TABLE IF NOT EXISTS sample_outside (
  id serial PRIMARY KEY,
  sample_date date NOT NULL,
  product_id bigint NOT NULL,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0,      -- Daftra average cost when recorded
  purpose text NOT NULL CHECK (purpose IN ('conference','gift','doctor_request','marketing','other')),
  recipient text NOT NULL DEFAULT '',
  client_id bigint,                                 -- Daftra customer, when the recipient is one
  rep_id integer REFERENCES reps(id) ON DELETE SET NULL,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sample_outside_date_idx ON sample_outside(sample_date);

-- A handover of sample stock to a rep is now per product (older rows take the rep's product).
ALTER TABLE sample_records ADD COLUMN IF NOT EXISTS product_id bigint;
UPDATE sample_records s SET product_id = r.product_id FROM reps r WHERE r.id = s.rep_id AND s.product_id IS NULL;

-- A promotional activity is for a product, and its attendees are doctors picked from «الميدان».
ALTER TABLE promo_expenses ADD COLUMN IF NOT EXISTS product_id bigint;
UPDATE promo_expenses p SET product_id = r.product_id FROM reps r WHERE r.id = p.rep_id AND p.product_id IS NULL;
ALTER TABLE promo_expenses ADD COLUMN IF NOT EXISTS attendees_json jsonb NOT NULL DEFAULT '[]';   -- [{id, name, clinic, client_id}]
