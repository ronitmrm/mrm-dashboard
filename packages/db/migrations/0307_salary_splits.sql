-- How the salary for days worked is divided on slips (Basic, H.R.A., allowances), in % adding up to 100.
-- Set with the CTC rates, one row per April–March year (year_start 2026 = 2026-27); a year without its own row
-- uses the latest earlier year's. Finalising a month copies it onto the month, so issued slips never change.
CREATE TABLE recruitment.salary_splits (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  year_start smallint NOT NULL CHECK (year_start BETWEEN 2026 AND 2100),
  percentages jsonb NOT NULL CHECK (jsonb_typeof(percentages) = 'object'),
  updated_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, year_start)
);

ALTER TABLE recruitment.salary_months ADD COLUMN salary_split jsonb;

GRANT SELECT, INSERT, UPDATE ON recruitment.salary_splits TO mrmpl_web;
