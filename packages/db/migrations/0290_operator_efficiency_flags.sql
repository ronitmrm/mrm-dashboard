-- Half-month low-efficiency operator flags (Shop Floor dashboard).
-- A period's flags are worked out once (on the 1st and the 15th) and then stay as they are.
CREATE TABLE manufacturing.operator_efficiency_flag_periods (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  floor_code text NOT NULL,
  period_from date NOT NULL,
  period_to date NOT NULL CHECK (period_to >= period_from),
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, floor_code, period_from)
);

-- Step 1 training, the 3-shift check after it, step 2 warning. Rows are never edited.
CREATE TABLE manufacturing.operator_efficiency_flag_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  floor_code text NOT NULL,
  period_from date NOT NULL,
  operator_code text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('training', 'check', 'warning')),
  action_date date NOT NULL,
  given_by text CHECK (length(given_by) <= 200),
  topic text CHECK (length(topic) <= 200),
  place text CHECK (length(place) <= 200),
  notes text CHECK (length(notes) <= 1000),
  efficiency numeric(6, 1),
  shifts_checked integer,
  recorded_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, floor_code, period_from)
    REFERENCES manufacturing.operator_efficiency_flag_periods (organization_id, floor_code, period_from),
  CHECK (kind = 'check' OR length(btrim(given_by)) > 0)
);
CREATE INDEX operator_efficiency_flag_actions_operator
  ON manufacturing.operator_efficiency_flag_actions (organization_id, floor_code, operator_code, action_date);

GRANT SELECT, INSERT ON manufacturing.operator_efficiency_flag_periods TO mrmpl_web;
GRANT SELECT, INSERT ON manufacturing.operator_efficiency_flag_actions TO mrmpl_web;
GRANT SELECT ON manufacturing.operator_efficiency_flag_periods, manufacturing.operator_efficiency_flag_actions
  TO mrmpl_reporting;
