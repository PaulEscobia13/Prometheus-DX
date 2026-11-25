ALTER TABLE financial_transactions
  ADD COLUMN payment_method TEXT CHECK (payment_method IN ('Cash', 'GCash')),
  ADD COLUMN category TEXT,
  ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
