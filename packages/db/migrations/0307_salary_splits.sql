-- How the salary for days worked is divided on slips (Basic, H.R.A., allowances), in % adding up to 100.
-- One current set per organization. Finalising a month copies it onto the month, so issued slips never change.
CREATE TABLE recruitment.salary_splits (
  organization_id uuid PRIMARY KEY REFERENCES core.organizations(id),
  percentages jsonb NOT NULL CHECK (jsonb_typeof(percentages) = 'object'),
  updated_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE recruitment.salary_months ADD COLUMN salary_split jsonb;

GRANT SELECT, INSERT, UPDATE ON recruitment.salary_splits TO mrmpl_web;
