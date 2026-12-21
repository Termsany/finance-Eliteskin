-- The currency a return (credit note / refund receipt) was issued in and Daftra's rate on it, so the finance engine converts
-- it once from its own unit. NULL = synced before this column existed: unit unknown. Those rows are marked for a fresh read
-- (modified = '') so the next Daftra sync fills the currency in; until then a return against a foreign invoice is shown for
-- review and kept out of riyal totals.
ALTER TABLE daftra_returns ADD COLUMN IF NOT EXISTS currency text;
ALTER TABLE daftra_returns ADD COLUMN IF NOT EXISTS fx_rate numeric(18,8);
UPDATE daftra_returns SET modified = '' WHERE currency IS NULL;
