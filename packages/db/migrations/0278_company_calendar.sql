-- Company calendar: weekly offs, holidays, vacation and shifted (working) weekly offs.
-- HR uploads the year's Excel at the start of the year and can change single days later.
-- Every signed-in user can see it. Days not listed are normal working days.
CREATE TABLE recruitment.company_calendar_days (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('WEEKLY_OFF', 'HOLIDAY', 'VACATION', 'WORKING_DAY')),
  name text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Set only when HR changes a day after the yearly upload, so everyone can spot late changes.
  changed_at timestamptz,
  PRIMARY KEY (organization_id, day)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON recruitment.company_calendar_days TO mrmpl_web;

INSERT INTO identity.permissions (key, module, name, description) VALUES
  ('hr.calendar.manage', 'hr', 'Upload and Change Company Calendar',
    'Upload the yearly company calendar Excel and change single days.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT role.id, permission.id
FROM identity.roles role
JOIN identity.permissions permission ON permission.key = 'hr.calendar.manage'
WHERE role.key = 'administrator'
ON CONFLICT DO NOTHING;
