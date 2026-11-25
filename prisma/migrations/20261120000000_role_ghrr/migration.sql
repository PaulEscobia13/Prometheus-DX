ALTER TABLE ghrr_rates ADD COLUMN role_name TEXT NOT NULL DEFAULT 'General';
ALTER TABLE ghrr_rates DROP CONSTRAINT ghrr_rates_venture_id_member_id_effective_from_key;
CREATE UNIQUE INDEX ghrr_rates_venture_id_member_id_role_name_effective_from_key ON ghrr_rates(venture_id, member_id, role_name, effective_from);
ALTER TABLE work_sessions ADD COLUMN ghrr_rate_id UUID REFERENCES ghrr_rates(id);
