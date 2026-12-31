-- The days of the month a slip pays, on a month of 30 (the base a day of absence is priced on). 30: the whole month;
-- fewer for someone hired or gone during it. The slip keeps the full monthly wage beside it.
ALTER TABLE payroll_slips ADD COLUMN IF NOT EXISTS paid_days smallint NOT NULL DEFAULT 30 CHECK (paid_days BETWEEN 0 AND 30);
