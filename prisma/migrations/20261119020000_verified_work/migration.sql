ALTER TYPE "NotificationType" ADD VALUE 'WORK_VERIFICATION';
ALTER TABLE work_sessions
 ADD COLUMN venture_id UUID REFERENCES departments(id),
 ADD COLUMN project_id UUID REFERENCES projects(id),
 ADD COLUMN continued_at TIMESTAMPTZ;
CREATE TABLE ghrr_rates (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 venture_id UUID NOT NULL REFERENCES departments(id),
 member_id UUID NOT NULL REFERENCES members(id),
 effective_from TIMESTAMPTZ NOT NULL,
 market_monthly NUMERIC(14,2) NOT NULL CHECK (market_monthly >= 0),
 actual_monthly NUMERIC(14,2) NOT NULL CHECK (actual_monthly >= 0 AND actual_monthly <= market_monthly),
 multiplier NUMERIC(8,4) NOT NULL CHECK (multiplier > 0),
 annual_hours INTEGER NOT NULL CHECK (annual_hours > 0),
 hourly_rate NUMERIC(20,8) NOT NULL CHECK (hourly_rate >= 0),
 created_by UUID NOT NULL REFERENCES members(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(venture_id, member_id, effective_from)
);
CREATE TABLE work_verifications (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 session_id UUID NOT NULL REFERENCES work_sessions(id),
 venture_id UUID NOT NULL REFERENCES departments(id),
 contributor_id UUID NOT NULL REFERENCES members(id),
 status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','CLARIFICATION','SUPERSEDED')),
 review JSONB NOT NULL,
 rate_id UUID REFERENCES ghrr_rates(id),
 hourly_rate NUMERIC(20,8),
 seconds INTEGER NOT NULL CHECK (seconds >= 0),
 snapshot JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX work_verification_active_session ON work_verifications(session_id) WHERE status <> 'SUPERSEDED';
CREATE INDEX work_verifications_contributor_id_created_at_idx ON work_verifications(contributor_id, created_at);
CREATE TABLE time_contributions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 verification_id UUID NOT NULL UNIQUE REFERENCES work_verifications(id),
 venture_id UUID NOT NULL REFERENCES departments(id),
 member_id UUID NOT NULL REFERENCES members(id),
 credits NUMERIC(24,8) NOT NULL CHECK (credits >= 0),
 reversed_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE ghrr_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE time_contributions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ghrr_rates, work_verifications, time_contributions FROM anon, authenticated;
