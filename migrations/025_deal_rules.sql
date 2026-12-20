-- Clinic agreement rules: the device given (the «الجرو» needs sales of at least 150,000), the share of sales a cash incentive
-- is worked out from (10/15/20%), and when the owner approved an agreement that breaks those rules.
ALTER TABLE clinic_deals ADD COLUMN IF NOT EXISTS incentive_device text;
ALTER TABLE clinic_deals ADD COLUMN IF NOT EXISTS cash_pct numeric(5,2);
ALTER TABLE clinic_deals ADD COLUMN IF NOT EXISTS exception_at timestamptz;
