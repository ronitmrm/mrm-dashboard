-- Store Purchase Orders print a chosen "Bill To" company. Store staff keep the
-- list in Store masters; the default company is preselected on new POs.
CREATE TABLE store.bill_to_companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  address text,
  gst_number text,
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX store_bill_to_companies_name_unique
  ON store.bill_to_companies (organization_id, lower(name));
CREATE UNIQUE INDEX store_bill_to_companies_one_default
  ON store.bill_to_companies (organization_id) WHERE is_default;

INSERT INTO store.bill_to_companies (organization_id, name, address, gst_number, is_default)
SELECT id, 'Mayank Raw Mint Pvt. Ltd.',
  'Plot no. 10 to 15, B/h Murlidhar Tractor, Hapa Industrial Area, Jamnagar, Gujarat, 361120, India',
  '24AAECM2045G1ZV', true
FROM core.organizations
WHERE code = 'MRMPL';

-- Null on older POs: they printed Mayank Raw Mint.
ALTER TABLE store.purchase_orders
  ADD COLUMN bill_to_company_id uuid REFERENCES store.bill_to_companies(id);

GRANT SELECT, INSERT, UPDATE ON store.bill_to_companies TO mrmpl_web;
GRANT SELECT ON store.bill_to_companies TO mrmpl_worker, mrmpl_reporting;

INSERT INTO identity.permissions (key, module, name, description)
VALUES
  ('masters.universal.BILL_TO.read', 'masters', 'Universal / Bill To Company / read', 'Read Store Bill To Company master.'),
  ('masters.universal.BILL_TO.save', 'masters', 'Universal / Bill To Company / save', 'Save Store Bill To Company master.')
ON CONFLICT (key) DO NOTHING;

-- Whoever can save Suppliers can manage Bill To companies.
INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT old_grant.role_id, new_permission.id
FROM identity.role_permissions old_grant
JOIN identity.permissions old_permission ON old_permission.id = old_grant.permission_id
JOIN identity.permissions new_permission
  ON new_permission.key = replace(old_permission.key,
    'masters.universal.SUPPLIER.', 'masters.universal.BILL_TO.')
WHERE old_permission.key IN ('masters.universal.SUPPLIER.read', 'masters.universal.SUPPLIER.save')
ON CONFLICT DO NOTHING;
