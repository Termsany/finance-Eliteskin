-- How many documents the last sync could not read from Daftra (their stored copy was kept as it was); 0 = every one was read.
ALTER TABLE daftra_sync ADD COLUMN IF NOT EXISTS skipped integer NOT NULL DEFAULT 0;
