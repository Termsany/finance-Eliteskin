-- Customers and suppliers as Daftra holds them (their opening balance and any balance Daftra reports), and the link
-- Daftra keeps between a party and its own account in the chart of accounts: what the app is matched against.
CREATE TABLE IF NOT EXISTS daftra_parties (
  kind text NOT NULL,
  id bigint NOT NULL,
  name text NOT NULL DEFAULT '',
  opening numeric(14,2) NOT NULL DEFAULT 0,
  opening_date date,
  balance numeric(14,2),
  raw jsonb,
  PRIMARY KEY (kind, id)
);
ALTER TABLE daftra_accounts ADD COLUMN IF NOT EXISTS entity_type text NOT NULL DEFAULT '';
ALTER TABLE daftra_accounts ADD COLUMN IF NOT EXISTS entity_id bigint;
