-- Record Unit ID loss: mark a unit lost in a floor or Quality store without
-- the full Manage store permission (transfers, repairs, vendor moves).
INSERT INTO identity.permissions (key, module, name, description) VALUES
  ('quality.store.record_loss', 'quality', 'Record Unit ID loss',
    'Record loss of a Unit ID in Quality Store.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.permissions (key, module, name, description)
SELECT format('operations.floors.%s.store.record_loss', floor.code),
  'operations', 'Record Unit ID loss',
  format('Record loss of a Unit ID in %s Store.', floor.name)
FROM (VALUES
  ('conventional', 'Conventional-01'),
  ('conventional-02', 'Conventional-02'),
  ('cnc', 'CNC-01'),
  ('forging', 'Forging')
) AS floor(code, name)
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT role.id, permission.id
FROM identity.roles role
JOIN identity.permissions permission
  ON permission.key = 'quality.store.record_loss'
    OR permission.key LIKE 'operations.floors.%.store.record_loss'
WHERE role.key = 'administrator'
ON CONFLICT DO NOTHING;
