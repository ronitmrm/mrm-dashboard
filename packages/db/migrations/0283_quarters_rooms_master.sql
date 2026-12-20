-- Staff quarters rooms are now kept by hand in Masters → HR → Quarters Rooms.
-- Whoever manages Staff Quarters can manage its rooms.
INSERT INTO identity.permissions (key, module, name, description)
VALUES
  ('masters.universal.quarters_rooms.read', 'masters', 'Universal / Quarters Rooms / read', 'See the staff quarters rooms.'),
  ('masters.universal.quarters_rooms.save', 'masters', 'Universal / Quarters Rooms / save', 'Add staff quarters rooms and change their details.'),
  ('masters.universal.quarters_rooms.delete', 'masters', 'Universal / Quarters Rooms / delete', 'Delete a staff quarters room nobody has stayed in.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT old_grant.role_id, new_permission.id
FROM identity.role_permissions old_grant
JOIN identity.permissions old_permission ON old_permission.id = old_grant.permission_id
CROSS JOIN identity.permissions new_permission
WHERE old_permission.key = 'hr.quarters.manage'
  AND new_permission.key LIKE 'masters.universal.quarters_rooms.%'
ON CONFLICT DO NOTHING;
