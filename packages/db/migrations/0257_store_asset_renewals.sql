-- Renewal requests for any Unit ID (mostly forging dies).
-- Flow: REQUESTED -> first sample check -> REJECTED (die used as-is) or
-- APPROVED -> AT_VENDOR -> RETURNED -> final sample check -> back to
-- APPROVED (sent again) or PASSED -> COMPLETED with one cost and one bill.
-- A completed request writes one RENEWAL row to asset_maintenance_records.

INSERT INTO identity.permissions (key, module, name, description) VALUES
  ('store.asset_renewal.read', 'store', 'View Renewals',
    'View renewal requests, sample checks and measurement points.'),
  ('store.asset_renewal.inspect', 'store', 'Check Renewal Samples',
    'Record Design & Engineering sample checks and manage renewal measurement points.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT role.id, permission.id
FROM identity.roles role
JOIN identity.permissions permission
  ON permission.key IN ('store.asset_renewal.read', 'store.asset_renewal.inspect')
WHERE role.key = 'administrator'
ON CONFLICT DO NOTHING;

-- The fixed list of points Design & Engineering measures, once per Asset Code.
CREATE TABLE store.item_type_renewal_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  item_type_id uuid NOT NULL REFERENCES store.item_types(id),
  sequence integer NOT NULL CHECK (sequence > 0),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  unit text NOT NULL DEFAULT '',
  lower_limit numeric(18,4) NOT NULL,
  upper_limit numeric(18,4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  CHECK (lower_limit <= upper_limit),
  UNIQUE (item_type_id, sequence)
);

CREATE TABLE store.renewal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  asset_id uuid NOT NULL REFERENCES store.assets(id),
  status text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN (
    'REQUESTED', 'REJECTED', 'APPROVED', 'AT_VENDOR', 'RETURNED',
    'PASSED', 'COMPLETED', 'CANCELLED'
  )),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  requested_by text NOT NULL,
  vendor_id uuid REFERENCES store.vendors(id),
  trips integer NOT NULL DEFAULT 0 CHECK (trips >= 0),
  cost numeric(18,2) CHECK (cost >= 0),
  bill_number text,
  bill_date date,
  completed_on date,
  maintenance_record_id uuid UNIQUE REFERENCES store.asset_maintenance_records(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  CHECK (status NOT IN ('AT_VENDOR', 'RETURNED', 'PASSED', 'COMPLETED')
    OR (vendor_id IS NOT NULL AND trips > 0)),
  CHECK ((status = 'COMPLETED') = (maintenance_record_id IS NOT NULL
    AND cost IS NOT NULL AND bill_number IS NOT NULL AND completed_on IS NOT NULL))
);

CREATE UNIQUE INDEX store_renewal_requests_one_open_per_asset
  ON store.renewal_requests (asset_id)
  WHERE status IN ('REQUESTED', 'APPROVED', 'AT_VENDOR', 'RETURNED', 'PASSED');
CREATE INDEX store_renewal_requests_recent_idx
  ON store.renewal_requests (organization_id, created_at DESC);

-- One sample check: FIRST before approval, FINAL after each vendor trip.
-- Readings keep a snapshot of the point and its limits at check time.
-- The report and photos are core.file_links on this row.
CREATE TABLE store.renewal_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  request_id uuid NOT NULL REFERENCES store.renewal_requests(id),
  stage text NOT NULL CHECK (stage IN ('FIRST', 'FINAL')),
  trip integer NOT NULL CHECK (trip >= 0),
  result text NOT NULL CHECK (result IN ('OK', 'NOT_OK')),
  readings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(readings) = 'array'),
  remark text,
  checked_by text NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  UNIQUE (request_id, stage, trip)
);

GRANT SELECT, INSERT, DELETE ON store.item_type_renewal_points TO mrmpl_web;
GRANT SELECT, INSERT, UPDATE ON store.renewal_requests TO mrmpl_web;
GRANT SELECT, INSERT ON store.renewal_checks TO mrmpl_web;
GRANT SELECT ON store.item_type_renewal_points, store.renewal_requests, store.renewal_checks
  TO mrmpl_worker, mrmpl_reporting;
