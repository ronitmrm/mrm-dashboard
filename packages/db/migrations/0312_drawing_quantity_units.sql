-- Each unit's Quality HOD keeps only that unit's laminated drawing quantity.
INSERT INTO identity.permissions (key, module, name, description)
VALUES
  ('pricing.drawing_history.units.conventional.update', 'pricing', 'Edit Conventional-01 drawing qty', 'Edit or upload the laminated drawing quantity of Conventional-01 only.'),
  ('pricing.drawing_history.units.conventional-02.update', 'pricing', 'Edit Conventional-02 drawing qty', 'Edit or upload the laminated drawing quantity of Conventional-02 only.'),
  ('pricing.drawing_history.units.cnc.update', 'pricing', 'Edit CNC-01 drawing qty', 'Edit or upload the laminated drawing quantity of CNC-01 only.'),
  ('pricing.drawing_history.units.forging.update', 'pricing', 'Edit Forging drawing qty', 'Edit or upload the laminated drawing quantity of Forging only.')
ON CONFLICT (key) DO NOTHING;

UPDATE identity.permissions
SET name = 'Edit drawing qty of all units and remarks',
  description = 'Edit or upload the laminated drawing quantity of every unit, and the remarks.',
  updated_at = now()
WHERE key = 'pricing.drawing_history.update';

-- The unit comes from the Quality Control Tasks the role already opens.
WITH unit_roles AS (
  SELECT role.id AS role_id, split_part(task.key, '.', 3) AS unit
  FROM identity.roles role
  JOIN identity.role_permissions held ON held.role_id = role.id
  JOIN identity.permissions task ON task.id = held.permission_id
  WHERE task.key ~ '^operations\.floors\.[^.]+\.quality_control_tasks\.read$'
    AND role.name ILIKE '%inprocess quality%'
    AND role.name NOT ILIKE '%assistant%'
)
INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT DISTINCT unit_roles.role_id, permission.id
FROM unit_roles
JOIN identity.permissions permission ON permission.key IN (
  'pricing.drawing_history.read',
  'pricing.drawing_history.units.' || unit_roles.unit || '.update'
)
ON CONFLICT DO NOTHING;

-- Design Team only views the list.
DELETE FROM identity.role_permissions held
USING identity.roles role, identity.permissions permission
WHERE held.role_id = role.id AND held.permission_id = permission.id
  AND role.key = 'design-team'
  AND permission.key IN ('pricing.drawing_history.update', 'pricing.drawing_history.write');
