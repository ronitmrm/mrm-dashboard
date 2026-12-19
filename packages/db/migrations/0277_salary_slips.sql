-- Monthly salary slips. Salary is calculated in the biometric payroll software;
-- HR uploads its monthly sheet here, the app adds the yearly bonus where due,
-- and stores one slip per Employee ID per month. Employees see Final months only.
CREATE TABLE recruitment.salary_months (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  month date NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'FINAL')),
  file_name text NOT NULL DEFAULT '',
  uploaded_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  finalized_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  finalized_at timestamptz,
  PRIMARY KEY (organization_id, month),
  CONSTRAINT salary_months_first_day CHECK (extract(day FROM month) = 1),
  CONSTRAINT salary_months_final_stamp CHECK ((status = 'FINAL') = (finalized_at IS NOT NULL))
);

CREATE TABLE recruitment.salary_slips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  month date NOT NULL,
  employee_code text NOT NULL,
  employee_name text NOT NULL,
  department text,
  designation text,
  user_type text NOT NULL CHECK (user_type IN ('Employee', 'Worker')),
  figures jsonb NOT NULL,
  net_pay numeric(14, 2) NOT NULL,
  bonus numeric(14, 2) NOT NULL DEFAULT 0 CHECK (bonus >= 0),
  bonus_note text NOT NULL DEFAULT '',
  FOREIGN KEY (organization_id, month)
    REFERENCES recruitment.salary_months (organization_id, month) ON DELETE CASCADE,
  CONSTRAINT salary_slips_code_nonempty CHECK (btrim(employee_code) <> ''),
  CONSTRAINT salary_slips_figures_object CHECK (jsonb_typeof(figures) = 'object'),
  UNIQUE (organization_id, month, employee_code)
);

CREATE INDEX salary_slips_employee
  ON recruitment.salary_slips (organization_id, employee_code, month DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON recruitment.salary_months TO mrmpl_web;
GRANT SELECT, INSERT, DELETE ON recruitment.salary_slips TO mrmpl_web;

INSERT INTO identity.permissions (key, module, name, description) VALUES
  ('hr.payroll.read', 'hr', 'View Salary',
    'See every employee''s salary slips, bonus and CTC.'),
  ('hr.payroll.manage', 'hr', 'Upload and Finalise Salary',
    'Upload the monthly salary sheet, finalise or reopen a month.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT role.id, permission.id
FROM identity.roles role
JOIN identity.permissions permission
  ON permission.key IN ('hr.payroll.read', 'hr.payroll.manage')
WHERE role.key = 'administrator'
ON CONFLICT DO NOTHING;
