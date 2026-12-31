-- Salary slips. One slip per employee per month: the wage, what else is due to him with it, and what is taken off.
-- The staff list is the one already kept for end-of-service (staff_eosb.salary = the whole monthly wage); the columns
-- added here only say how the slip shows that wage, who the employee is in «الميدان», and when he left.
ALTER TABLE staff_eosb ADD COLUMN IF NOT EXISTS basic numeric(14,2) CHECK (basic IS NULL OR basic >= 0);   -- NULL: the slip shows one line «الراتب»
ALTER TABLE staff_eosb ADD COLUMN IF NOT EXISTS housing numeric(14,2) NOT NULL DEFAULT 0 CHECK (housing >= 0);
ALTER TABLE staff_eosb ADD COLUMN IF NOT EXISTS job text NOT NULL DEFAULT '';
ALTER TABLE staff_eosb ADD COLUMN IF NOT EXISTS crm_rep_id text;                                            -- users.id in «الميدان», for his leave, advances and expenses
ALTER TABLE staff_eosb ADD COLUMN IF NOT EXISTS left_on date;

-- A month is a draft until the owner approves it; an approved month is not edited (a correction goes in the next month).
CREATE TABLE IF NOT EXISTS payroll_months (
  month text PRIMARY KEY CHECK (month ~ '^20[0-9][0-9]-(0[1-9]|1[0-2])$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
  approved_at timestamptz,
  pulled_at timestamptz,                      -- last copy from «الميدان»
  pull_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The wage as it was when the month was opened: a later raise does not rewrite a past slip.
CREATE TABLE IF NOT EXISTS payroll_slips (
  month text NOT NULL REFERENCES payroll_months(month) ON DELETE CASCADE,
  staff_id int NOT NULL REFERENCES staff_eosb(id) ON DELETE RESTRICT,
  name text NOT NULL,
  job text NOT NULL DEFAULT '',
  salary numeric(14,2) NOT NULL CHECK (salary >= 0),
  basic numeric(14,2),
  housing numeric(14,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (month, staff_id)
);

-- Everything on a slip besides the wage. kind: 'earning' (part of pay), 'reimbursement' (company money he spent and
-- gets back: not pay), 'deduction'. A line copied from «الميدان» keeps the id of its source, so one expense, one leave
-- day or one instalment is never counted on two slips.
CREATE TABLE IF NOT EXISTS payroll_lines (
  id serial PRIMARY KEY,
  month text NOT NULL,
  staff_id int NOT NULL,
  kind text NOT NULL CHECK (kind IN ('earning','reimbursement','deduction')),
  code text NOT NULL,
  label text NOT NULL DEFAULT '',
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  days numeric(5,2) CHECK (days IS NULL OR days > 0),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','crm')),
  source_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (month, staff_id) REFERENCES payroll_slips(month, staff_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS payroll_lines_source_idx ON payroll_lines(source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS payroll_lines_slip_idx ON payroll_lines(month, staff_id);
