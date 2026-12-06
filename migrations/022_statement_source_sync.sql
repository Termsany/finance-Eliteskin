-- Keep the independent invoice-payment feed apart from the cached invoice details.
-- The feed may be unavailable to some permissions; the legacy cache remains a fallback.
CREATE TABLE IF NOT EXISTS daftra_invoice_payments_feed (LIKE daftra_invoice_payments INCLUDING ALL);

CREATE OR REPLACE VIEW daftra_payments_all AS
WITH invoice_sources AS (
  SELECT id, invoice_id, client_id, pay_date, amount, method, status, 0 AS priority
    FROM daftra_invoice_payments_feed
  UNION ALL
  SELECT id, invoice_id, client_id, pay_date, amount, method, status, 1
    FROM daftra_invoice_payments
), invoice_payments AS (
  SELECT DISTINCT ON (id) id, invoice_id, client_id, pay_date, amount, method, status
    FROM invoice_sources ORDER BY id, priority
)
SELECT id, pay_date, amount, client_id, invoice_id, method, status, 'account'::text source
  FROM daftra_client_payments WHERE status = '1' AND method !~* '^(credit|client[_ -]?credit|customer[_ -]?credit|starting[_ -]?balance|opening[_ -]?balance)$'
UNION ALL
SELECT p.id, coalesce(p.pay_date, i.invoice_date), p.amount, coalesce(p.client_id, i.client_id),
       p.invoice_id, p.method, p.status, 'invoice'
  FROM invoice_payments p JOIN daftra_invoices i ON i.id = p.invoice_id
 WHERE p.status IN ('1', '') AND p.method !~* '^(credit|client[_ -]?credit|customer[_ -]?credit|starting[_ -]?balance|opening[_ -]?balance)$'
   AND NOT EXISTS (
     SELECT 1 FROM daftra_client_payments c WHERE c.id=p.id AND c.status='1'
       AND c.method !~* '^(credit|client[_ -]?credit|customer[_ -]?credit|starting[_ -]?balance|opening[_ -]?balance)$'
       AND c.client_id=coalesce(p.client_id,i.client_id) AND c.amount=p.amount
       AND (c.invoice_id IS NULL OR c.invoice_id=p.invoice_id)
   );
