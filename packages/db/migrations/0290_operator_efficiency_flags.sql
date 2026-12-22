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

CREATE TABLE manufacturing.operator_efficiency_flag_reasons (
  organization_id uuid NOT NULL,
  floor_code text NOT NULL,
  period_from date NOT NULL,
  operator_code text NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  recorded_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, floor_code, period_from, operator_code),
  FOREIGN KEY (organization_id, floor_code, period_from)
    REFERENCES manufacturing.operator_efficiency_flag_periods (organization_id, floor_code, period_from)
);

GRANT SELECT, INSERT ON manufacturing.operator_efficiency_flag_periods TO mrmpl_web;
GRANT SELECT, INSERT, UPDATE ON manufacturing.operator_efficiency_flag_reasons TO mrmpl_web;
GRANT SELECT ON manufacturing.operator_efficiency_flag_periods, manufacturing.operator_efficiency_flag_reasons
  TO mrmpl_reporting;
