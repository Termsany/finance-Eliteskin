-- The source record of a journal entry (e.g. the expense voucher id when entity_type = 'expense').
ALTER TABLE daftra_journal_entries ADD COLUMN IF NOT EXISTS entity_id bigint;
