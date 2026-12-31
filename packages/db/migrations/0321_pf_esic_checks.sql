-- PF and ESIC On/Off as HR sets it in HR Tasks: once after joining, and again for everyone each April–March year.
-- year_start 2027 = 2027-28. That year's CTC is made only from its own row.
CREATE TABLE recruitment.pf_esic_checks (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  employee_code text NOT NULL CHECK (employee_code = btrim(employee_code) AND employee_code <> ''),
  year_start smallint NOT NULL CHECK (year_start BETWEEN 2026 AND 2100),
  pf boolean NOT NULL,
  esic boolean NOT NULL,
  checked_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, employee_code, year_start)
);

GRANT SELECT, INSERT, UPDATE ON recruitment.pf_esic_checks TO mrmpl_web;
