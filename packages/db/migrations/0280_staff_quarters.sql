-- Staff quarters: rooms and every stay (in and out). Only HR allots rooms and records in/out.
-- Family members of employees stay without an Employee ID; family_of_code links them to the employee.
-- An employee staying in a room during their CTC month gets the room cost in CTC.
CREATE TABLE recruitment.quarters_rooms (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  room_no text NOT NULL CHECK (btrim(room_no) <> ''),
  floor text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT '',
  -- People the room is meant for (the sheet's "Minimum No. Of People / Room").
  capacity integer NOT NULL DEFAULT 0 CHECK (capacity >= 0),
  PRIMARY KEY (organization_id, room_no)
);

CREATE TABLE recruitment.quarters_stays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  room_no text NOT NULL,
  employee_code text CHECK (employee_code IS NULL OR btrim(employee_code) <> ''),
  person_name text NOT NULL CHECK (btrim(person_name) <> ''),
  gender text NOT NULL DEFAULT '',
  age text NOT NULL DEFAULT '',
  -- Where the person works (department or company), or "Not Working" for family.
  work_location text NOT NULL DEFAULT '',
  mobile text NOT NULL DEFAULT '',
  -- Blank for employees uses the Aadhaar No in Employee Data.
  aadhaar text NOT NULL DEFAULT '',
  family_of_code text CHECK (family_of_code IS NULL OR btrim(family_of_code) <> ''),
  in_date date NOT NULL,
  in_remark text NOT NULL DEFAULT '',
  out_date date,
  out_remark text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, room_no)
    REFERENCES recruitment.quarters_rooms (organization_id, room_no) ON UPDATE CASCADE,
  CONSTRAINT quarters_stays_out_after_in CHECK (out_date IS NULL OR out_date >= in_date)
);

CREATE INDEX quarters_stays_room ON recruitment.quarters_stays (organization_id, room_no, in_date DESC);
CREATE INDEX quarters_stays_employee ON recruitment.quarters_stays (organization_id, employee_code)
  WHERE employee_code IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON recruitment.quarters_rooms TO mrmpl_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON recruitment.quarters_stays TO mrmpl_web;

INSERT INTO identity.permissions (key, module, name, description) VALUES
  ('hr.quarters.manage', 'hr', 'Staff Quarters',
    'See the staff quarters rooms and people, record people in and out, and upload the quarters Excel.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT role.id, permission.id
FROM identity.roles role
JOIN identity.permissions permission ON permission.key = 'hr.quarters.manage'
WHERE role.key = 'administrator'
ON CONFLICT DO NOTHING;
