-- Foreign-currency documents: the currency and Daftra's exchange rate, so amounts are converted to riyals.
ALTER TABLE daftra_invoices ADD COLUMN IF NOT EXISTS fx_rate numeric(14,6);
ALTER TABLE daftra_purchases ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'SAR';
ALTER TABLE daftra_purchases ADD COLUMN IF NOT EXISTS fx_rate numeric(14,6);

-- Fixed asset register (straight-line depreciation) and staff for the end-of-service liability.
CREATE TABLE IF NOT EXISTS fixed_assets (
  id serial PRIMARY KEY,
  name text NOT NULL,
  cost numeric(14,2) NOT NULL,
  salvage numeric(14,2) NOT NULL DEFAULT 0,
  life_months int NOT NULL,
  start_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS staff_eosb (
  id serial PRIMARY KEY,
  name text NOT NULL,
  salary numeric(14,2) NOT NULL,
  hired date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
