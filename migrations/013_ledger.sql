-- Financial statements from the general ledger (Daftra journals).
-- Each journal line keeps its entry's number and source (invoice, payment, manual …) for drill-down.
ALTER TABLE daftra_journal_entries
  ADD COLUMN IF NOT EXISTS entry_no text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS entity_type text NOT NULL DEFAULT '';
-- The owner's choice of statement line for an account, when the default by account code is not right.
CREATE TABLE IF NOT EXISTS ledger_map (
  account_id bigint PRIMARY KEY,
  line text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- First month of the financial year (1 = January); the balance sheet splits this year's profit from retained earnings.
ALTER TABLE fin_settings ADD COLUMN IF NOT EXISTS fiscal_year_start smallint NOT NULL DEFAULT 1 CHECK (fiscal_year_start BETWEEN 1 AND 12);
