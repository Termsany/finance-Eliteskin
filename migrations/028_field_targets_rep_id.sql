-- «الميدان»'s stable rep id and product state on each copied target. Nullable: copies made before this (and «الميدان»
-- versions that don't send them) keep working by rep name.
ALTER TABLE field_targets ADD COLUMN IF NOT EXISTS rep_id text;
ALTER TABLE field_targets ADD COLUMN IF NOT EXISTS product_active boolean NOT NULL DEFAULT true;
