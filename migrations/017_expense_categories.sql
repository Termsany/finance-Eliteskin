-- The heading («بند») each Daftra expense account is shown under on the expenses page.
-- The app suggests one from the account name; a row here is the owner's choice. Nothing is written to Daftra.
CREATE TABLE IF NOT EXISTS fin_account_categories (
  account_id bigint PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('salaries','rent','marketing','samples','travel','shipping','fees','other')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
