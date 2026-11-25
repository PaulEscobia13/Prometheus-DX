ALTER TABLE schedule_blocks ADD COLUMN venture_id UUID REFERENCES departments(id), ADD COLUMN role_name TEXT;
ALTER TABLE ghrr_rates ALTER COLUMN annual_hours TYPE NUMERIC(14,8);
