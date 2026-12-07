-- Yearly cost of the money tied up in customers' credit (the partners' money that funds it), used by «الربح الحقيقي».
ALTER TABLE fin_settings ADD COLUMN IF NOT EXISTS money_cost_pct numeric(5,2) NOT NULL DEFAULT 10 CHECK (money_cost_pct BETWEEN 0 AND 100);
