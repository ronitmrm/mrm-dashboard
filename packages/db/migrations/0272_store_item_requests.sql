-- Floor and Quality stores keep a plain request list: a worker asks the store
-- for an item it lacks, and the store person marks it Ordered or Cancelled.
-- Nothing here links to Main Store requests or stock.
CREATE TABLE store.store_item_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  accountable_store_id uuid NOT NULL REFERENCES store.accountable_stores(id),
  item_type_id uuid NOT NULL REFERENCES store.item_types(id),
  quantity numeric(18,3) NOT NULL CHECK (quantity > 0),
  note text,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ORDERED', 'CANCELLED')),
  requested_by text NOT NULL CHECK (length(btrim(requested_by)) > 0),
  status_changed_by text,
  status_changed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  CHECK ((status = 'PENDING') = (status_changed_at IS NULL))
);
CREATE INDEX store_item_requests_store_idx
  ON store.store_item_requests (organization_id, accountable_store_id, created_at DESC);

-- Record use: consume stock without the full Manage store permission.
-- Raise request: add items to that store's request list.
INSERT INTO identity.permissions (key, module, name, description) VALUES
  ('quality.store.record_use', 'quality', 'Record use',
    'Record use of consumable stock in Quality Store.'),
  ('quality.store.raise_request', 'quality', 'Raise Store Request',
    'Add items to the Quality Store request list.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.permissions (key, module, name, description)
SELECT format('operations.floors.%s.store.%s', floor.code, action.code),
  'operations', action.label,
  format('%s %s Store.', action.description, floor.name)
FROM (VALUES
  ('conventional', 'Conventional-01'),
  ('conventional-02', 'Conventional-02'),
  ('cnc', 'CNC-01'),
  ('forging', 'Forging')
) AS floor(code, name)
CROSS JOIN (VALUES
  ('record_use', 'Record use', 'Record use of consumable stock in'),
  ('raise_request', 'Raise Store Request', 'Add items to the request list of')
) AS action(code, label, description)
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT role.id, permission.id
FROM identity.roles role
JOIN identity.permissions permission
  ON permission.key IN ('quality.store.record_use', 'quality.store.raise_request')
    OR permission.key LIKE 'operations.floors.%.store.record_use'
    OR permission.key LIKE 'operations.floors.%.store.raise_request'
WHERE role.key = 'administrator'
ON CONFLICT DO NOTHING;
