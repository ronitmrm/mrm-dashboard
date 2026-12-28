-- Every Unit ID sent to a supplier or vendor goes on a numbered challan (DC/26-27/0001,
-- a new series every April). Items sent to the same party from the same store on the same
-- day share one challan until the store finishes it. An item counts as received when the
-- Unit ID's next stock movement takes it away from that party, so receipt is not stored
-- here. The signed copy is a core.file_links row on the challan.
CREATE TABLE store.challans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  challan_number text NOT NULL,
  store_id uuid NOT NULL REFERENCES store.accountable_stores(id),
  supplier_id uuid REFERENCES store.suppliers(id),
  vendor_id uuid REFERENCES store.vendors(id),
  challan_date date NOT NULL,
  finished_at timestamptz,
  finished_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  CHECK (num_nonnulls(supplier_id, vendor_id) = 1),
  UNIQUE (organization_id, challan_number)
);

CREATE TABLE store.challan_items (
  movement_id uuid PRIMARY KEY REFERENCES store.stock_movements(id),
  challan_id uuid NOT NULL REFERENCES store.challans(id)
);
CREATE INDEX store_challan_items_challan_idx ON store.challan_items (challan_id);

GRANT SELECT, INSERT, UPDATE ON store.challans TO mrmpl_web;
GRANT SELECT, INSERT ON store.challan_items TO mrmpl_web;
GRANT SELECT ON store.challans, store.challan_items TO mrmpl_worker, mrmpl_reporting;

INSERT INTO identity.permissions (key, module, name, description) VALUES
  ('store.challans.read', 'store', 'View Challans',
    'Open the Challans page. Each person sees the challans of the stores they can view.')
ON CONFLICT (key) DO NOTHING;

-- Whoever can view a store can open its challans.
INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT DISTINCT old_grant.role_id, new_permission.id
FROM identity.role_permissions old_grant
JOIN identity.permissions old_permission ON old_permission.id = old_grant.permission_id
JOIN identity.permissions new_permission ON new_permission.key = 'store.challans.read'
WHERE old_permission.key IN ('store.stock.read', 'quality.store.read')
  OR old_permission.key LIKE 'operations.floors.%.store.read'
ON CONFLICT DO NOTHING;
