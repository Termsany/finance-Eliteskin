-- Foreign-currency documents: the currency and Daftra's exchange rate, so amounts are converted to riyals.
ALTER TABLE daftra_invoices ADD COLUMN IF NOT EXISTS fx_rate numeric(14,6);
ALTER TABLE daftra_purchases ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'SAR';
ALTER TABLE daftra_purchases ADD COLUMN IF NOT EXISTS fx_rate numeric(14,6);
