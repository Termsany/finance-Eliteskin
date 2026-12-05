-- Returns (credit notes / refund receipts, Daftra types 5 and 6) with their own date and lines, so a return reduces the
-- sales (or purchases), the cost and the VAT of the month it happened in, and of the products actually returned.
CREATE TABLE IF NOT EXISTS daftra_returns (
  kind text NOT NULL CHECK (kind IN ('sale','purchase')),
  id bigint NOT NULL,
  doc_date date NOT NULL,
  party_id bigint,
  party_name text NOT NULL DEFAULT '',
  orig_id bigint,                       -- the invoice it returns, when Daftra links it
  net numeric(14,2) NOT NULL DEFAULT 0,
  tax numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  modified text NOT NULL DEFAULT '',
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, id)
);
CREATE TABLE IF NOT EXISTS daftra_return_items (
  kind text NOT NULL,
  doc_id bigint NOT NULL,
  line integer NOT NULL,
  product_id bigint,
  item text NOT NULL DEFAULT '',
  quantity numeric(14,3) NOT NULL DEFAULT 0,
  net numeric(14,2) NOT NULL DEFAULT 0,
  tax numeric(14,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, doc_id, line)
);

-- Closed months: the figures as they stood when the owner closed the month. A later change in Daftra that moves them
-- is reported until the month is reopened or closed again.
CREATE TABLE IF NOT EXISTS closed_months (
  month text PRIMARY KEY CHECK (month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  figures jsonb NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  closed_by text NOT NULL DEFAULT ''
);
