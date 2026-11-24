CREATE TABLE financial_evidence (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), venture_id UUID NOT NULL REFERENCES departments(id), uploader_id UUID NOT NULL REFERENCES members(id), path TEXT NOT NULL, name TEXT NOT NULL, hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(venture_id,hash)
);
CREATE TABLE financial_transactions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), venture_id UUID NOT NULL REFERENCES departments(id), request_id UUID NOT NULL, actor_id UUID NOT NULL REFERENCES members(id), member_id UUID REFERENCES members(id),
 kind TEXT NOT NULL CHECK(kind IN ('DEPOSIT','WITHDRAWAL','CLIENT_PAYMENT','FOUNDER_FUNDING','LOAN','LOAN_REPAYMENT','COMPANY_EXPENSE','PERSONAL_EXPENSE','REIMBURSEMENT','TRANSFER','TRANSFER_IN','REVERSAL')),
 amount NUMERIC(16,2) NOT NULL CHECK(amount>0), wallet_delta NUMERIC(16,2) NOT NULL, description TEXT NOT NULL, reference TEXT NOT NULL, reference_key TEXT NOT NULL,
 evidence_id UUID REFERENCES financial_evidence(id), source_id UUID REFERENCES financial_transactions(id), transfer_id UUID, occurred_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), reversed_at TIMESTAMPTZ,
 UNIQUE(venture_id,request_id)
);
CREATE UNIQUE INDEX financial_active_reference ON financial_transactions(venture_id,reference_key) WHERE reversed_at IS NULL;
CREATE UNIQUE INDEX financial_active_evidence ON financial_transactions(venture_id,evidence_id) WHERE reversed_at IS NULL AND evidence_id IS NOT NULL;
CREATE UNIQUE INDEX financial_single_reversal ON financial_transactions(source_id) WHERE kind='REVERSAL';
CREATE INDEX financial_transactions_venture_id_created_at_idx ON financial_transactions(venture_id,created_at);
CREATE TABLE cash_claims (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), transaction_id UUID NOT NULL UNIQUE REFERENCES financial_transactions(id), venture_id UUID NOT NULL REFERENCES departments(id), member_id UUID NOT NULL REFERENCES members(id), reviewer_ids UUID[] NOT NULL,
 status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED','REVERSED')), reviewer_id UUID REFERENCES members(id), decision_reason TEXT, decided_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), CHECK(reviewer_id IS NULL OR reviewer_id<>member_id)
);
CREATE INDEX cash_claims_venture_id_status_idx ON cash_claims(venture_id,status);
CREATE TABLE cash_contributions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), transaction_id UUID NOT NULL UNIQUE REFERENCES financial_transactions(id), venture_id UUID NOT NULL REFERENCES departments(id), member_id UUID NOT NULL REFERENCES members(id), credits NUMERIC(24,2) NOT NULL CHECK(credits<>0), created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cash_contributions_venture_id_member_id_idx ON cash_contributions(venture_id,member_id);
ALTER TABLE financial_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE financial_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_contributions ENABLE ROW LEVEL SECURITY;
