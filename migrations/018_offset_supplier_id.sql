-- Offsets are tied to the Daftra supplier by number, not only by the typed name, so a name that differs by one letter
-- still lands on the right supplier. Existing orders are linked where the name points to exactly one Daftra supplier;
-- the rest are shown to the owner to link once.
ALTER TABLE offset_orders ADD COLUMN IF NOT EXISTS supplier_id bigint;
UPDATE offset_orders o SET supplier_id = m.sid
FROM (SELECT supplier_name, min(supplier_id) sid FROM daftra_purchases WHERE supplier_id IS NOT NULL AND supplier_name <> ''
      GROUP BY supplier_name HAVING count(DISTINCT supplier_id) = 1) m
WHERE o.supplier_id IS NULL AND m.supplier_name = o.supplier;
CREATE INDEX IF NOT EXISTS offset_orders_supplier_id_idx ON offset_orders(supplier_id);
