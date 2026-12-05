-- Sample handovers to reps now come from «العهدة» in «الميدان» (product issues and returns), copied here on every
-- field-samples sync. Handovers typed into this app (sample_records) stay as history for the months before the switch.
CREATE TABLE IF NOT EXISTS field_custody_moves (
  id text PRIMARY KEY,
  move_date date NOT NULL,
  rep_name text NOT NULL DEFAULT '',
  crm_product_id text NOT NULL,
  product_name text NOT NULL DEFAULT '',
  direction text NOT NULL CHECK (direction IN ('issue','return')),
  qty integer NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS field_custody_moves_date_idx ON field_custody_moves(move_date);

-- the first month read from «الميدان»: this month
INSERT INTO app_settings(key, value) VALUES ('custody_from', to_char(now() AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM')) ON CONFLICT (key) DO NOTHING;

-- Every handover to a rep, one row each: typed here before the switch, from «الميدان» since. A return counts negative.
CREATE OR REPLACE VIEW sample_handovers AS
WITH cut AS (SELECT COALESCE((SELECT value FROM app_settings WHERE key = 'custody_from'), '9999-12') m)
SELECT 'r' || s.id id, s.rep_id, r.name rep_name, s.month, (s.dispensed_at AT TIME ZONE 'Asia/Riyadh')::date on_date, s.product_id, p.name product_name,
       s.total_units::numeric units, s.total_cost::numeric cost, s.over_budget, s.override_reason, s.notes
FROM sample_records s JOIN reps r ON r.id = s.rep_id LEFT JOIN daftra_products p ON p.id = s.product_id, cut
WHERE s.month < cut.m
UNION ALL
SELECT 'c' || f.id, rr.id, f.rep_name, to_char(f.move_date, 'YYYY-MM'), f.move_date, m.product_id, COALESCE(p.name, f.product_name),
       q.units, round(q.units * COALESCE(p.average_cost, 0), 2), false, NULL, CASE WHEN f.direction = 'return' THEN 'إرجاع إلى المستودع' ELSE '' END
FROM field_custody_moves f
  CROSS JOIN LATERAL (SELECT (CASE WHEN f.direction = 'return' THEN -f.qty ELSE f.qty END)::numeric units) q
  LEFT JOIN sample_product_map m ON m.crm_product_id = f.crm_product_id
  LEFT JOIN daftra_products p ON p.id = m.product_id
  LEFT JOIN LATERAL (SELECT id FROM reps x WHERE lower(btrim(x.name)) = lower(btrim(f.rep_name)) ORDER BY x.active DESC, x.id LIMIT 1) rr ON true, cut
WHERE to_char(f.move_date, 'YYYY-MM') >= cut.m;

-- each «الميدان» product's one responsible rep (products.rep_id there), copied with the custody
CREATE TABLE IF NOT EXISTS field_product_owners (
  crm_product_id text PRIMARY KEY,
  rep_name text NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now()
);
